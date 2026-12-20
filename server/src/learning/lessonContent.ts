import { isDeepStrictEqual } from 'node:util';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { mdToDoc, nodeToMd, type TNode } from '../lib/markdown.js';
import { assertTrainingMarkdown, DocumentError } from './documents.js';

export type LessonPage = { id: string; title: string; markdown: string; content?: TNode | null };
export type FrozenPage = Omit<LessonPage, 'content'> & { content?: { type: 'doc'; content: TNode[] } };
const local = /^\/api\/files\/([0-9a-f-]{36})$/i;
const uuid = z.string().uuid();
export const media = {
  image: ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif'],
  audio: ['audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/wav', 'audio/webm', 'audio/x-wav'],
  video: ['video/mp4', 'video/webm', 'video/ogg'],
};
const nodes = new Set([
  'doc',
  'paragraph',
  'text',
  'heading',
  'blockquote',
  'bulletList',
  'orderedList',
  'taskList',
  'listItem',
  'taskItem',
  'horizontalRule',
  'table',
  'tableRow',
  'tableCell',
  'tableHeader',
  'hardBreak',
  'codeBlock',
]);
const marks = new Set(['bold', 'italic', 'underline', 'strike', 'highlight', 'code', 'subscript', 'superscript']);

// Plain paragraphs and simple lists already round-trip through the original
// edition reader. Preserve their wire shape and digest across upgrades.
function requiresBlocks(n: TNode): boolean {
  return (
    !['doc', 'paragraph', 'text', 'orderedList', 'bulletList', 'listItem'].includes(n.type) ||
    !!n.marks?.length ||
    !!n.content?.some(requiresBlocks)
  );
}

// These are data for a read-only renderer, never arbitrary HTML, attributes,
// executable checkpoints, editor plugins or frames. Keep file access local.
function webUrl(value: unknown): string {
  if (typeof value === 'string' && /^https?:\/\//i.test(value) && !/[\s\\]/.test(value)) {
    try {
      const url = new URL(value);
      if (!url.username && !url.password) return value;
    } catch {
      /* handled below */
    }
  }
  throw new DocumentError('Use a web address or select a workspace file.');
}

function safeLink(value: unknown) {
  if (typeof value === 'string' && /^[a-z0-9_-][^:\\&\s]*$/i.test(value)) return value;
  if (
    typeof value === 'string' &&
    /^(?:mailto:|tel:|#|\/(?!\/)|\.{1,2}\/)/i.test(value) &&
    !/[\x00-\x1f\\]/.test(value)
  )
    return value;
  return webUrl(value);
}

function parsed(markdown: string) {
  try {
    return mdToDoc(markdown);
  } catch {
    throw new DocumentError('Check the links and formatting in this lesson.');
  }
}

export function needsEditor(page: LessonPage) {
  if (!page.content) return false;
  try {
    return !isDeepStrictEqual(page.content, parsed(page.markdown));
  } catch {
    return true;
  }
}

type Block = { node: TNode; page_id: string };
async function referencedBlocks(db: PoolClient, space: string, ids: string[], pages: LessonPage[]) {
  const found = new Map<string, Block>();
  const remember = (node: TNode, page_id: string) => {
    const key = node.attrs?.blockId;
    if (!ids.includes(key) || !['paragraph', 'heading'].includes(node.type)) return;
    if (found.has(key))
      throw new DocumentError('A referenced block has multiple sources. Paste its reviewed wording instead.');
    found.set(key, { node, page_id });
  };
  if (!ids.length) return found;
  // Resolve references to fellow lessons from the proposed documents.
  for (const page of pages) for (const node of page.content?.content ?? []) remember(node, page.id);
  const { rows } = await db.query<Block>(
    `SELECT p.id page_id,b.node FROM pages p JOIN guidance_pages g ON g.id=p.id AND g.space_id=p.space_id
     CROSS JOIN LATERAL jsonb_path_query(p.content,'strict $.** ? (exists (@.attrs.blockId))') b(node)
     WHERE p.space_id=$1 AND NOT g.is_template AND NOT g.superseded AND NOT g.working_copy
       AND NOT (p.id=ANY($2::uuid[])) AND b.node->'attrs'->>'blockId'=ANY($3::text[])
       AND b.node->>'type' IN ('paragraph','heading') ORDER BY p.id LIMIT 201 FOR SHARE OF p`,
    [space, pages.map((p) => p.id), ids],
  );
  for (const row of rows) remember(row.node, row.page_id);
  if (found.size !== ids.length)
    throw new DocumentError(
      'A referenced block is missing or under review. Paste its approved wording or restore the source.',
    );
  return found;
}

// Snapshot every supported native node, dropping editor state and untrusted
// attributes. Markdown remains the text projection for search and generators.
export async function freezeLessons(db: PoolClient, space: string, pages: LessonPage[]): Promise<FrozenPage[]> {
  const files = new Map<string, Set<string>>();
  const references = [
    ...new Set(
      pages.flatMap((p) => [...p.markdown.matchAll(/^[ \t]*\(\(([0-9a-f-]{8,})\)\)[ \t]*$/gim)].map((m) => m[1])),
    ),
  ];
  if (references.length > 200) throw new DocumentError('Use at most 200 referenced blocks per edition.');
  const blocks = await referencedBlocks(db, space, references, pages);
  function attachment(type: keyof typeof media, attrs: NonNullable<TNode['attrs']>): TNode {
    const src = String(attrs.src ?? '');
    const file = local.exec(src)?.[1]?.toLowerCase();
    if (file && uuid.safeParse(file).success) {
      const types = new Set<string>(media[type]);
      if (files.has(file) && !media[type].some((mime) => files.get(file)!.has(mime)))
        throw new DocumentError('Check the file type of each attachment.');
      files.set(file, types);
    } else webUrl(src);
    return { type, attrs: { src, alt: String(attrs.alt || attrs.title || '').slice(0, 1000) } };
  }
  const clean = lessonCleaner(attachment, blocks);

  const result = pages.map(({ id, title, markdown, content }, index): FrozenPage => {
    try {
      // Media is checked above and approved code is displayed as inert text.
      // Keep raw HTML and active link schemes out of every projection.
      assertTrainingMarkdown(markdown, 'reviewed');
      const fromText = parsed(markdown);
      const source = content ?? fromText;
      if (source.type !== 'doc' || !Array.isArray(source.content))
        throw new DocumentError('Check the source document.');
      const native = !isDeepStrictEqual(source, fromText);
      if (native && nodeToMd(source).trim() !== markdown.trim())
        throw new DocumentError('The saved blocks and text disagree. Reopen the source page and save it again.');
      const doc = clean(source);
      const rich = native || requiresBlocks(doc);
      for (const [key, block] of blocks)
        markdown = markdown.replaceAll('((' + key + '))', () => nodeToMd(block.node));
      return { id, title, markdown, ...(rich && { content: { type: 'doc', content: doc.content ?? [] } }) };
    } catch (error) {
      throw new DocumentError(
        'Lesson ' +
          (index + 1) +
          ' â€” ' +
          (error instanceof DocumentError ? error.message : 'Check the source blocks and links.'),
      );
    }
  });
  if (files.size) {
    const { rows } = await db.query(
      `SELECT id,mime FROM files WHERE space_id=$1 AND id=ANY($2::uuid[])
      AND pending_until IS NULL ORDER BY id FOR SHARE`,
      [space, [...files.keys()]],
    );
    if (
      rows.length !== files.size ||
      rows.some((row) => !files.get(row.id)?.has((row.mime ?? '').split(';')[0].toLowerCase()))
    )
      throw new DocumentError('Choose a matching image, audio or video file saved in this workspace.');
  }
  return result;
}

export function lessonCleaner(
  attachment: (type: keyof typeof media, attrs: NonNullable<TNode['attrs']>) => TNode,
  blocks: Map<string, Block> = new Map(),
) {
  let remaining = 30000;
  return function clean(node: TNode, depth = 0): TNode {
    if (!node || depth > 32 || --remaining < 0)
      throw new DocumentError('Simplify nested or very long lesson blocks.');
    const type = node.type === 'hard_break' ? 'hardBreak' : node.type;
    const attrs = node.attrs ?? {};
    if (type === 'blockRef') {
      const source = blocks.get(attrs.blockId);
      if (!source) throw new DocumentError('Check the referenced block on the source page.');
      return { type: 'blockquote', content: [clean(source.node, depth + 1)] };
    }
    if (type === 'youtube') return attachment('video', attrs);
    if (type === 'image' || type === 'video' || type === 'audio') return attachment(type, attrs);
    if (type === 'paragraph') {
      const match = nodeToMd(node)
        .trim()
        .match(/^@\[(video|audio)\]\(([^)\s]+)\)$/);
      if (match) return attachment(match[1] as 'video' | 'audio', { src: match[2] });
    }
    if (!nodes.has(type))
      throw new DocumentError(
        'This lesson contains an unsupported block. Convert it to text in the editor first.',
      );
    const copy: TNode = { type };
    if (type === 'text') {
      if (typeof node.text !== 'string') throw new DocumentError('Check the text blocks in this lesson.');
      copy.text = node.text;
      if (node.marks?.length)
        copy.marks = node.marks.map((mark) => {
          if (marks.has(mark.type)) return { type: mark.type };
          if (mark.type === 'link') return { type: 'link', attrs: { href: safeLink(mark.attrs?.href) } };
          if (mark.type === 'wikiLink')
            return { type: 'wikiLink', attrs: { target: String(mark.attrs?.target || '') } };
          throw new DocumentError('Convert unsupported formatting to regular text before approval.');
        });
    }
    if (type === 'heading') copy.attrs = { level: Math.min(6, Math.max(1, Number(attrs.level) || 2)) };
    if (type === 'orderedList') copy.attrs = { start: Math.max(1, Number(attrs.start) || 1) };
    if (type === 'taskItem') copy.attrs = { checked: attrs.checked === true };
    if (type === 'codeBlock') copy.attrs = { language: String(attrs.language || '').slice(0, 64) };
    if (type === 'tableHeader' || type === 'tableCell')
      copy.attrs = {
        colspan: Math.min(100, Math.max(1, Number(attrs.colspan) || 1)),
        rowspan: Math.min(100, Math.max(1, Number(attrs.rowspan) || 1)),
        alignment: ['left', 'right', 'center'].includes(attrs.alignment) ? attrs.alignment : null,
      };
    if (node.content?.length) copy.content = node.content.map((child) => clean(child, depth + 1));
    return copy;
  };
}
