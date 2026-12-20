import { z } from 'zod';
import { isDeepStrictEqual } from 'node:util';
import { digest } from '../files/storage.js';
import { mdToDoc, nodeToMd, type TNode } from '../lib/markdown.js';
import { DocumentError, assertTrainingMarkdown } from './documents.js';
import { lessonCleaner, media, needsEditor, type LessonPage } from './lessonContent.js';
import { recallSchema } from './practice.js';

const title = z.string().trim().min(1).max(160);
export const trainingSchema = z
  .object({
    requestId: z.string().uuid(),
    draftVersion: z.number().int().positive().max(2147483646).optional(),
    title,
    description: z.string().trim().max(2000).default(''),
    lessons: z
      .array(
        z
          .object({
            title,
            markdown: z.string().min(1),
            note: z.string().trim().max(2000).optional(),
            recall: recallSchema.optional(),
          })
          .strict(),
      )
      .min(1)
      .max(40),
  })
  .strict();

const MiB = 1024 * 1024;
export const importBytes = 50 * MiB;
export const mediaBytes = 32 * MiB;
export const maxAssets = 100;
export const fileSpec = z
  .object({
    id: z.string().regex(/^[a-f0-9]{64}$/),
    name: z
      .string()
      .trim()
      .min(1)
      .max(255)
      .regex(/^[^/\\\x00-\x1f\x7f]+$/)
      .refine((s) => s !== '.' && s !== '..'),
    mime: z.string().refine((value) => Object.values(media).flat().includes(value)),
  })
  .strict();
export const assetList = fileSpec
  .extend({
    data: z
      .string()
      .min(4)
      .max(4 * Math.ceil(mediaBytes / 3)),
  })
  .array()
  .max(maxAssets);
export type Asset = z.infer<typeof assetList>[number];

// Bound the tree before the recursive editor converters see untrusted JSON.
const attrs = z.record(z.string(), z.union([z.string(), z.number().finite(), z.boolean(), z.null()]));
const block = z
  .object({
    type: z.string(),
    text: z.string().optional(),
    attrs: attrs.optional(),
    marks: z
      .array(z.object({ type: z.string(), attrs: attrs.optional() }).strict())
      .max(16)
      .optional(),
    content: z.array(z.unknown()).optional(),
  })
  .strict();
export const importDoc = z.custom<TNode>((doc: unknown) => {
  let remaining = 30_000;
  function check(value: unknown, depth: number): boolean {
    if (depth > 32 || --remaining < 0) return false;
    const node = block.safeParse(value);
    if (!node.success) return false;
    const { type, content, text, marks } = node.data;
    if (type === 'doc' ? depth !== 0 || !content?.length : !depth) return false;
    if (type === 'text') return typeof text === 'string' && !content;
    return text === undefined && !marks && (!content || content.every((child) => check(child, depth + 1)));
  }
  return check(doc, 0);
});

export const portableCourse = trainingSchema.omit({ requestId: true, draftVersion: true }).extend({
  lessons: trainingSchema.shape.lessons.element.extend({ content: importDoc.optional() }).array().min(1).max(40),
});
type Lessons = z.infer<typeof portableCourse>['lessons'];

// Check the container signature as well as its declared type. Never accept
// executable documents, SVG, or an arbitrary application/* upload as media.
export function matchesMedia(data: Buffer, mime: string) {
  const at = (offset: number, token: string) => data.toString('latin1', offset, offset + token.length) === token;
  switch (mime) {
    case 'image/png':
      return at(0, '\x89PNG\r\n\x1a\n');
    case 'image/jpeg':
      return at(0, '\xff\xd8\xff');
    case 'image/gif':
      return at(0, 'GIF87a') || at(0, 'GIF89a');
    case 'image/webp':
      return at(0, 'RIFF') && at(8, 'WEBP');
    case 'image/avif':
      return at(4, 'ftypavif') || at(4, 'ftypavis');
    case 'audio/wav':
    case 'audio/x-wav':
      return at(0, 'RIFF') && at(8, 'WAVE');
    case 'audio/mpeg':
      return at(0, 'ID3') || (data[0] === 255 && (data[1] & 224) === 224);
    case 'audio/ogg':
    case 'video/ogg':
      return at(0, 'OggS');
    case 'audio/webm':
    case 'video/webm':
      return at(0, '\x1aE\xdf\xa3');
    case 'audio/mp4':
    case 'video/mp4':
      return at(4, 'ftyp') && !/^avi[fs]|^hei[cf]/.test(data.toString('latin1', 8, 12));
    default:
      return false;
  }
}

export function validateAssets(assets: Asset[] = []) {
  let total = 0;
  const files = new Map<string, Omit<Asset, 'data'> & { data: Buffer }>();
  for (const { id, name, mime, data } of assets) {
    const bytes = Buffer.from(data, 'base64');
    total += bytes.length;
    if (total > mediaBytes || files.size >= maxAssets)
      throw new DocumentError('Use at most 100 media files and 32 MiB of media per course.');
    if (files.has(id) || bytes.toString('base64') !== data || digest(bytes) !== id || !matchesMedia(bytes, mime))
      throw new DocumentError(
        'A media file is duplicated, damaged or has the wrong file type. Export a fresh copy.',
      );
    files.set(id, { id, name, mime, data: bytes });
  }
  return files;
}

export function visitLinks(node: TNode, resolve: (href: string) => string) {
  for (const mark of node.marks ?? [])
    if (mark.type === 'link' && mark.attrs) mark.attrs.href = resolve(mark.attrs.href);
  for (const child of node.content ?? []) visitLinks(child, resolve);
}

// Only use the read-only renderer for an actual formatting difference. Both
// projections of an ordinary live page must keep using the normal editor.
export function hasRichLesson(page: LessonPage) {
  if (!page.content || !needsEditor(page) || !importDoc.safeParse(page.content).success) return false;
  try {
    const clean = lessonCleaner((type, attrs) => ({
      type,
      attrs: {
        src: String(attrs.src || ''),
        alt: String(attrs.alt || attrs.title || ''),
      },
    }));
    const doc = clean(page.content);
    return nodeToMd(doc).trim() === page.markdown.trim() && !isDeepStrictEqual(doc, clean(mdToDoc(page.markdown)));
  } catch {
    return false;
  }
}

// A supplied editor document can preserve richer formatting than Markdown.
// Accept it only when it represents the same lesson. Validate both projections,
// including links that could otherwise be hidden by a different renderer.
export function prepareRichLessons(lessons: Lessons, assets: Asset[] = [], draft = false) {
  const files = validateAssets(assets);
  const used = new Set<string>();
  if (
    lessons.reduce((n, l) => n + l.markdown.length, 0) > 200_000 ||
    Buffer.byteLength(JSON.stringify(lessons)) > 3 * MiB
  )
    throw new DocumentError('Keep lessons within 200,000 characters and 3 MiB of formatting.');
  function reference(src: string, kind?: keyof typeof media) {
    if (!kind && !src.startsWith('media/')) {
      if (/^\/api\/files\//i.test(src)) throw new DocumentError('Use Export course to include workspace files.');
      return src;
    }
    const id = /^media\/([0-9a-f]{64})$/.exec(src)?.[1];
    const file = id && files.get(id);
    if (!file || (kind && !media[kind].includes(file.mime)))
      throw new DocumentError('Missing or mismatched media. Use Export course to include the original files.');
    used.add(file.id);
    return src;
  }
  const cleaner = () =>
    lessonCleaner((type, attrs) => ({
      type,
      attrs: {
        src: reference(String(attrs.src), type),
        alt: String(attrs.alt || attrs.title || '').slice(0, 1000),
      },
    }));
  const clean = cleaner(),
    cleanText = cleaner();
  const prepared = lessons.map(({ markdown, content, ...step }, i) => {
    try {
      if (draft && !content) return { ...step, markdown };
      if (/\/api\/files\//i.test(markdown))
        throw new DocumentError('Use Export course to include workspace files.');
      assertTrainingMarkdown(markdown.replace(/(!\[|@\[(?:audio|video)\]\()/gi, '['));
      assertTrainingMarkdown(markdown, 'reviewed');
      const parsed = cleanText(mdToDoc(markdown));
      visitLinks(parsed, reference);
      const native = content ? clean(content) : undefined;
      if (native) {
        visitLinks(native, reference);
        if (!isDeepStrictEqual(native, parsed) && nodeToMd(native).trim() !== markdown.trim())
          throw new DocumentError('The formatted lesson differs from its text. Review the lesson again.');
      }
      return { ...step, markdown, ...(native && { content: native }) };
    } catch (error) {
      throw new DocumentError(
        'Lesson ' +
          (i + 1) +
          ' — ' +
          (error instanceof DocumentError ? error.message : 'Check the formatted content.'),
      );
    }
  });
  return { lessons: prepared, files: [...files.values()].filter((file) => used.has(file.id)) };
}

/** Replace only file destinations, keeping ordinary lesson wording intact. */
export function materialize(lessons: Lessons, locations: Map<string, string>) {
  return lessons.map(({ markdown, content, ...step }) => {
    const local = (url: string) => locations.get(url) ?? url;
    markdown = markdown.replace(/(\]\()(media\/[a-f0-9]{64})(?=[)\s])/g, (_, start, url) => start + local(url));
    const parsed = mdToDoc(markdown);
    if (content) {
      function replace(node: TNode) {
        if (node.attrs?.src) node.attrs.src = local(node.attrs.src);
        node.content?.forEach(replace);
      }
      replace(content);
      visitLinks(content, local);
      // Keep the editor's own defaults when the supplied formatting is
      // completely recoverable from the text (e.g. image title=null).
      if (nodeToMd(content).trim() !== markdown.trim()) content = parsed;
    }
    return { ...step, markdown, content: content ?? parsed };
  });
}
