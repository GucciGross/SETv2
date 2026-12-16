import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { DocumentError, previewDocument } from '../learning/documents.js';

export const sourceLimit = 60_000;
const text = (max: number) => z.string().max(max).refine(s => !/[\u0000\uD800-\uDFFF]/u.test(s));
export const uuid = z.string().uuid().transform(id => id.toLowerCase());
export const version = z.number().int().min(1).max(2147483646);
const unique = (ids: string[]) => new Set(ids).size === ids.length;
export const pageIds = z.object({ ids: z.array(uuid).min(1).max(12).refine(unique) }).strict();
export const sourceSchema = z.object({
  kind: z.enum(['page', 'google', 'sheet', 'slides', 'gmail', 'calendar', 'upload', 'paste']),
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,256}$/),
  title: text(160), text: text(sourceLimit), warnings: z.array(text(1000)).max(40),
  revision: z.string().regex(/^[a-f0-9]{64}$/).optional(),
}).strict().refine(s => s.kind !== 'page' || (uuid.safeParse(s.id).success && !!s.revision));
export type Source = z.infer<typeof sourceSchema>;
export const sources = z.array(sourceSchema).max(12)
  .refine(items => unique(items.map(s => s.kind + ':' + s.id)))
  .refine(items => items.reduce((n, item) => n + item.text.length, 0) <= sourceLimit);
export const saveSchema = z.object({
  version: z.number().int().min(0).max(2147483646),
  title: text(160), text: text(100_000), sources,
}).strict();
export type Content = Omit<z.infer<typeof saveSchema>, 'version'>;
export const suggestSchema = z.object({
  mode: z.enum(['combine', 'summarize', 'rewrite']),
  instruction: text(1000), text: text(sourceLimit), sources,
  provider: z.string().regex(/^[0-9a-f]{64}$/),
}).strict().refine(input => input.mode === 'rewrite'
  ? !input.sources.length && !!input.text.trim()
  : !input.text && !!input.sources.length && input.sources.every(s => !!s.text.trim()));

export class DraftError extends Error {
  constructor(message: string, readonly statusCode = 400) { super(message); }
}

export type SourcePage = { id: string; title: string; markdown: string | null };
export function fromPages(ids: string[], pages: SourcePage[]): Source[] {
  const byId = new Map(pages.map(p => [p.id, p]));
  let size = 0;
  return ids.map(id => {
    const page = byId.get(id);
    if (!page) throw new DraftError('A selected page is no longer available here. Check your sources.', 404);
    const text = page.markdown ?? '';
    size += text.length;
    if (size > sourceLimit) throw new DraftError('Select up to 60,000 characters of source text. No pages were cut short.', 413);
    const revision = createHash('sha256').update(JSON.stringify([page.id, page.title, text])).digest('hex');
    return { kind: 'page', id, revision, text, title: page.title.slice(0, 160).replace(/[\uD800-\uDBFF]$/, '') || 'Untitled page',
      warnings: /!\[|@\[video\]\(|^\s*\/\/\s*checkpoint:/im.test(text)
        ? ['This page contains media or interactive blocks. Review their text and remove embeds before publishing.'] : [] };
  });
}

export function verifySnapshots(selected: Source[], current: Source[]) {
  const pages = selected.filter(s => s.kind === 'page');
  if (pages.length !== current.length || pages.some((s, i) => {
    const p = current[i];
    return p.id !== s.id || p.title !== s.title || p.revision !== s.revision || p.text !== s.text;
  })) throw new DraftError('A source page changed. Your draft is intact. Remove and add the page again to compare the latest wording.', 409);
}

// Keep Markdown and TXT intact. For binary formats use the existing isolated,
// size-limited document reader without creating a training path or attachment.
export async function fromUpload(input: { filename: string; data: Buffer }): Promise<Source> {
  const name = input.filename.split(/[\\/]/).pop()!.trim();
  if (!/\.(docx|pptx|pdf|txt|md|markdown)$/i.test(name)) throw new DraftError('Choose a DOCX, PPTX, PDF, Markdown or TXT file.');
  let title = name.replace(/\.[^.]+$/, '').trim() || 'Imported text';
  let text: string, warnings: string[] = [];
  if (/\.(txt|md|markdown)$/i.test(name)) {
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(input.data); }
    catch { throw new DocumentError('Use a UTF-8 text document.'); }
  } else {
    const preview = await previewDocument(input);
    title = preview.title;
    warnings = preview.warnings;
    text = preview.lessons.map(lesson => (lesson.title === title ? '' : '## ' + lesson.title + '\n\n') + lesson.markdown).join('\n\n');
  }
  if (text.length > sourceLimit) throw new DraftError('This document exceeds 60,000 characters. Select a shorter excerpt.', 413);
  if (!text.trim() || /[\x00-\x08\x0b\x0e-\x1f]/.test(text)) throw new DraftError('Choose a document with readable text.');
  return sourceSchema.parse({ kind: 'upload', id: randomUUID(), title, text, warnings });
}
