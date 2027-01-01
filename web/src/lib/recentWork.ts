import type { Focus } from './nextLearningTask';
import type { Space } from '../stores/app';

/** Keep five navigation targets on this browser. Never persist titles, document
 * text, query strings, positions, or dates. Local storage is untrusted. */
export type WorkKind = 'page' | 'notebook';
type Item = { id: string; title: string };
export type WorkLink = { route: string; kind: WorkKind; title: string };
const uuid = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
const valid = new RegExp('^(page|notebook)/' + uuid + '$');
const noteId = new RegExp('^' + uuid + '$');
export const isNoteId = (value: unknown): value is string => typeof value === 'string' && noteId.test(value);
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

// A Quick capture receipt belongs only to the open workspace. Never put
// private notes in the persisted list or the assistant's Home shortcut.
export function capturedNote(userId: string | undefined, spaceId: string | undefined, value: unknown) {
  if (!userId || !spaceId || !isNoteId(value)) return;
  const key = recentKey(userId, spaceId);
  if (Array.isArray(readRecent(key))) return { key, path: '/app/space/' + spaceId + '/notes/' + value };
}

// A route change alone says nothing about whether Notes could load the note.
export function captureDestination(note: ReturnType<typeof capturedNote>, userId: string | undefined,
  spaceId: string | undefined, route: string) {
  if (!note || !userId || !spaceId || note.key !== recentKey(userId, spaceId)) return;
  return { path: note.path, atNote: route.replace(/\/$/, '') === note.path };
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

// Only the direct app renders this dashboard. The separate Relay portal
// doesn't sign in here. Remote access owns the actual connector status.
export function homeContinuation(space: Pick<Space, 'id' | 'cloud'> | undefined, suggested: Focus | null,
  recent: WorkLink | undefined, { captured, ready, scheduled }: { captured: boolean; ready: boolean; scheduled: boolean }) {
  const base = space && '/app/space/' + space.id;
  const direct = !!space && !space.cloud;
  const relaySettings = direct ? base + '/settings?tab=relay' : undefined;
  const returning = (direct && captured) || !!recent;
  // Keep shared checkboxes under Open tasks when there's personal work
  // to resume. Never displace a lesson or hide a scheduled check.
  const checklistBelow = direct && returning && ready && !scheduled && suggested?.source === 'page';
  const focus = checklistBelow ? null : suggested;
  // The assistant menu only gets an existing assignment or a resolved
  // page/notebook. Its contents must not depend on a private capture.
  const shortcut = ready && suggested ? { label: suggested.action, url: suggested.url }
    : recent && base ? { label: 'Reopen ' + recent.title, url: base + '/' + recent.route } : null;
  return { relaySettings, returning, checklistBelow, focus, shortcut };
}
