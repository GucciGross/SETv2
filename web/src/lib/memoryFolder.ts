import { api, getToken } from './api';

type Directory = FileSystemDirectoryHandle & {
  entries(): AsyncIterableIterator<[string, FileSystemHandle]>;
  queryPermission(opts: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission(opts: { mode: 'readwrite' }): Promise<PermissionState>;
};
export const chooseFolder = (
  window as Window & {
    showDirectoryPicker?: (opts: { mode: 'readwrite' }) => Promise<Directory>;
  }
).showDirectoryPicker?.bind(window);

type Pair = { id: string; account: string; space: string; root: string; folder: Directory };
type Entry = { key: string; current: string; base: string };
const options = { mode: 'readwrite' } as const;
const handles = new Map<string, Pair>();
const running = new Set<string>();

async function stored(action: 'put' | 'delete' | 'list', pair?: Pair) {
  return new Promise<Pair[]>((resolve, reject) => {
    const opening = indexedDB.open('set-memory-folders', 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore('links', { keyPath: 'id' });
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const db = opening.result;
      const tx = db.transaction('links', action === 'list' ? 'readonly' : 'readwrite');
      const links = tx.objectStore('links');
      const request = action === 'list' ? links.getAll() : null;
      if (action === 'put') links.put(pair);
      if (action === 'delete') links.delete(pair!.id);
      tx.oncomplete = () => {
        db.close();
        resolve(request?.result ?? []);
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error);
      };
    };
  });
}

async function sha(value: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join('');
}

async function* walk(dir: Directory, path = ''): AsyncGenerator<[string, FileSystemFileHandle]> {
  for await (const [name, handle] of dir.entries()) {
    if (name.startsWith('.') || name === 'node_modules') continue;
    if (handle.kind === 'directory') yield* walk(handle as Directory, path + name + '/');
    else if (/\.(md|markdown)$/i.test(name)) yield [path + name, handle as FileSystemFileHandle];
  }
}

async function read(file: FileSystemFileHandle) {
  const snapshot = await file.getFile();
  if (snapshot.size > 1024 * 1024) throw Error('File too large');
  const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await snapshot.arrayBuffer());
  const prefix = raw.match(/^\uFEFF?(?:---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$))?/)?.[0] ?? '';
  const markdown = raw.slice(prefix.length).replace(/\r\n/g, '\n');
  if (!markdown.trim() || markdown.length > 200000 || markdown.includes('\0')) throw Error('Unsupported text');
  return { raw, prefix, markdown };
}

async function sync(pair: Pair, token: string, active: () => boolean) {
  const { id, space, folder, root } = pair;
  function check() {
    if (!active() || !token || getToken() !== token || !handles.has(id)) throw Error('Account changed');
  }
  function call<T = unknown>(command: unknown) {
    check();
    return api.post<T>('/spaces/' + space + '/memory-links/' + id + '/sync', { root, command });
  }
  const { entries } = await call<{ entries: Entry[] }>({ op: 'list' });
  if ((await folder.queryPermission(options)) !== 'granted') return;
  const prior = new Map(entries.map((e) => [e.key, e]));
  const issues: { key: string; reason: string }[] = [];
  for await (const [path, file] of walk(folder)) {
    check();
    const key = await sha(path);
    const e = prior.get(key);
    prior.delete(key);
    try {
      const { raw, prefix, markdown } = await read(file);
      const local = await sha(markdown);
      if (e?.current === local) {
        if (e.base !== local) await call({ op: 'ack', key, expected: local });
      } else if (!e || e.current === e.base) {
        await call({
          op: 'put',
          key,
          title: file.name.replace(/\.(md|markdown)$/i, '').slice(0, 160),
          markdown,
          expected: e?.base ?? null,
        });
      } else if (local === e.base) {
        const expected = e.current;
        const { markdown: next } = await call<{ markdown: string }>({ op: 'get', key, expected });
        if ((await sha(next)) !== expected) throw Error('Changed revision');
        const out = await file.createWritable();
        try {
          await out.write(prefix + (raw.includes('\r\n') ? next.replace(/\n/g, '\r\n') : next));
          if ((await read(file)).raw !== raw) throw Error('Changed file');
          check();
          await out.close();
        } catch (error) {
          await out.abort().catch(() => {});
          throw error;
        }
        if ((await sha((await read(file)).markdown)) !== expected) throw Error('Verify saved copy');
        await call({ op: 'ack', key, expected });
      } else issues.push({ key, reason: 'conflict' });
    } catch (error) {
      if ([401, 403].includes((error as { status: number }).status)) throw error;
      issues.push({ key, reason: 'error' });
    }
  }
  for (const key of prior.keys()) issues.push({ key, reason: 'missing' });
  await call({ op: 'report', issues: issues.slice(0, 5000) });
}

function wake() {
  window.dispatchEvent(new Event('set-folders-changed'));
}
export async function pairFolder(folder: Directory, id: string, account: string, space: string) {
  const pair = { id, account, space, folder, root: await sha(crypto.randomUUID()) };
  await stored('put', pair);
  handles.set(id, pair);
  wake();
}
export async function forgetFolder(id: string) {
  const pair = handles.get(id);
  handles.delete(id);
  if (pair) await stored('delete', pair);
}
export function grantFolder(id: string) {
  return handles.get(id)?.folder.requestPermission(options).then(wake);
}
export function hasFolder(id: string) {
  return handles.has(id);
}

export function watchFolders(account: string) {
  let active = true;
  const token = getToken();
  async function cycle() {
    if (!window.indexedDB || !token || token !== getToken()) return;
    const pairs = await stored('list');
    for (const pair of pairs) {
      if (!active || pair.account !== account || running.has(pair.id)) continue;
      handles.set(pair.id, pair);
      running.add(pair.id);
      try {
        await navigator.locks.request('set-memory-' + pair.id, { ifAvailable: true }, async (lock) => {
          if (lock) await sync(pair, token, () => active);
        });
      } catch {
        /* Offline or permission changed. Retry on focus and on the next tick. */
      } finally {
        running.delete(pair.id);
      }
    }
  }
  const run = () => {
    void cycle().catch(() => {});
  };
  run();
  const timer = window.setInterval(run, 30000);
  window.addEventListener('focus', run);
  window.addEventListener('set-folders-changed', run);
  return () => {
    active = false;
    handles.clear();
    window.clearInterval(timer);
    window.removeEventListener('focus', run);
    window.removeEventListener('set-folders-changed', run);
  };
}
