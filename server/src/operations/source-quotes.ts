import { z } from 'zod';
import { pool } from '../db.js';
import { questionSources, questionTools } from '../mcp/question-sources.js';
import { allowed } from './core.js';
import { passagePosition, readWindows, type Passage } from './passages.js';
import { permitsPickup } from './pickup.js';

type Anchor = Omit<z.infer<typeof passagePosition>, 'start'> & { selection: string };
type Page = { kind: 'page'; title: string; markdown: string; edition: string | null; anchor: Anchor };
type Fragment = { source: string; heading: string | null; page: string | null; text: string; anchor: Anchor };
export type Evidence = Page | { kind: 'notebook'; passages: Fragment[] };
type Segment = { text: string; anchor: Anchor };

// Only a short per-request number crosses the provider boundary. Do not
// serialize database identifiers, revision fingerprints or source positions.
export function prepareEvidence(evidence: Evidence[]) {
  const segments: Segment[] = [];
  const sources = evidence.map(item => {
    if (item.kind === 'page') {
      const ref = segments.push({ text: item.markdown, anchor: item.anchor });
      return { kind: item.kind, ref, title: item.title, markdown: item.markdown };
    }
    return { kind: item.kind, passages: item.passages.map(part => {
      const ref = segments.push({ text: part.text, anchor: part.anchor });
      return { ref, source: part.source, heading: part.heading, page: part.page, text: part.text };
    }) };
  });
  return { sources, segments };
}

const proposed = z.object({
  ref: z.number().int().min(1).max(20), quote: z.string().trim().min(8).max(260).regex(/[\p{L}\p{N}]/u),
}).strict();
const quote = passagePosition.extend({
  selection: z.string().uuid(), length: z.number().int().min(1).max(260),
});
export const sourceQuotes = z.object({
  tool: z.literal('source_quotes'), hits: z.array(quote).max(4), unmatched: z.boolean(),
}).strict();
type Quotes = z.infer<typeof sourceQuotes>;

// Require one exact occurrence within the cited passage. Ambiguous and
// invented quotes cannot acquire a source link. Never save a second copy.
export function matchQuotes(segments: Segment[], requested: unknown[] = []): Quotes {
  const hits: Quotes['hits'] = [];
  const seen = new Set<string>();
  let unmatched = false;
  for (const entry of requested.slice(0, 4)) {
    const value = proposed.safeParse(entry).data;
    const segment = value && segments[value.ref - 1];
    if (!value || !segment) { unmatched = true; continue; }
    const offset = segment.text.indexOf(value.quote);
    if (offset === -1 || offset !== segment.text.lastIndexOf(value.quote)) { unmatched = true; continue; }
    const key = value.ref + ':' + offset;
    if (seen.has(key)) continue;
    seen.add(key);
    hits.push({ ...segment.anchor, start: Array.from(segment.text.slice(0, offset)).length + 1,
      length: Array.from(value.quote).length });
  }
  return sourceQuotes.parse({ tool: 'source_quotes', hits, unmatched });
}

type Assignment = Parameters<typeof allowed>[0] & {
  state?: string; backgroundRun?: boolean; searchIn?: string; refs?: unknown; grants?: string[] | null; results?: unknown;
};
export function readableQuotes(row: Assignment) {
  if (row.state !== 'completed' || !row.backgroundRun || row.searchIn) return;
  const result = sourceQuotes.safeParse(row.results).data;
  if (!result || !row.grants?.some(scope => permitsPickup(row, scope))) return;
  const selected = questionSources.safeParse(row.refs).data;
  if (!selected || !questionTools(selected).every(name => allowed(row, name, true))) return;
  if (result.hits.some(h => !selected.some(s => s.kind === h.kind && s.id.toLowerCase() === h.selection))) return;
  return result;
}

export async function resolveQuotes(space: string, assignments: { id: string; results: Quotes }[]) {
  const refs = assignments.flatMap(item => item.results.hits);
  const rows = await readWindows(space, refs, 0, pool);
  const byRef = new Map(rows.map(({ key, start, ...match }) => [key, match]));
  return new Map(assignments.map(({ id, results }) => {
    const hits = results.hits.map((ref): Passage => {
      const source = byRef.get(ref.kind + ref.id + ref.revision + ':' + ref.start);
      if (!source || source.id !== ref.selection) return { kind: ref.kind, unavailable: true };
      return { ...source, excerpt: Array.from(source.excerpt).slice(0, ref.length).join('') };
    });
    return [id, { tool: results.tool, hits, unmatched: results.unmatched }];
  }));
}
