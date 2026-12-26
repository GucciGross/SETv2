import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { pool } from '../db.js';
import { allowEdit, collectionEditDenied } from '../spaces/resource-rules.js';
import { StudioError } from './domain.js';
import { key, missingWord, plain, sourceLines } from './lessonLines.js';
import { spaceRole } from './access.js';

const id = z.string().uuid();
export const cardSourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('page'), id }).strict(),
  z.object({ kind: z.literal('notebook'), id, sourceId: id, chunkId: id.optional() }).strict(),
]);
const text = (limit: number) => z.string().trim().min(1).max(limit).regex(/^[^\x00-\x08\x0b\x0c\x0e-\x1f]+$/);
export const sourceCardsSchema = z.object({
  requestId: id, source: cardSourceSchema, revision: z.string().regex(/^[a-f0-9]{64}$/),
  title: text(160).regex(/^[^\r\n]+$/),
  cards: z.array(z.object({ question: text(500), answer: text(1000) }).strict()).min(1).max(12),
}).strict();
export type SourceCards = z.infer<typeof sourceCardsSchema>;
export const reviewedSource = sourceCardsSchema.pick({ source: true, revision: true });
export type ReviewedSource = z.infer<typeof reviewedSource>;

// A direct build needs only a reference and a retry ID. Keep this distinct
// from a Studio save, which always carries the editor's reviewed cards.
export const automaticCards = sourceCardsSchema.pick({ source: true, requestId: true, revision: true, title: true })
  .partial({ revision: true, title: true });
export type AutomaticCards = z.infer<typeof automaticCards>;

export function isSourceCardTool(name: string) {
  return name === 'h5p_preview_source_cards' || name === 'h5p_create_from_source';
}

export function sourceCardReads(name: string, args: unknown): string[] {
  if (name !== 'h5p_publish_activity' && !isSourceCardTool(name)) return [];
  const input = name === 'h5p_publish_activity'
    ? z.object({ expectedSource: reviewedSource }).safeParse(args).data?.expectedSource : args;
  const ref = z.object({ source: cardSourceSchema }).safeParse(input);
  if (!ref.success) return [];
  const { source } = ref.data;
  if (source.kind === 'page') return ['read_page'];
  return source.chunkId ? ['get_source', 'list_source_chunks'] : ['get_source'];
}

// Use the same approved page projection as path generation. The revision covers
// the complete saved text, including edits outside the bounded review excerpt.
export async function readCardSource(space: string, user: string, source: SourceCards['source'], client?: PoolClient) {
  if (!client) await spaceRole(space, user, 'editor');
  const db = client ?? pool;
  if (source.kind === 'page' && !await allowEdit(space, user, 'pages', source.id, false, client))
    throw new StudioError(403, collectionEditDenied);
  const member = " JOIN memberships m ON m.space_id=$1 AND m.user_id=$3 AND (m.role IN ('editor','owner') OR (m.access_rules->>'h5p')::boolean) ";
  const result = source.kind === 'page'
    ? await db.query(`SELECT g.title, g.markdown AS body, g.release_id, g.updated_at::text AS stamp
        FROM pages p JOIN guidance_pages g ON g.space_id=p.space_id AND p.id=g.id` + member +
        'WHERE p.space_id=$1 AND p.id=$2 AND NOT g.is_template AND NOT g.superseded' +
        (client ? ' FOR SHARE OF p,m' : ''), [space, source.id, user])
    : source.chunkId
    ? await db.query(`SELECT n.title AS notebook, s.name AS title, c.content AS body, s.status,
        jsonb_build_array(s.created_at::text,c.idx,c.heading,c.page_label)::text AS stamp,
        concat_ws(' · ',nullif(c.heading,''),c.page_label) AS locator
        FROM notebooks n JOIN sources s ON s.notebook_id=n.id
        JOIN chunks c ON c.notebook_id=n.id AND c.source_id=s.id` + member +
        "WHERE n.space_id=$1 AND n.id=$2 AND s.id=$4 AND c.id=$5 AND n.description IS DISTINCT FROM 'Deep research run'" +
        (client ? ' FOR SHARE OF n,s,c,m' : ''), [space, source.id, user, source.sourceId, source.chunkId])
    : await db.query(`SELECT n.title AS notebook, s.name AS title, s.text_content AS body, s.status, s.created_at::text AS stamp
        FROM notebooks n JOIN sources s ON s.notebook_id=n.id` + member +
        'WHERE n.space_id=$1 AND n.id=$2 AND s.id=$4' + (client ? ' FOR SHARE OF n,s,m' : ''),
        [space, source.id, user, source.sourceId]);
  const row = result.rows[0];
  if (!row) throw new StudioError(404, 'This source is unavailable. Choose a current source in this workspace.');
  if (source.kind === 'notebook' && row.status !== 'ready')
    throw new StudioError(422, 'Choose a ready source or retry after text extraction finishes.');
  const body: string = row.body;
  const excerpt = body.slice(0, 20000).trim();
  if (!/[\p{L}\p{N}]/u.test(excerpt.replace(/!\[[^\]]*\]\([^)]*\)/g, '')) || /[\x00-\x08\x0e-\x1f\ufffd]/.test(excerpt))
    throw new StudioError(422, 'No readable text found. Add a short paragraph or choose a text source and retry.');
  const revision = createHash('sha256').update(JSON.stringify([source, row.title, row.stamp, row.release_id, body])).digest('hex');
  const origin = { ...source, title: String(row.title).slice(0, 160), revision, releaseId: row.release_id ?? null,
    ...(row.locator && { locator: String(row.locator).slice(0, 160) }) };
  return { origin, excerpt, truncated: body.length > 20000, ...(source.kind === 'notebook' && { notebook: String(row.notebook) }) };
}

const sentences = new Intl.Segmenter('en', { granularity: 'sentence' });
type Card = SourceCards['cards'][number];

export function previewCards(data: Awaited<ReturnType<typeof readCardSource>>) {
  const { origin, excerpt, truncated } = data;
  const cards = sourceCardsSchema.shape.cards.safeParse(suggestCards(origin.title, excerpt, truncated));
  if (!cards.success) throw new StudioError(422, 'No complete cards found. Add sentences or Q: and A: lines, or write the cards in Studio.');
  return { origin, title: (origin.title.replace(/\s+/g, ' ').trim() + ' · Recall cards').slice(0, 160),
    cards: cards.data, truncated };
}

// Exclude a trailing fragment from a bounded read, including partial Q&A
// lines. The source revision still covers the complete saved document.
function completeText(excerpt: string, truncated: boolean) {
  if (!truncated) return excerpt;
  const end = [...excerpt.matchAll(/\n|[.!?。！？](?=\s|$)/gu)].at(-1);
  return end ? excerpt.slice(0, end.index! + 1) : '';
}

export function suggestCards(title: string, excerpt: string, truncated = false): Card[] {
  const lines = sourceLines(completeText(excerpt, truncated));
  const pairs = [...lines.join('\n').matchAll(/^Q:[ \t]*([^\r\n]+)\r?\n(?:[ \t]*\r?\n)*A:[ \t]*([^\r\n]+)/gim)]
    .map(([, q, a]) => ({ question: q.trim(), answer: a.trim() }))
    .filter(({ question, answer }) => question && answer && question.length <= 500 && answer.length <= 1000);
  if (pairs.length) return pairs.slice(0, 12);

  // A complete sentence is both the cue and the answer. Never supply a
  // different fact, infer a step order or choose between conflicting answers.
  const candidates = new Map<string, Card | null>();
  let first = '';
  let section = '';
  for (const line of lines) {
    if (/^\s*#{1,6}\s/.test(line)) {
      const heading = plain(line);
      section = heading.length <= 120 && key(heading) !== key(title) ? heading : '';
      continue;
    }
    if (/^\s*(?:[QA]:|!\[|@\[|---|===)/i.test(line)) continue;
    const text = plain(line);
    if (!text || key(text) === key(title) || /https?:\/\/|www\.|[<>@{}|]/i.test(text)) continue;
    for (const { segment } of sentences.segment(text)) {
      const answer = segment.trim();
      if (!/[\p{L}\p{N}]/u.test(answer) || answer.length > 1000) continue;
      first ||= answer;
      if (/[?？]$/.test(answer)) continue;
      const gap = missingWord(answer);
      if (!gap || /^(?:without|unless|cannot|except|avoid|stop|none|don’t|don't)$/i.test(gap.word)) continue;
      const cue = gap.before + '_____' + gap.after;
      const question = section && !section.toLowerCase().includes(gap.word.toLowerCase()) ? section + '\n' + cue : cue;
      const id = key(question);
      const prior = candidates.get(id);
      if (prior === undefined) candidates.set(id, { question, answer });
      else if (prior && key(prior.answer) !== key(answer)) candidates.set(id, null);
    }
  }
  const cards = [...candidates.values()].filter(card => card !== null).slice(0, 12);
  if (cards.length) return cards;
  return [{ question: 'What do you remember about “' + (title || 'this source') + '”?', answer: first }];
}
