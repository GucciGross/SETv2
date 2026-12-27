import { q } from '../db.js';

type SearchOptions = { source: 'web' } | { source: 'agent'; pageLimit?: number };
type PageMatch = { id: string; title: string; icon: string | null; updated_at?: Date };
type SourceMatch = { id: string; title: string; notebookId: string; notebookTitle: string; chunkId: string | null };

// Open the original for a name match, or the best indexed passage for a
// body match. Keep the source and its index in the same authorized notebook.
function searchSources(spaceId: string, term: string, limit: number) {
  return q<SourceMatch>(
    `SELECT s.id, s.name AS title, n.id AS "notebookId", n.title AS "notebookTitle",
       CASE WHEN s.name ILIKE $2 THEN NULL ELSE hit.id END AS "chunkId"
     FROM sources s JOIN notebooks n ON n.id = s.notebook_id
     LEFT JOIN (
       SELECT DISTINCT ON (c.source_id) c.source_id, c.notebook_id, c.id, ts_rank(c.tsv, query) AS score
       FROM chunks c JOIN notebooks book ON book.id = c.notebook_id,
            plainto_tsquery('english', $4) AS query
       WHERE book.space_id = $1 AND c.tsv @@ query
       ORDER BY c.source_id, score DESC, c.idx
     ) hit ON hit.source_id = s.id AND hit.notebook_id = n.id AND s.status = 'ready'
     WHERE n.space_id = $1 AND (s.name ILIKE $2 OR hit.id IS NOT NULL)
     ORDER BY (lower(s.name) = lower($4)) DESC, (s.name ILIKE $2) DESC,
              hit.score DESC NULLS LAST, s.created_at DESC, s.id LIMIT $3`,
    [spaceId, '%' + term.replace(/[\\%_]/g, '\\$&') + '%', limit, term]
  );
}

/** Callers supply the authorized workspace. Web results include recency, while
 * Copilot and MCP share a smaller result set and omit timestamps. */
export async function searchWorkspace(spaceId: string, term: string, options: SearchOptions) {
  const web = options.source === 'web';
  const pageLimit = web ? 20 : options.pageLimit ?? 10;
  const otherLimit = web ? 10 : 5;
  const like = `%${term}%`;
  const [pages, notebooks, databases, sources] = await Promise.all([
    q<PageMatch>(
      `SELECT id, title, icon${web ? ', updated_at' : ''} FROM ${web ? 'pages' : 'guidance_pages'}
       WHERE space_id = $1 AND ${web ? 'deleted_at IS NULL' : 'NOT superseded'}
         AND (title ILIKE $2 OR markdown ILIKE $2) LIMIT $3`,
      [spaceId, like, pageLimit]
    ),
    q<{ id: string; title: string }>(
      'SELECT id, title FROM notebooks WHERE space_id = $1 AND title ILIKE $2 LIMIT $3',
      [spaceId, like, otherLimit]
    ),
    q<{ id: string; name: string }>(
      'SELECT id, name FROM databases WHERE space_id = $1 AND name ILIKE $2 LIMIT $3',
      [spaceId, like, otherLimit]
    ),
    // Agent access to indexed passages uses the separate search_knowledge grant.
    web ? searchSources(spaceId, term, otherLimit) : null,
  ]);
  return { pages, notebooks, databases, ...(sources && { sources }) };
}
