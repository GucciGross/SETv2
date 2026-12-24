import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { pool } from '../db.js';
import { requireSpace } from '../lib/http.js';
import { presentedSession } from '../auth/session.js';
import { delegatedUser } from '../lib/delegation.js';

const query = z.object({
  days: z.enum(['90', '180', '365']).default('90'),
  offset: z.coerce.number().int().nonnegative().max(10_000_000).default(0),
});

// Match the [[title|alias]] targets recognized by lib/markdown. Use the
// current set of page titles, since unresolved links have no row in links.
// Never return page bodies, provider errors or the names and URLs of uploads.
const report = String.raw`
WITH visible AS (
  SELECT id, title, updated_at, is_daily,
         btrim(regexp_replace(lower(title), '[[:space:]]+', ' ', 'g')) AS normalized
    FROM pages WHERE space_id=$1 AND deleted_at IS NULL AND NOT is_template
), titles AS (
  SELECT normalized, count(*)::int AS matches FROM visible GROUP BY normalized
), unresolved AS (
  SELECT v.id, count(DISTINCT target[1])::int AS matches, left(min(btrim(target[1])), 120) AS example
    FROM visible v JOIN pages p ON p.id=v.id AND p.space_id=$1
    CROSS JOIN LATERAL regexp_matches(p.markdown, '\[\[([^\]|]+)(?:\|[^\]]+)?\]\]', 'g') target
    LEFT JOIN titles t ON t.normalized=btrim(regexp_replace(lower(target[1]), '[[:space:]]+', ' ', 'g'))
    WHERE NOT v.is_daily AND p.markdown LIKE '%[[%' AND t.normalized IS NULL
    GROUP BY v.id
), findings AS (
  SELECT 'links' AS kind, v.id, v.title, v.updated_at, u.matches, u.example
    FROM visible v JOIN unresolved u ON u.id=v.id
  UNION ALL
  SELECT 'titles', v.id, v.title, v.updated_at, t.matches, NULL
    FROM visible v JOIN titles t ON t.normalized=v.normalized WHERE NOT v.is_daily AND t.matches>1
  UNION ALL
  SELECT 'age', id, title, updated_at, 1, NULL
    FROM visible WHERE NOT is_daily AND updated_at < now()-make_interval(days => $2::integer)
  UNION ALL
  SELECT 'sources', n.id, n.title, max(s.created_at), count(*)::int, NULL
    FROM notebooks n JOIN sources s ON s.notebook_id=n.id
    WHERE n.space_id=$1 AND s.status='error' GROUP BY n.id,n.title
), ranked AS (
  SELECT *, row_number() OVER (PARTITION BY kind ORDER BY
    CASE WHEN kind='titles' THEN btrim(regexp_replace(lower(title),'[[:space:]]+',' ','g')) END, updated_at, id) AS pos
    FROM findings
)
SELECT kind, count(*)::int AS total, COALESCE(jsonb_agg(jsonb_build_object(
  'id',id, 'title',left(title, 240), 'updatedAt',updated_at, 'matches',matches, 'example',example
) ORDER BY pos) FILTER (WHERE pos>$3::int AND pos<=$3::int+25), '[]'::jsonb) AS items
FROM ranked GROUP BY kind`;

export function knowledgeHealthRoutes(app: FastifyInstance) {
  app.get('/spaces/:spaceId/knowledge-health', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const id = z.string().uuid().safeParse((req.params as any).spaceId);
    const params = query.safeParse(req.query);
    if (!id.success || !params.success) return reply.code(400).send({ error: 'Invalid knowledge review' });
    if (!presentedSession(req) || delegatedUser(req) || !req.headers.authorization?.startsWith('Bearer ')) {
      return reply.code(401).send({ error: 'Sign in to review this workspace.' });
    }
    if (!(await requireSpace(req, reply, id.data, 'editor', 'pages'))) return;
    const { offset, days } = params.data;
    const client = await pool.connect();
    try {
      await client.query('BEGIN READ ONLY');
      await client.query("SET LOCAL statement_timeout='5s'");
      const { rows } = await client.query(report, [id.data, Number(days), offset]);
      await client.query('COMMIT');
      return { groups: rows, offset, limit: 25, days: Number(days), checkedAt: new Date().toISOString() };
    } catch {
      await client.query('ROLLBACK');
      return reply.code(503).send({ error: 'Could not check workspace knowledge. Please try again.' });
    } finally { client.release(); }
  });
}
