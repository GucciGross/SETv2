import { randomUUID } from 'node:crypto';
import { one, pool, q } from '../db.js';
import { digest, MAX_ATTACHMENT_BYTES, ObjectStorage, storageFor, storedLocation, StorageError, type Location } from './storage.js';

type Metadata = { name: string; mime: string; size: number; sha256: string };
type Attachment = { id: string; name: string; mime: string; size_bytes: number };
const locationColumns = 'id, space_id AS "spaceId", path, object_store AS "objectStore", size_bytes AS size, sha256';

export async function storageCapabilities(spaceId: string) {
  const store = storageFor(spaceId);
  const bound = await one<{ destination: string }>('SELECT destination FROM attachment_stores WHERE space_id=$1', [spaceId]);
  if (bound && bound.destination !== store.destination) throw new StorageError();
  return { provider: store.destination ? 's3' : 'local', direct: store.direct, quotaBytes: store.quotaBytes };
}

/** Reserve quota before signing or writing. No network I/O while the lock is held. */
async function reserve(spaceId: string, data: Metadata, uploader: string | null) {
  spaceId = spaceId.toLowerCase();
  const store = storageFor(spaceId);
  const id = randomUUID();
  const file = {
    id, spaceId, path: store.path(spaceId, id), objectStore: store.destination,
    size: data.size, sha256: data.sha256,
  };
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT id FROM spaces WHERE id=$1 FOR UPDATE', [spaceId]);
    const { rows: [bound] } = await client.query('SELECT destination FROM attachment_stores WHERE space_id=$1', [spaceId]);
    if (bound && bound.destination !== store.destination) throw new StorageError();
    if (store instanceof ObjectStorage) {
      if (!bound) await client.query('INSERT INTO attachment_stores(space_id, destination) VALUES ($1,$2)', [spaceId, store.destination]);
      const { rows: [usage] } = await client.query('SELECT COALESCE(sum(size_bytes),0) AS bytes FROM files WHERE space_id=$1', [spaceId]);
      if (Number(usage.bytes) + data.size > store.quotaBytes) throw new StorageError(413, 'Workspace attachment quota exceeded.');
    }
    await client.query(
      `INSERT INTO files (id, space_id, path, name, mime, size_bytes, object_store, sha256, upload_user, pending_until)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, now() + interval '30 minutes')`,
      [id, spaceId, file.path, data.name, data.mime, data.size, store.destination, data.sha256, uploader]);
    await client.query('COMMIT');
    return { store, file };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}

async function commit(file: Location) {
  const row = await one<Attachment>(
    `UPDATE files SET pending_until=NULL
     WHERE id=$1 AND space_id=$2 AND (pending_until IS NULL OR pending_until > now())
     RETURNING id, name, mime, size_bytes`, [file.id, file.spaceId]);
  if (!row) throw new StorageError(410, 'Upload expired. Start a new upload.');
  return row;
}

async function discard(file: Location) {
  const store = storedLocation(file);
  if (file.path !== store.path(file.spaceId, file.id)) throw new StorageError();
  await store.remove(file);
  await q('DELETE FROM files WHERE id=$1 AND space_id=$2 AND pending_until IS NOT NULL', [file.id, file.spaceId]);
}

/** For all server-mediated uploads, including dataset imports and ZIP images. */
export async function saveAttachment(spaceId: string, name: string, mime: string, data: Buffer) {
  const { file } = await stageAttachment(spaceId, name, mime, data);
  // An uncertain database commit must not delete a possibly published object.
  return commit(file);
}

/** Write privately. A course activates its files in the page transaction. */
export async function stageAttachment(spaceId: string, name: string, mime: string, data: Buffer) {
  if (data.length > MAX_ATTACHMENT_BYTES) throw new StorageError(413, 'Attachment too large.');
  const { store, file } = await reserve(spaceId, { name, mime, size: data.length, sha256: digest(data) }, null);
  try {
    await store.put(file, data);
  } catch {
    // Failed cleanup leaves a hidden reservation for the next cleanup run.
    await discard(file).catch(() => {});
    throw new StorageError();
  }
  return { file, discard: () => discard(file) };
}

export async function startUpload(spaceId: string, userId: string, data: Metadata) {
  if (!storageFor(spaceId).direct) throw new StorageError(409, 'Direct uploads disabled');
  const { store, file } = await reserve(spaceId, data, userId);
  if (!(store instanceof ObjectStorage)) throw new StorageError();
  return store.presign(file);
}

export async function completeUpload(spaceId: string, userId: string, id: string) {
  const file = await one<Location & { expired: boolean; complete: boolean }>(
    `SELECT ${locationColumns}, pending_until <= now() AS expired, pending_until IS NULL AS complete
     FROM files WHERE id=$1 AND space_id=$2 AND upload_user=$3`, [id, spaceId, userId]);
  if (!file) throw new StorageError(404, 'Upload not found');
  if (file.expired) throw new StorageError(410, 'Upload expired. Start a new upload.');
  if (!file.complete) {
    const store = storedLocation(file);
    if (!(store instanceof ObjectStorage) || !store.direct) throw new StorageError();
    await store.verify(file);
  }
  return commit(file);
}

// Keep a grace period for outstanding provider requests. An expired reservation
// cannot be finalized. Deletion is idempotent if two operators run cleanup.
export async function cleanPendingUploads() {
  const expired = await q<Location>(
    `SELECT ${locationColumns} FROM files WHERE pending_until < now() - interval '1 hour'
     ORDER BY pending_until LIMIT 100`);
  let failed = 0;
  for (const file of expired) {
    try { await discard(file); }
    catch { failed++; }
  }
  return { removed: expired.length - failed, failed };
}
