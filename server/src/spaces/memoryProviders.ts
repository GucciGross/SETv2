import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { config } from '../config.js';

export type Mode = 'relay' | 'dropbox';
export type Access = { token: string; refresh: string; expires: number; account: string; client: string };
export type Folder = { id: string; name: string; writable: boolean };
export type Remote = {
  path: string;
  id?: string;
  revision?: string;
  read(): Promise<string>;
  write(old: string, next: string): Promise<void>;
};
export type Provider = {
  folders(): Promise<Folder[]>;
  files(folder: Folder): Promise<Remote[]>;
};
const relay = 'https://relay.miyo.md';
const resource = relay + '/mcp';
const dbx = 'https://api.dropboxapi.com';
const content = 'https://content.dropboxapi.com/2/files/';
export const metadataPath = '/memory/miyo/client.json';
const tokenText = z.string().min(1).max(16384).regex(/^\S+$/);
export const random = () => randomBytes(32).toString('base64url');

export function settings() {
  const unavailable = { origin: '', relay: '', dropbox: '' };
  try {
    const url = new URL(config.appUrl);
    const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
    if (
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) ||
      url.username ||
      url.password ||
      url.pathname !== '/' ||
      url.search ||
      url.hash ||
      config.jwtSecret.length < 32
    )
      return unavailable;
    const key = process.env.SET_DROPBOX_APP_KEY?.trim() || '';
    return {
      origin: url.origin,
      relay: local ? '' : url.origin + '/api' + metadataPath,
      dropbox: /^[a-zA-Z0-9_-]+$/.test(key) ? key : '',
    };
  } catch {
    return unavailable;
  }
}
export const callback = (mode: Mode) => settings().origin + '/memory/return/' + mode;
export function authorization(mode: Mode, state: string, verifier: string) {
  const client = settings()[mode];
  if (!client) throw Error('Provider unavailable');
  const url = new URL(
    mode === 'relay' ? relay + '/oauth/authorize' : 'https://www.dropbox.com/oauth2/authorize',
  );
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: client,
    state,
    redirect_uri: callback(mode),
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
  });
  if (mode === 'relay') {
    params.set('scope', 'search offline_access');
    params.set('resource', resource);
  } else {
    params.set('token_access_type', 'offline');
    params.set('scope', 'files.metadata.read files.content.read files.content.write');
  }
  url.search = params.toString();
  return url.href;
}

// Hostnames are fixed. Never follow a redirect with a credential or note body.
async function post(
  transport: typeof fetch,
  endpoint: string,
  headers: Record<string, string>,
  body?: BodyInit,
) {
  const res = await transport(endpoint, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
    headers,
    body,
  });
  if (!res.ok) {
    await res.body?.cancel();
    throw new ProviderError(res.status);
  }
  return res;
}
export class ProviderError extends Error {
  constructor(readonly status: number) {
    super('Provider unavailable');
  }
}
export async function grant(
  mode: Mode,
  auth: { code: string; verifier: string } | Access,
  transport = fetch,
): Promise<Access> {
  const client = settings()[mode];
  if (!client || ('client' in auth && auth.client !== client)) throw Error('Reconnect');
  const data = new URLSearchParams({ client_id: client });
  if ('code' in auth) {
    data.set('grant_type', 'authorization_code');
    data.set('code', auth.code);
    data.set('code_verifier', auth.verifier);
    data.set('redirect_uri', callback(mode));
  } else {
    data.set('grant_type', 'refresh_token');
    data.set('refresh_token', auth.refresh);
  }
  if (mode === 'relay') data.set('resource', resource);
  const res = await post(
    transport,
    mode === 'relay' ? relay + '/oauth/token' : dbx + '/oauth2/token',
    { 'Content-Type': 'application/x-www-form-urlencoded' },
    data,
  );
  const result = await res.json();
  const account = result.account_id || ('account' in auth && auth.account) || '';
  if (mode === 'dropbox' && (!account || ('account' in auth && auth.account !== account)))
    throw Error('Account changed');
  return {
    client,
    account,
    token: tokenText.parse(result.access_token),
    refresh: tokenText.parse(result.refresh_token || ('refresh' in auth && auth.refresh)),
    expires:
      Date.now() +
      1000 *
        z
          .number()
          .positive()
          .parse(result.expires_in ?? 1800),
  };
}

const safe = (path: string) =>
  !/[\x00-\x1f\\]/.test(path) &&
  path.split('/').every((p) => !!p && !p.startsWith('.') && p !== 'node_modules');
const markdown = (path: string) => safe(path) && /\.(md|markdown)$/i.test(path);
const json = { 'Content-Type': 'application/json' };
const protocol = '2025-06-18';

async function rpcResult(response: Response, id: string) {
  if (!response.headers.get('Content-Type')?.includes('text/event-stream')) return response.json();
  const stream = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  try {
    while (true) {
      const part = await stream.read();
      if (part.done) throw Error('Incomplete relay response');
      buffer += part.value;
      if (buffer.length > 4_000_000) throw Error('Relay response too large');
      const events = buffer.split(/\r?\n\r?\n/);
      buffer = events.pop()!;
      for (const event of events) {
        const data = event
          .split(/\r?\n/)
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5))
          .join('\n');
        if (data) {
          const value = JSON.parse(data);
          if (value.id === id) return value;
        }
      }
    }
  } finally {
    await stream.cancel();
  }
}

function miyo(token: string, transport: typeof fetch): Provider {
  let ready = false;
  const headers: Record<string, string> = {
    ...json,
    Authorization: 'Bearer ' + token,
    Accept: 'application/json, text/event-stream',
  };
  async function rpc(method: string, params?: object) {
    const id = method === 'notifications/initialized' ? undefined : randomUUID();
    const res = await post(
      transport,
      resource,
      headers,
      JSON.stringify({ jsonrpc: '2.0', id, method, params }),
    );
    if (!id) {
      await res.body?.cancel();
      return;
    }
    const message = await rpcResult(res, id);
    if (message?.id !== id || message.error || !message.result) throw Error('Relay request failed');
    if (method === 'initialize') {
      const version = message.result.protocolVersion;
      if (!['2024-11-05', '2025-03-26', protocol, '2025-11-25'].includes(version))
        throw Error('Unknown MCP version');
      headers['MCP-Protocol-Version'] = version;
      const session = res.headers.get('Mcp-Session-Id');
      if (session) headers['Mcp-Session-Id'] = session;
    }
    return message.result;
  }
  async function tool(name: string, args: object): Promise<string> {
    if (!ready) {
      await rpc('initialize', {
        protocolVersion: protocol,
        capabilities: {},
        clientInfo: { name: 'SET Memory', version: '1.0' },
      });
      await rpc('notifications/initialized');
      ready = true;
    }
    const reply = await rpc('tools/call', { name, arguments: args });
    if (
      reply.isError ||
      reply.content?.length !== 1 ||
      reply.content[0].type !== 'text' ||
      typeof reply.content[0].text !== 'string'
    )
      throw Error('Unavailable or incomplete file');
    return reply.content[0].text;
  }
  async function folders(): Promise<Folder[]> {
    const text = await tool('list_folders', {});
    if (text.startsWith('No folders found.')) return [];
    return text
      .trim()
      .split(/\r?\n/)
      .map((line) => {
        const match = /^- (.+?)  \(\d+ files?\)(  \[allow_writes: true\])?$/.exec(line);
        if (!match || !safe(match[1]) || match[1].includes('/')) throw Error('Unrecognized folder');
        return { id: match[1], name: match[1], writable: !!match[2] };
      });
  }
  return {
    folders,
    async files(folder) {
      const found = (await folders()).filter((f) => f.id === folder.id);
      if (found.length !== 1 || !found[0].writable) throw Error('Folder unavailable');
      const prefix = folder.id + '/';
      const text = await tool('list_files', { file_path: prefix, limit: 1000 });
      if (text.startsWith('No files found matching')) return [];
      const [heading, ...lines] = text.trim().split(/\r?\n/).filter(Boolean);
      const count = /^Found (\d+) of (\d+) file\(s\):$/.exec(heading);
      if (!count || count[1] !== count[2] || lines.length !== Number(count[1]) * 2)
        throw Error('Incomplete list');
      const files: Remote[] = [];
      for (let i = 0; i < lines.length; i += 2) {
        const entry = /^(\d+)\. (.+)$/.exec(lines[i]);
        if (!entry || Number(entry[1]) !== i / 2 + 1 || !/^   Modified: .*  Chunks: \d+$/.test(lines[i + 1]))
          throw Error('Invalid file list');
        const file = /^(.+?\.(?:md|markdown))(?: \([^()\r\n]*\))?$/i.exec(entry[2])?.[1];
        if (!file || !file.startsWith(prefix) || !markdown(file)) continue;
        const read = () => tool('read_file', { file_path: file });
        files.push({
          path: file.slice(prefix.length),
          read,
          async write(before, next) {
            if ((await read()) !== before) throw Error('Source changed');
            await tool('edit_file', { file_path: file, old_text: before, new_text: next });
            if ((await read()) !== next) throw Error('Verify source');
          },
        });
      }
      return files;
    },
  };
}

function dropbox(token: string, transport: typeof fetch): Provider {
  const headers = { Authorization: 'Bearer ' + token };
  async function call(method: string, args: object) {
    return (
      await post(transport, dbx + '/2/files/' + method, { ...headers, ...json }, JSON.stringify(args))
    ).json();
  }
  async function* entries(path: string) {
    let page = await call('list_folder', {
      path,
      recursive: true,
      limit: 2000,
      include_non_downloadable_files: false,
    });
    for (let batch = 0; ; batch++) {
      if (!Array.isArray(page.entries) || batch >= 50) throw Error('Incomplete folder');
      yield* page.entries;
      if (page.has_more === false) break;
      if (!page.cursor) throw Error('Incomplete listing');
      page = await call('list_folder/continue', { cursor: page.cursor });
    }
  }
  function argument(data: object) {
    return JSON.stringify(data).replace(
      /[^\x20-\x7e]/g,
      (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'),
    );
  }
  return {
    async folders() {
      const folders: Folder[] = [];
      for await (const item of entries('')) {
        if (item['.tag'] !== 'folder' || !item.path_display || !safe(item.path_display.slice(1))) continue;
        folders.push({ id: item.id, name: item.path_display.slice(1), writable: true });
      }
      return folders;
    },
    async files(folder) {
      const meta = await call('get_metadata', { path: folder.id });
      if (meta.id !== folder.id || meta['.tag'] !== 'folder' || !meta.path_lower)
        throw Error('Folder unavailable');
      const prefix = meta.path_lower + '/';
      const files: Remote[] = [];
      for await (const item of entries(folder.id)) {
        if (item['.tag'] !== 'file' || !item.path_lower?.startsWith(prefix) || !item.id || !item.rev)
          continue;
        const path = item.path_display
          .split('/')
          .slice(prefix.split('/').length - 1)
          .join('/');
        if (!markdown(path)) continue;
        files.push({
          path,
          id: item.id,
          revision: item.rev,
          async read() {
            if (item.size > 1048576) throw Error('Oversized note');
            const res = await post(transport, content + 'download', {
              ...headers,
              'Dropbox-API-Arg': argument({ path: item.id }),
            });
            const info = JSON.parse(res.headers.get('Dropbox-API-Result') || '{}');
            if (info.id !== item.id || info.rev !== item.rev || info.path_lower !== item.path_lower) throw Error('Source moved');
            return new TextDecoder('utf8', { fatal: true, ignoreBOM: true }).decode(await res.arrayBuffer());
          },
          async write(_before, next) {
            // Conditional replacement by path and revision prevents clobbering a concurrent edit.
            const current = await call('get_metadata', { path: item.id });
            if (current.rev !== item.rev || current.path_lower !== item.path_lower)
              throw Error('Source changed');
            const res = await post(
              transport,
              content + 'upload',
              {
                ...headers,
                'Content-Type': 'application/octet-stream',
                'Dropbox-API-Arg': argument({
                  path: item.path_display,
                  mode: { '.tag': 'update', update: item.rev },
                  autorename: false,
                  strict_conflict: true,
                  mute: true,
                }),
              },
              new TextEncoder().encode(next),
            );
            const saved = await res.json();
            if (
              saved.id !== item.id ||
              saved.content_hash !==
                createHash('sha256').update(createHash('sha256').update(next).digest()).digest('hex')
            )
              throw Error('Verify write');
          },
        });
      }
      return files;
    },
  };
}

export function provider(mode: Mode, token: string, transport = fetch) {
  return mode === 'relay' ? miyo(token, transport) : dropbox(token, transport);
}
