import { q } from '../db.js';

type SearchOptions = { source: 'web' } | { source: 'agent'; pageLimit?: number };
type PageMatch = { id: string; title: string; icon: string | null; updated_at?: Date };

/** Callers supply the authorized workspace. Web results include recency, while
 * Copilot and MCP share a smaller result set and omit timestamps. */
export async function searchWorkspace(spaceId: string, term: string, options: SearchOptions) {
  const web = options.source === 'web';
  const pageLimit = web ? 20 : options.pageLimit ?? 10;
  const otherLimit = web ? 10 : 5;
  const like = `%${term}%`;
  const [pages, notebooks, databases] = await Promise.all([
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
  ]);
  return { pages, notebooks, databases };
}
