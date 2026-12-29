import { z } from 'zod';
import { wikiTargets } from './links.js';
import { docToMd, safeLinkAddress, type TNode } from '../lib/markdown.js';
import { tagList } from '../spaces/tags.js';
import { conflictingKeys, mergeLines } from '../pages/reconcile.js';
import { conflict } from '../pages/history.js';

export const uuid = z.string().uuid().toLowerCase();
export const validText = (max: number) =>
  z
    .string()
    .max(max)
    .refine((s) => !/[\0\uD800-\uDFFF]/u.test(s));
export const folder = z
  .string()
  .trim()
  .max(360)
  .refine(
    (path) =>
      !path ||
      path
        .split('/')
        .every((part) => !!part.trim() && !/^[.]|[\\:*?"<>|\x00-\x1f]|[. ]$/.test(part) && part.length <= 100),
  );
export const title = z
  .string()
  .trim()
  .min(1)
  .max(180)
  .regex(/^[^\x00-\x1f\u007f]+$/);
export const excerpt = z.strictObject({
  baseId: uuid,
  requestId: uuid,
  title,
  passage: validText(1600).refine(s => !!s.trim() && s === s.trim()),
});
const nodeKinds = new Set([
  'doc',
  'paragraph',
  'heading',
  'text',
  'bulletList',
  'orderedList',
  'listItem',
  'taskList',
  'taskItem',
  'blockquote',
  'codeBlock',
  'horizontalRule',
  'hardBreak',
  'table',
  'tableRow',
  'tableCell',
  'tableHeader',
  'image',
]);
const markKinds = new Set(['bold', 'italic', 'code', 'strike', 'highlight', 'underline', 'link', 'wikiLink']);
export const privateImage = /^\/api\/files\/notes\/[a-f0-9-]{36}$/;
const inline = new Set(['text', 'image', 'hardBreak']);
const attributes = (attrs?: TNode['attrs']) =>
  attrs === undefined ||
  (!!attrs &&
    typeof attrs === 'object' &&
    !Array.isArray(attrs) &&
    Object.entries(attrs).every(([key, value]) => {
      if (value === null || typeof value === 'boolean' || Number.isSafeInteger(value)) return true;
      if (key === 'colwidth')
        return Array.isArray(value) && value.length <= 100 && value.every(Number.isSafeInteger);
      return typeof value === 'string' && value.length <= 4096 && !/[\0\uD800-\uDFFF]/u.test(value);
    }));
function validDocument(node: TNode, depth = 0, parent?: string): boolean {
  if (depth > 32 || !node || !nodeKinds.has(node.type) || (node.type === 'doc') !== !depth) return false;
  if (
    Object.keys(node).some((k) => !['type', 'attrs', 'text', 'marks', 'content'].includes(k)) ||
    !attributes(node.attrs)
  )
    return false;
  if (inline.has(node.type) !== ['paragraph', 'heading', 'codeBlock'].includes(parent ?? '')) return false;
  if (
    node.type === 'text'
      ? typeof node.text !== 'string' || !node.text || /[\0\uD800-\uDFFF]/u.test(node.text)
      : node.text !== undefined
  )
    return false;
  if (node.type === 'image' && !privateImage.test(node.attrs?.src)) return false;
  if (node.type === 'heading' && ![1, 2, 3, 4, 5, 6].includes(node.attrs?.level)) return false;
  if (
    node.marks !== undefined &&
    (!Array.isArray(node.marks) ||
      node.marks.length > markKinds.size ||
      !node.marks.every(
        (m) =>
          m &&
          markKinds.has(m.type) &&
          attributes(m.attrs) &&
          (m.type !== 'link' || safeLinkAddress(m.attrs?.href)) &&
          (m.type !== 'wikiLink' || typeof m.attrs?.target === 'string'),
      ))
  )
    return false;
  if (
    node.content !== undefined &&
    (inline.has(node.type) ||
      node.type === 'horizontalRule' ||
      !Array.isArray(node.content) ||
      !node.content.every((c) => validDocument(c, depth + 1, node.type)))
  )
    return false;
  return depth > 0 || !!node.content?.length;
}
const fields = z
  .object({
    title,
    markdown: validText(200000),
    folder,
    tags: tagList,
    template: z.boolean(),
    archived: z.boolean(),
    content: z.custom<TNode>((n) => validDocument(n as TNode)).nullable(),
  })
  .strict();
export const create = z
  .object({
    requestId: uuid,
    title: title.optional(),
    folder: folder.default(''),
    markdown: validText(200000).default(''),
    content: fields.shape.content.default(null),
    tags: tagList.default([]),
    template: z.boolean().default(false),
  })
  .strict();
export const edit = z
  .object({
    requestId: uuid,
    baseId: uuid,
    changes: fields.partial().refine((v) => Object.keys(v).length && (!('content' in v) || 'markdown' in v)),
  })
  .strict();
export type Change = z.infer<typeof edit>;
export type Note = z.output<typeof fields> & { frontmatter: string; aliases: string[] };
export const notePath = (n: Pick<Note, 'title' | 'folder'>) => [n.folder, n.title].filter(Boolean).join('/');
export const normalized = (s: string) => s.normalize('NFC').trim().toLowerCase();
export const targetKey = (s: string) => normalized(s.split('#')[0].replace(/\.(md|markdown)$/i, ''));

export function noteDetails(note: Note) {
  const { title: _title, markdown, ...details } = note;
  if (note.content && docToMd(note.content) !== markdown)
    conflict(
      'The formatted text and Markdown differ. Reopen the draft and review its text before saving.',
      422,
    );
  return {
    ...details,
    targets: [
      ...new Set(
        wikiTargets(markdown)
          .map(targetKey)
          .filter((s) => s && s.length <= 600),
      ),
    ].slice(0, 500),
  };
}

export function reconcileNote(base: Note, current: Note, changes: Change['changes']): Note {
  const fields = { ...changes, ...(changes.markdown !== undefined && { content: changes.content ?? null }) };
  if (base.archived !== current.archived || (fields.archived !== undefined && base !== current))
    conflict('The note changed. Reopen it before moving it to or from Trash.');
  const conflicts = conflictingKeys(base, current, fields);
  if (
    changes.markdown !== undefined &&
    (current.content || base.content || fields.content) &&
    (current.markdown !== base.markdown || conflicts.includes('content'))
  )
    conflict('Formatting or text changed. Compare the saved note with your draft.');
  if (conflicts.length === 1 && conflicts[0] === 'markdown') {
    const merged = mergeLines(base.markdown, changes.markdown!, current.markdown);
    if (merged !== undefined && merged.length <= 200000) {
      fields.markdown = merged;
      conflicts.pop();
    }
  }
  if (conflicts.length)
    conflict('Another edit changed ' + conflicts.join(', ') + '. Compare your draft with the saved note.');
  const updated = { ...current, ...fields };
  if (notePath(updated) !== notePath(current)) {
    updated.aliases = [...new Set([...current.aliases, notePath(current)])].slice(-50);
  }
  return updated;
}
