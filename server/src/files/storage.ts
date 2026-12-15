import { createHash } from 'node:crypto';
import { createReadStream, readFileSync } from 'node:fs';
import { mkdir, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { AwsClient } from 'aws4fetch';
import { z } from 'zod';
import { config } from '../config.js';

export class StorageError extends Error {
  constructor(readonly statusCode = 503, message = 'Attachment storage unavailable. Check the connection and retry.') {
    super(message);
  }
}

export const digest = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
const base64 = (hex: string) => Buffer.from(hex, 'hex').toString('base64');
const uuid = z.string().uuid();
const connection = z.object({
  endpoint: z.string().url().refine(value => {
    const url = new URL(value);
    return (url.protocol === 'https:' || (url.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(url.hostname))) &&
      url.pathname === '/' && !url.username && !url.password && !url.search && !url.hash;
  }).transform(value => new URL(value).origin),
  bucket: z.string().regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/).refine(name => !name.includes('..')),
  region: z.string().regex(/^[a-z0-9-]{1,64}$/),
  accessKeyId: z.string().trim().min(1),
  secretAccessKey: z.string().trim().min(1),
  quotaBytes: z.number().int().positive().safe(),
  direct: z.boolean().default(false),
}).strict();

export function parseStorageFile(text: string) {
  try {
    return z.object({
      default: z.union([z.literal('local'), connection]),
      spaces: z.record(uuid.refine(id => id === id.toLowerCase()), connection).default({}),
    }).strict().parse(JSON.parse(text));
  } catch {
    // Never include parser errors, supplied values or credential paths in logs.
    throw new Error('Invalid SET attachment storage configuration');
  }
}

function loadStorageFile(path: string | undefined) {
  if (path === undefined) return parseStorageFile('{"default":"local"}');
  try { return parseStorageFile(readFileSync(path, 'utf8')); }
  catch { throw new Error('Cannot load SET_ATTACHMENT_STORAGE_FILE. Check the mounted secret and schema.'); }
}
const settings = loadStorageFile(process.env.SET_ATTACHMENT_STORAGE_FILE);

export type Location = {
  id: string; spaceId: string; path: string; objectStore?: string | null;
  sha256?: string | null; size?: number;
};
export const MAX_ATTACHMENT_BYTES = 250 * 1024 * 1024;
// Reserve space for verified reads until Fastify drains or closes the stream.
let pendingReadBytes = 0;

class LocalStorage {
  readonly destination = null;
  readonly quotaBytes = null;
  readonly direct = false;

  path(spaceId: string, id: string) {
    return join(config.dataDir, 'files', uuid.parse(spaceId), uuid.parse(id));
  }
  async put(file: Location, data: Buffer) {
    await mkdir(join(config.dataDir, 'files', file.spaceId), { recursive: true });
    await writeFile(file.path, data, { flag: 'wx', mode: 0o600 });
  }
  async read(file: Location) {
    if (!(await stat(file.path)).isFile()) throw new StorageError(404, 'Not found');
    return createReadStream(file.path);
  }
  async remove(file: Location) {
    await unlink(file.path).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
}

export class ObjectStorage {
  readonly destination: string;
  readonly quotaBytes: number;
  readonly direct: boolean;
  private readonly root: string;
  private readonly signer: AwsClient;

  constructor(options: z.infer<typeof connection>) {
    this.root = options.endpoint + '/' + options.bucket;
    this.destination = digest(this.root);
    this.quotaBytes = options.quotaBytes;
    this.direct = options.direct;
    this.signer = new AwsClient({ ...options, service: 's3', retries: 0 });
  }

  path(spaceId: string, id: string) {
    return `set/v1/${uuid.parse(spaceId)}/files/${uuid.parse(id)}`;
  }

  private url(file: Location) {
    if (file.objectStore !== this.destination || file.path !== this.path(file.spaceId, file.id)) throw new StorageError();
    return this.root + '/' + file.path;
  }

  private async send(file: Location, method: string, headers: Record<string, string> = {}, body?: Buffer) {
    const url = this.url(file);
    // Retry only the identical request and never forward signed requests to redirects.
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await this.signer.fetch(url, {
          method, headers, body: body as Uint8Array<ArrayBuffer> | undefined,
          redirect: 'error', signal: AbortSignal.timeout(60_000),
        });
        if (response.ok) return response;
        await response.body?.cancel();
        if (response.status === 404 && method !== 'PUT') throw new StorageError(404, 'Not found');
        if (response.status < 500 && response.status !== 429) throw new StorageError();
      } catch (error) {
        if (error instanceof StorageError) throw error;
      }
      if (attempt === 0) await new Promise(resolve => setTimeout(resolve, 200));
    }
    throw new StorageError();
  }

  async put(file: Location, data: Buffer) {
    const result = await this.send(file, 'PUT', {
      'x-amz-content-sha256': file.sha256!,
      'content-type': 'application/octet-stream',
    }, data);
    await result.body?.cancel();
  }

  async presign(file: Location) {
    if (!this.direct) throw new StorageError(409, 'Direct uploads disabled');
    const headers = { 'x-amz-checksum-sha256': base64(file.sha256!), 'if-none-match': '*' };
    const expiresIn = 300;
    const request = await this.signer.sign(this.url(file) + '?X-Amz-Expires=' + expiresIn, {
      method: 'PUT', headers: { ...headers, 'content-length': String(file.size) },
      aws: { signQuery: true, allHeaders: true },
    });
    // Browsers supply Content-Length from the File body. It is still signed.
    return { id: file.id, url: request.url, headers, expiresIn };
  }

  async verify(file: Location) {
    const response = await this.send(file, 'HEAD', { 'x-amz-checksum-mode': 'ENABLED' });
    if (response.headers.has('content-encoding') || response.headers.get('content-length') !== String(file.size) ||
      response.headers.get('x-amz-checksum-sha256') !== base64(file.sha256!)) {
      throw new StorageError(409, 'Object size or checksum could not be verified.');
    }
  }

  async read(file: Location) {
    const size = file.size!;
    if (!Number.isSafeInteger(size) || size < 0 || size > MAX_ATTACHMENT_BYTES) throw new StorageError();
    const reservation = Math.max(64 * 1024, size);
    if (pendingReadBytes + reservation > MAX_ATTACHMENT_BYTES) throw new StorageError(503, 'Attachment storage busy. Retry shortly.');
    pendingReadBytes += reservation;
    try {
      const response = await this.send(file, 'GET');
      if (!response.body || response.headers.get('content-length') !== String(size) || response.headers.has('content-encoding')) {
        await response.body?.cancel();
        throw new StorageError(502, 'Unexpected attachment size or encoding.');
      }
      // S3-compatible stores do not all return provider checksums. Verify the
      // actual bytes before releasing anything, even if the object was replaced.
      const data = Buffer.allocUnsafe(size);
      let offset = 0;
      for await (const chunk of response.body) {
        if (offset + chunk.length > size) throw new StorageError(502, 'Unexpected attachment size.');
        data.set(chunk, offset);
        offset += chunk.length;
      }
      if (offset !== size || digest(data) !== file.sha256) throw new StorageError(502, 'Attachment integrity check failed.');
      return Readable.from([data]).once('close', () => { pendingReadBytes -= reservation; });
    } catch (error) {
      pendingReadBytes -= reservation;
      throw error;
    }
  }

  async remove(file: Location) {
    try { await (await this.send(file, 'DELETE')).body?.cancel(); }
    catch (error) { if (!(error instanceof StorageError && error.statusCode === 404)) throw error; }
  }
}

const local = new LocalStorage();
export function storageFor(spaceId: string, options = settings) {
  const id = uuid.parse(spaceId).toLowerCase();
  const selected = Object.hasOwn(options.spaces, id) ? options.spaces[id] : options.default;
  return selected === 'local' ? local : new ObjectStorage(selected);
}

export function storedLocation(file: Location) {
  // Existing local references remain readable after enabling object storage.
  const store = file.objectStore ? storageFor(file.spaceId) : local;
  if (store.destination !== (file.objectStore ?? null)) throw new StorageError();
  return store;
}

export async function readAttachment(file: Location) {
  try { return await storedLocation(file).read(file); }
  catch (error) {
    if (error instanceof StorageError) throw error;
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new StorageError(404, 'Not found');
    throw new StorageError();
  }
}
