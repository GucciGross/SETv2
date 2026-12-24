/** Keep five navigation targets on this browser. Never persist titles, document
 * text, query strings, positions, or dates. Local storage is untrusted. */
export type WorkKind = 'page' | 'notebook';
type Item = { id: string; title: string };
export type WorkLink = { route: string; kind: WorkKind; title: string };
const valid = /^(page|notebook)\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const limit = 5;
export const recentKey = (userId: string, spaceId: string) => 'set_recent:' + userId + ':' + spaceId;
export type Recent = string[] | 'paused' | 'unavailable';

export function readRecent(key: string): Recent {
  try {
    const value = localStorage.getItem(key);
    if (value === 'paused') return 'paused';
    if (!value || value.length > 500) return [];
    return [...new Set(value.split(',').filter(route => valid.test(route)))].slice(0, limit);
  } catch { return 'unavailable'; }
}

export function saveRecent(key: string, value: string[] | 'paused') {
  try {
    if (!value.length) localStorage.removeItem(key);
    else localStorage.setItem(key, value === 'paused' ? value : value.filter(route => valid.test(route)).slice(0, limit).join(','));
    return true;
  } catch { return false; }
}

export function rememberVisit(key: string, kind: WorkKind, id: string) {
  const route = kind + '/' + id;
  if (!valid.test(route)) return;
  const list = readRecent(key);
  if (Array.isArray(list) && list[0] !== route) saveRecent(key, [route, ...list.filter(r => r !== route)]);
}

// Links only exist if these IDs are still in this workspace's current lists.
export function recentLinks(list: Recent, pages: Item[], notebooks: Item[]): WorkLink[] {
  if (!Array.isArray(list)) return [];
  return list.flatMap(route => {
    if (!valid.test(route)) return [];
    const [type, id] = route.split('/');
    const kind = type as WorkKind;
    const item = (kind === 'page' ? pages : notebooks).find(row => row.id === id);
    return item ? [{ kind, route, title: item.title?.trim() || 'Untitled' }] : [];
  });
}
