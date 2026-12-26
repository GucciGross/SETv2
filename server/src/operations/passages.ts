import { z } from 'zod';
import type { PoolClient } from 'pg';
import { pool, q } from '../db.js';
import { terms } from '../intelligence/evidence.js';
import { allowed } from './core.js';
import type { Ref as SourceRef } from '../mcp/question-sources.js';

export const searchIn = z.enum(['workspace', 'pages', 'notebooks']);
export type SearchIn = z.infer<typeof searchIn>;
export const keywords = z.string().trim().min(2).max(120)
  .refine(s => /[\p{L}\p{N}]/u.test(s) && !/[\u0000-\u001f\uD800-\uDFFF]/u.test(s));

export function selectionScope(refs: SourceRef[]): SearchIn {
  if (refs.every(r => r.kind === 'page')) return 'pages';
  if (refs.every(r => r.kind === 'notebook')) return 'notebooks';
  return 'workspace';
}

export function searchTools(scope: SearchIn) {
  return ['search_workspace', ...(scope === 'notebooks' ? [] : ['read_page']),
    ...(scope === 'pages' ? [] : ['search_knowledge'])];
}

export function searchScope(grant: Parameters<typeof allowed>[0]): SearchIn | undefined {
  return searchIn.options.find(scope => searchTools(scope).every(tool => allowed(grant, tool, true)));
}

export const passagePosition = z.object({
  kind: z.enum(['page', 'notebook']), id: z.string().uuid(),
  revision: z.string().min(1).max(80), start: z.number().int().positive().max(2147483647),
}).strict();
export const passageResult = z.object({
  tool: z.literal('find_passages'), scope: searchIn, hits: z.array(passagePosition).max(5),
}).strict();
type Stored = z.infer<typeof passageResult>;

export function readablePassages(grant: Parameters<typeof allowed>[0] & {
  backgroundRun?: boolean; searchIn?: string; results?: unknown;
}) {
  if (!grant.backgroundRun || !grant.searchIn) return;
  const result = passageResult.safeParse(grant.results).data;
  if (!result || result.scope !== grant.searchIn || !searchTools(result.scope).every(t => allowed(grant, t, true))) return;
  if (result.hits.some(h => h.kind === 'page' ? result.scope === 'notebooks' : result.scope === 'pages')) return;
  return result;
}
type Ref = z.infer<typeof passagePosition>;

const pageFilter = `g.space_id=$1 AND NOT g.is_template AND NOT g.working_copy AND NOT g.superseded
  AND (g.release_id IS NULL OR g.edition_url IS NOT NULL)`;
const pageVersion = "coalesce(g.release_id::text,'') || '/' || g.revision";
const bookFilter = `n.space_id=$1 AND n.description IS DISTINCT FROM 'Deep research run' AND s.status='ready'`;
export const bookVersion = `md5(jsonb_build_array(n.id,n.title,s.id,s.name,c.heading,c.page_label,c.content)::text)`;
const bookJoin = `JOIN sources s ON s.id=c.source_id AND s.notebook_id=c.notebook_id
  JOIN notebooks n ON n.id=c.notebook_id`;

// This path uses only local text. A search never calls an embedding service,
// chat provider, desktop client or URL from a document. One hit per source.
export async function findPassages(spaceId: string, scope: SearchIn, query: string, refs: SourceRef[] = []) {
  // A selection constrains both branches before ranking. Only an unscoped
  // search uses NULL. An empty array admits no rows of that kind.
  const selected = (kind: SourceRef['kind']) => refs.length ? refs.filter(r => r.kind === kind).map(r => r.id) : null;
  const hits = await q<Ref>(
    `WITH candidates AS (
       SELECT 'page' AS kind, g.id, g.id AS source, ${pageVersion} AS revision,
         g.markdown AS body, g.title AS title, to_tsvector('english',left(g.title||' '||g.markdown,100000)) AS words
       FROM guidance_pages g WHERE $4 AND ${pageFilter} AND ($6::uuid[] IS NULL OR g.id=ANY($6))
       UNION ALL
       SELECT 'notebook', c.id, s.id, ${bookVersion}, c.content, coalesce(c.heading,''), c.tsv
       FROM chunks c ${bookJoin} WHERE $5 AND ${bookFilter} AND ($7::uuid[] IS NULL OR n.id=ANY($7))
     ), matches AS (
       SELECT DISTINCT ON (kind,source) kind, id, revision, body,
         (CASE WHEN strpos(lower(body),lower($2))>0 THEN 2 ELSE 0 END
          + CASE WHEN strpos(lower(title),lower($2))>0 THEN 1 ELSE 0 END
          + coalesce(ts_rank_cd(words,search),0)) AS score
       FROM candidates CROSS JOIN plainto_tsquery('english',$2) search
       WHERE words @@ search OR strpos(lower(body),lower($2))>0 OR strpos(lower(title),lower($2))>0
       ORDER BY kind,source,score DESC,id
     ), best AS (
       SELECT * FROM matches ORDER BY score DESC,kind,id LIMIT 5
     )
     SELECT kind,id,revision,greatest(1,coalesce(nullif(strpos(lower(body),lower($2)),0),
       (SELECT min(nullif(strpos(lower(body),term),0)) FROM unnest($3::text[]) term),1)-85) AS start
     FROM best ORDER BY score DESC,kind,id`,
    [spaceId, keywords.parse(query), terms(query), scope !== 'notebooks', scope !== 'pages', selected('page'), selected('notebook')]);
  return {
    note: hits.length ? (hits.length === 1 ? 'Found one passage.' : `Found ${hits.length} passages.`) : 'No matching passages.',
    results: passageResult.parse({ tool: 'find_passages', scope, hits }),
  };
}

// One bounded batch for the three priorities. A course can only preview its
// actual next page. A checkbox can suggest a different page or ready chunk,
// never the checklist itself or a procedure in place of its assigned edition.
export async function taskReferences(spaceId: string, tasks: {
  page?: string | null; skip?: string; query?: string;
}[]) {
  const input = tasks.flatMap(({ page, skip, query }, pos) => page || query
    ? [{ pos, page, skip, query, terms: query && terms(query) }] : []);
  if (!input.length) return tasks.map(() => null);
  const hits = await q<Ref & { pos: number }>(
    `WITH requests AS (
       SELECT *, plainto_tsquery('english',query) AS search FROM jsonb_to_recordset($2::jsonb)
         r(pos integer, page uuid, skip uuid, query text, terms text[])
     ), candidates AS (
       SELECT r.pos, 'page' AS kind,g.id,${pageVersion} AS revision,1 AS start,1 AS score
       FROM requests r JOIN guidance_pages g ON g.id=r.page
       WHERE ${pageFilter} AND g.release_id IS NULL AND btrim(g.markdown)<>''
       UNION ALL
       SELECT r.pos,d.kind,d.id,d.revision,
         greatest(1,coalesce(nullif(strpos(lower(d.body),lower(r.query)),0),
           (SELECT min(nullif(strpos(lower(d.body),term),0)) FROM unnest(r.terms) term),1)-85),
         (CASE WHEN strpos(lower(d.body),lower(r.query))>0 THEN 2 ELSE 0 END
          + CASE WHEN strpos(lower(d.title),lower(r.query))>0 THEN 1 ELSE 0 END
          + coalesce(ts_rank_cd(d.words,r.search),0))
       FROM (
         SELECT 'page' AS kind,g.id,${pageVersion} AS revision,g.markdown AS body,g.title,
           to_tsvector('english',left(g.title||' '||g.markdown,100000)) AS words
         FROM guidance_pages g WHERE ${pageFilter} AND g.release_id IS NULL AND btrim(g.markdown)<>''
           AND strpos(g.markdown,'[ ]')=0
         UNION ALL
         SELECT 'notebook',c.id,${bookVersion},c.content,coalesce(c.heading,''),c.tsv
         FROM chunks c ${bookJoin} WHERE ${bookFilter} AND btrim(c.content)<>''
       ) d JOIN requests r ON r.query IS NOT NULL AND (d.kind<>'page' OR d.id<>r.skip)
         AND (d.words @@ r.search OR strpos(lower(d.body),lower(r.query))>0 OR strpos(lower(d.title),lower(r.query))>0)
     ) SELECT DISTINCT ON (pos) pos,kind,id,revision,start FROM candidates ORDER BY pos,score DESC,kind,id`,
    [spaceId, JSON.stringify(input)]);
  const positions = new Map(hits.map(({ pos, ...hit }) => [pos, passagePosition.parse(hit)]));
  return tasks.map((_, i) => positions.get(i) ?? null);
}

// The stored character offset leaves up to 85 characters before the match.
// Prefer a nearby sentence or section break. Never interpret source markup.
export function passageExcerpt(window: string, start: number, locator?: string) {
  const chars = Array.from(window);
  let excerpt = chars.slice(0, 340).join('');
  if (start > 1) {
    const lead = chars.slice(0, 85).join('');
    const boundary = [...lead.matchAll(/\n+|[.!?]\s+/gu)].at(-1);
    if (boundary) excerpt = excerpt.slice(boundary.index! + boundary[0].length);
    else excerpt = '…' + excerpt.replace(/^\S*\s+/u, match => match.length <= lead.length ? '' : match);
  }
  if (chars.length > 340) {
    const cut = excerpt.replace(/\s+\S{0,40}$/u, '');
    excerpt = (cut || excerpt).trimEnd() + '…';
  }
  excerpt = excerpt.trim();
  const first = /^#{1,6}[ \t]+([^\n]{1,160})\n+/u.exec(excerpt);
  if (first) {
    const heading = first[1].trim();
    if (!locator) locator = heading;
    if (locator === heading || locator.startsWith(heading + ' · ')) excerpt = excerpt.slice(first[0].length).trimStart();
  }
  return { excerpt, locator };
}

type Resolved = {
  kind: Ref['kind']; id: string; title: string; sourceId?: string; source?: string; chunkId?: string;
  locator?: string; edition?: string | null; excerpt: string;
};
export type Passage = Resolved | { kind: Ref['kind']; unavailable: true };
export type Passages = { tool: 'find_passages'; hits: Passage[] };

// An untargeted practice round samples the selected pages and the first
// indexed text of up to three ready sources per notebook. Use the same
// approved projection and exclusions as Find passages.
export async function practiceSelection(spaceId: string, refs: SourceRef[]) {
  return q<Resolved>(
    `WITH selected AS (
       SELECT * FROM jsonb_to_recordset($2::jsonb) r(kind text,id uuid,pos int)
     )
     SELECT r.pos, r.kind,g.id,g.title,g.edition_url AS edition,
       NULL::uuid AS "sourceId",NULL::text AS source,NULL::text AS locator,
       left(g.markdown,6000) AS excerpt,NULL::uuid AS "chunkId"
     FROM selected r JOIN guidance_pages g ON g.id=r.id
     WHERE r.kind='page' AND ${pageFilter}
     UNION ALL
     SELECT r.pos, r.kind,chunk.id,chunk.title,NULL,chunk.source_id,chunk.name,chunk.locator,chunk.excerpt,chunk.chunk_id
     FROM selected r CROSS JOIN LATERAL (
       SELECT n.id,n.title,s.id AS source_id,s.name,concat_ws(' · ',nullif(c.heading,''),nullif(c.page_label,'')) AS locator,
              left(c.content,2000) AS excerpt,c.id AS chunk_id
       FROM notebooks n JOIN sources s ON s.notebook_id=n.id
       CROSS JOIN LATERAL (
         SELECT id,heading,page_label,content FROM chunks
         WHERE notebook_id=n.id AND source_id=s.id ORDER BY idx LIMIT 1
       ) c
       WHERE r.kind='notebook' AND n.id=r.id AND ${bookFilter}
       ORDER BY s.created_at DESC, s.id LIMIT 3
     ) chunk ORDER BY pos, "sourceId"`,
    [spaceId, JSON.stringify(refs.map((ref, pos) => ({ ...ref, pos })))]);
}

// Store positions and revisions, never copies of source text in work history.
// Resolve all visible assignments together, with the same eligibility checks
// as the initial search. Never substitute a new passage for an old one.
export async function readWindows(spaceId: string, refs: Ref[], margin: number, db: Pick<PoolClient, 'query'>) {
  return !refs.length ? [] : (await db.query<Resolved & { key: string; start: number }>(
    `WITH refs AS (
       SELECT DISTINCT * FROM jsonb_to_recordset($2::jsonb) r(kind text,id uuid,revision text,start int)
     )
     SELECT r.kind||r.id||r.revision||':'||r.start AS key, r.start,r.kind,g.id,g.title,g.edition_url AS edition,
       NULL::uuid AS "sourceId",NULL::text AS source,NULL::text AS locator,
       substr(g.markdown,greatest(1,r.start-$3),341+$3+least(r.start-1,$3)) AS excerpt
     FROM refs r JOIN guidance_pages g ON r.kind='page' AND g.id=r.id
     WHERE ${pageFilter} AND ${pageVersion}=r.revision
     UNION ALL
     SELECT r.kind||r.id||r.revision||':'||r.start,r.start,r.kind,n.id,n.title,NULL,s.id,s.name,
       concat_ws(' · ',nullif(c.heading,''),nullif(c.page_label,'')),substr(c.content,greatest(1,r.start-$3),341+$3+least(r.start-1,$3))
     FROM refs r JOIN chunks c ON r.kind='notebook' AND c.id=r.id ${bookJoin}
     WHERE ${bookFilter} AND ${bookVersion}=r.revision`, [spaceId, JSON.stringify(refs), margin])).rows;
}

const contextMargin = 1200;
export function splitContext(window: string, start: number, quoteLength?: number) {
  const margin = contextMargin;
  // PostgreSQL positions count code points, including supplementary characters.
  const offset = Math.min(start - 1, margin);
  const chars = Array.from(window);
  // The search offset can fall inside a word. Keep the excerpt intact
  // while letting the highlight cover complete words on either side.
  let from = offset;
  let to = Math.min(chars.length, offset + (quoteLength ?? 340));
  const word = (pos: number) => /[\p{L}\p{M}\p{N}]/u.test(chars[pos] ?? '');
  if (!quoteLength) {
    while (from > offset - 40 && word(from - 1) && word(from)) from--;
    while (to < offset + 380 && word(to - 1) && word(to)) to++;
  }
  const before = chars.slice(0, from).join('');
  const focus = chars.slice(from, to).join('');
  const after = chars.slice(to, offset + 340 + margin).join('');
  return {
    before: start > offset + 1 ? '…' + before.replace(/^\S{1,40}\s/u, '') : before,
    focus,
    after: chars.length > offset + 340 + margin ? after.replace(/\s\S{1,40}$/u, '') + '…' : after,
  };
}

// The reference must come from an authorized, completed result. There is no
// client-selected document ID, offset or arbitrary window length.
export async function readContext(spaceId: string, ref: Ref & { length?: number; selection?: string }) {
  const [row] = await readWindows(spaceId, [ref], contextMargin, pool);
  if (!row || ref.selection && ref.selection !== row.id) return;
  const { key, start, excerpt, ...source } = row;
  return { ...source, ...splitContext(excerpt, start, ref.length) };
}

export async function resolvePassages(spaceId: string, assignments: { id: string; results: Stored }[],
  db: Pick<PoolClient, 'query'> = pool) {
  const refs = assignments.flatMap(item => item.results.hits);
  const rows = await readWindows(spaceId, refs, 0, db);
  const byRef = new Map(rows.map(({ key, start, locator, excerpt, ...match }) =>
    [key, { ...match, ...passageExcerpt(excerpt, start, locator) }]));
  return new Map(assignments.map(item => {
    const hits = item.results.hits.map((ref): Passage => {
      const row = byRef.get(ref.kind + ref.id + ref.revision + ':' + ref.start);
      if (!row) return { kind: ref.kind, unavailable: true };
      // Only expose an indexed passage reference after it resolves at the
      // requested revision. A missing hit must never fall back to the file.
      return ref.kind === 'notebook' ? { ...row, chunkId: ref.id } : row;
    });
    return [item.id, { tool: 'find_passages' as const, hits }];
  }));
}

export function passageText(result: Passages) {
  return result.hits.map(item => {
    if ('unavailable' in item) return 'Source changed or unavailable.';
    const name = [item.title, item.source, item.locator].filter(Boolean).join(' · ');
    return name + '\n' + item.excerpt.trim();
  }).join('\n\n');
}
