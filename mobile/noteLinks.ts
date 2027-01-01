import type { Entry, PrivateDraft } from './notes';
import type { Session, Space } from './session';

export const linkLimit = 40;
export const choiceLimit = 12;
export const libraryLimit = 100;

export const titleKey = (title: string) => title.normalize('NFC').trim().toLowerCase();

// Match notes/links.ts and Writer's title references. Keep this independent
// of server imports and native modules. Never interpret a target as a route.
export function noteLinks(markdown: string) {
  const links: { title: string; label: string }[] = [];
  const seen = new Set<string>();
  const limit = 200_000;
  let limited = markdown.length > limit;
  let fence = '';
  for (const line of markdown.slice(0, limit).split('\n')) {
    const delimiter = /^\s*(```+|~~~+)/.exec(line)?.[1];
    if (delimiter) {
      if (!fence) fence = delimiter;
      else if (delimiter.startsWith(fence)) fence = '';
      continue;
    }
    if (fence || !line.includes('[[')) continue;
    // Excluding nested open brackets keeps a long string of '[' linear.
    const tokens = /`+[^`]*`+|!?\[(?:[^\[\]]|\[\[[^\[\]]*\]\])*\]\(|(!?)\[\[([^\[\]]+)\]\]/g;
    const lastClose = line.lastIndexOf(')');
    let match;
    while ((match = tokens.exec(line))) {
      const [token, image, wiki] = match;
      // Consume the destination as one token without retrying an unclosed
      // destination at every '[' on the line.
      if (token.endsWith('](') && tokens.lastIndex <= lastClose) {
        tokens.lastIndex = line.indexOf(')', tokens.lastIndex) + 1;
        continue;
      }
      if (image || !wiki) continue;
      const [target, label] = wiki.split('|', 2);
      const title = target.trim().split('#', 1)[0].replace(/\.(md|markdown)$/i, '').trim();
      if (!title || /[\x00-\x1f\x7f]|^[a-z][a-z\d+.-]*:\S|^[/\\]/i.test(title)) continue;
      if (title.length > 180) {
        limited = true;
        continue;
      }
      const key = titleKey(title);
      if (seen.has(key)) continue;
      if (links.length === linkLimit) return { links, limited: true };
      seen.add(key);
      const text = label?.trim();
      links.push({ title, label: text && text.length <= 180 ? text : title });
    }
  }
  return { links, limited };
}

export type ListedNote = Pick<Entry, 'id' | 'title' | 'folder' | 'delegated' | 'targets'>;
export type Library = { notes: ListedNote[]; partial: boolean };

// Retain only bounded metadata from the list the member already opened.
export function listedNotes(notes: Entry[], partial: boolean): Library {
  return {
    notes: notes.slice(0, libraryLimit).map(({ id, title, folder, delegated, targets }) => ({
      id, title, folder, delegated,
      targets: Array.isArray(targets)
        ? targets.slice(0, 500).filter(t => typeof t === 'string' && t.length <= 600)
        : [],
    })),
    partial: partial || notes.length > libraryLimit,
  };
}

export function localNotes(rows: PrivateDraft[], session: Session, space: Space) {
  if (space.role === 'viewer' || space.cloud?.active === false) return [];
  return rows.slice(0, libraryLimit).filter(d =>
    d && d.user === session.userId && d.origin === session.origin && d.space === space.id &&
    typeof d.localId === 'string' && typeof d.title === 'string' && d.title.trim().length <= 180 &&
    typeof d.markdown === 'string',
  );
}

export function exactNotes(title: string, library: Library, drafts: PrivateDraft[]) {
  const key = titleKey(title);
  const saved = new Map(library.notes.filter(n => titleKey(n.title) === key).map(n => [n.id, n]));
  const local = drafts.filter(d => titleKey(d.title) === key);
  return {
    saved: [...saved.values()].slice(0, choiceLimit),
    local: local.slice(0, choiceLimit),
    partial: library.partial,
    more: saved.size > choiceLimit || local.length > choiceLimit,
  };
}
