import path from 'node:path/posix';
import { normalized, notePath, targetKey } from './model.js';
import { mapLinks } from './links.js';
import { safeName } from './archive.js';

export type Portable = {
  page_id: string;
  title: string;
  folder: string;
  aliases: string[];
  tags: string[];
  template: boolean;
  frontmatter: string;
  body: string | null;
};

function encodePart(value: string) {
  return encodeURIComponent(value).replace(/\(/g, '%28').replace(/\)/g, '%29');
}

export function relative(folder: string, file: string) {
  return path
    .relative(folder || '.', file)
    .split('/')
    .map(encodePart)
    .join('/');
}

// Allocate filenames first. A renamed, moved or sanitized target can be
// referenced long before the corresponding file is written to the archive.
export function portablePaths(notes: Omit<Portable, 'body' | 'frontmatter'>[]) {
  const names = new Set<string>();
  const titles = new Map<string, Set<string>>(),
    paths = new Map<string, string>(),
    aliases = new Map<string, Set<string>>();
  const files = new Map<string, string>();
  function add(group: Map<string, Set<string>>, key: string, id: string) {
    const label = normalized(key);
    if (!group.has(label)) group.set(label, new Set());
    group.get(label)!.add(id);
  }
  for (const n of notes) {
    const filename = safeName(n.title);
    let name = path.join(n.folder, filename + '.md'),
      suffix = 1;
    while (names.has(normalized(name))) name = path.join(n.folder, filename + ' ' + ++suffix + '.md');
    names.add(normalized(name));
    files.set(n.page_id, name);
    paths.set(normalized(notePath(n)), n.page_id);
    add(titles, n.title, n.page_id);
    for (const alias of n.aliases) {
      add(aliases, alias, n.page_id);
      add(aliases, path.basename(alias), n.page_id);
    }
  }
  function resolve(name: string, folder: string) {
    const key = targetKey(name);
    if (/^note:[a-f0-9-]{36}$/.test(key)) return key.slice(5);
    const local = normalized(folder + '/' + key);
    const direct = paths.get(local) ?? paths.get(key);
    if (direct) return direct;
    const group = titles.get(key) ?? aliases.get(local) ?? aliases.get(key);
    if (group?.size === 1) return [...group][0];
  }
  function body(note: Portable) {
    return mapLinks(note.body!, (m, image, wiki) => {
      if (image || !wiki) return m;
      const [raw, alias] = wiki.split('|');
      const target = resolve(raw, note.folder);
      const file = target && files.get(target);
      if (!file) return m;
      const fragment = raw.includes('#') ? '#' + encodePart(raw.slice(raw.indexOf('#') + 1)) : '';
      const text = (alias || raw).replace(/[\[\]]/g, ' ');
      return '[' + text + '](' + relative(note.folder, file) + fragment + ')';
    });
  }
  return { files, body };
}
