import { api, getToken } from './api';

import { sha, folderNotes, syncNotes, type Directory } from './memoryTransfer';

export const chooseFolder = (
  window as Window & {
    showDirectoryPicker?: (opts: { mode: 'readwrite' }) => Promise<Directory>;
  }
).showDirectoryPicker?.bind(window);

type Pair = { id: string; account: string; space: string; root: string; folder: Directory };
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

async function sync(pair: Pair, token: string, active: () => boolean) {
  const { id, space, folder, root } = pair;
  function check() {
    if (!active() || !token || getToken() !== token || !handles.has(id)) throw Error('Account changed');
  }
  function call<T = unknown>(command: unknown) {
    check();
    return api.post<T>('/spaces/' + space + '/memory-links/' + id + '/sync', { root, command });
  }
  if ((await folder.queryPermission(options)) !== 'granted') return;
  await syncNotes(folderNotes(folder), call, check);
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
