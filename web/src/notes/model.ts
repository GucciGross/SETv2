import { mdToDoc, safeLinkAddress, type TNode } from '../lib/markdown';

export interface Fields {
  title: string;
  folder: string;
  tags: string[];
  template: boolean;
  markdown: string;
  content: TNode | null;
  archived: boolean;
}
export interface Note extends Fields {
  id: string;
  baseId: string;
  updatedAt: string;
  aliases: string[];
  targets: string[];
  frontmatter: string;
}
export type Entry = Omit<Note, 'content' | 'markdown' | 'frontmatter' | 'archived'> & {
  preview: string;
  delegated: boolean;
};
export interface Library {
  notes: Entry[];
  nextOffset: number | null;
}

// Apply the confirmed server version, including any lines merged on the
// server. The library index needs a preview and metadata, never a full body.
export function indexSaved(entries: Entry[], note: Note): Entry[] {
  const old = entries.find((n) => n.id === note.id);
  if (old && Date.parse(old.updatedAt) > Date.parse(note.updatedAt)) return entries;
  const others = entries.filter((n) => n.id !== note.id);
  if (note.archived) return others;
  const { id, baseId, updatedAt, title, folder, tags, aliases, targets, template } = note;
  const preview = Array.from(note.markdown.slice(0, 360)).slice(0, 180).join('');
  return [
    {
      id,
      baseId,
      updatedAt,
      title,
      folder,
      tags,
      aliases,
      targets,
      template,
      preview,
      delegated: old?.delegated ?? false,
    },
    ...others,
  ];
}
export interface Access {
  write: boolean;
  pages: boolean;
  files: boolean;
  imports: boolean;
  download: boolean;
  agents: boolean;
  memoryLinks: boolean;
}

export const emptyNote = (folder = ''): Note => ({
  title: '',
  folder,
  markdown: '',
  content: null,
  tags: [],
  aliases: [],
  targets: [],
  template: false,
  archived: false,
  id: '',
  baseId: '',
  updatedAt: '',
  frontmatter: '',
});

export const notePath = (n: Pick<Entry, 'folder' | 'title'>) => [n.folder, n.title].filter(Boolean).join('/');
export const normalize = (s: string) => s.normalize('NFC').trim().toLowerCase();
const ref = (s: string) => normalize(s.split('#')[0].replace(/\.(md|markdown)$/i, ''));

export function missingNote(target: string, currentFolder: string) {
  const name = target
    .split('#')[0]
    .replace(/\.(md|markdown)$/i, '')
    .trim();
  if (!name || /^(?:note|page|canvas|activity|issue):/i.test(name) || /[\u0000-\u001f\\:*?"<>|]/.test(name))
    return;
  const parts = name.split('/');
  const title = parts.pop()!.trim();
  const folder = parts.length ? parts.join('/') : currentFolder;
  if (
    !title ||
    title.length > 180 ||
    folder.length > 360 ||
    parts.some((p) => !p || p.length > 100 || /^[.]|[. ]$/.test(p))
  )
    return;
  return { ...emptyNote(folder), title };
}

export function sourceLinks(note: Pick<Note, 'content' | 'markdown'>) {
  const found = new Map<string, string>();
  function visit(node: TNode) {
    for (const mark of node.marks ?? []) {
      if (mark.type !== 'link') continue;
      const href = safeLinkAddress(mark.attrs?.href);
      if (href && /^https?:/i.test(href) && !found.has(href)) found.set(href, node.text || href);
    }
    node.content?.forEach(visit);
  }
  visit(note.content ?? mdToDoc(note.markdown));
  return Array.from(found, ([href, name]) => ({ href, name, host: new URL(href).host }));
}

/** An ambiguous title is a choice, never a silent jump to another folder. */
export function indexNotes(notes: Entry[]) {
  const paths = new Map<string, Entry[]>(),
    names = new Map<string, Entry[]>(),
    aliases = new Map<string, Entry[]>();
  function add(bucket: Map<string, Entry[]>, key: string, n: Entry) {
    const list = bucket.get(normalize(key)) ?? [];
    if (!list.includes(n)) list.push(n);
    bucket.set(normalize(key), list);
  }
  for (const note of notes) {
    add(paths, notePath(note), note);
    add(names, note.title, note);
    for (const alias of note.aliases) {
      add(aliases, alias, note);
      add(aliases, alias.split('/').at(-1)!, note);
    }
  }
  const ids = new Map(notes.map((n) => [n.id, n]));
  function find(target: string, folder: string) {
    const stable = target.match(/^note:([a-f0-9-]{36})$/i);
    if (stable) {
      const note = ids.get(stable[1].toLowerCase());
      return note ? [note] : [];
    }
    const query = ref(target);
    const relative = normalize(folder + '/' + query);
    return (
      paths.get(relative) ??
      paths.get(query) ??
      names.get(query) ??
      aliases.get(relative) ??
      aliases.get(query) ??
      []
    );
  }
  const incoming = new Map<string, Set<Entry>>();
  const connected = new Map<string, Set<string>>();
  for (const n of notes) {
    const related = new Set<string>();
    for (const target of n.targets) {
      const hits = find(target, n.folder);
      if (hits.length !== 1 || hits[0] === n) continue;
      const dest = hits[0].id;
      if (!incoming.has(dest)) incoming.set(dest, new Set());
      incoming.get(dest)!.add(n);
      related.add(dest);
    }
    connected.set(n.id, related);
  }
  function suggestions(id: string) {
    const note = ids.get(id);
    if (!note?.tags.length) return [];
    return notes
      .filter((n) => n.id !== id && !incoming.get(id)?.has(n) && !connected.get(id)?.has(n.id))
      .map((n) => ({ note: n, tags: n.tags.filter((tag) => note.tags.includes(tag)) }))
      .filter((match) => match.tags.length)
      .sort((a, b) => b.tags.length - a.tags.length)
      .slice(0, 5);
  }
  return { find, backlinks: (id: string) => Array.from(incoming.get(id) ?? []), suggestions };
}

export function patch(base: Fields, current: Fields) {
  const change: Partial<Fields> = {};
  if (base.title !== current.title && current.title.trim()) change.title = current.title.trim();
  if (base.folder !== current.folder) change.folder = current.folder;
  if (base.template !== current.template) change.template = current.template;
  if (base.archived !== current.archived) change.archived = current.archived;
  if (JSON.stringify(base.tags) !== JSON.stringify(current.tags)) change.tags = current.tags;
  if (base.markdown !== current.markdown || base.content !== current.content) {
    change.markdown = current.markdown;
    change.content = current.content;
  }
  return change;
}

export type Edit = { requestId: string; baseId: string; changes: Partial<Fields> };
export function createBody(edit: Edit) {
  const { title, folder, markdown, content, tags, template } = edit.changes;
  return { requestId: edit.requestId, title: title || undefined, folder, markdown, content, tags, template };
}
export function errorText(error: unknown, fallback: string) {
  return error instanceof Error && 'status' in error && typeof error.status === 'number' && error.status < 500
    ? error.message
    : fallback;
}
