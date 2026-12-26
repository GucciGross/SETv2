import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { config } from '../config.js';
import { one } from '../db.js';
import { getRole, requireSpace } from '../lib/http.js';
import type { LessonPage } from '../learning/lessonContent.js';
import { hasRichLesson } from '../learning/trainingSchema.js';
import { human } from '../mcp/personal.js';
import { listChecklists } from '../operations/reply-checklists.js';
import { pageSteps } from '../operations/reply-steps.js';

const params = z.object({ spaceId: z.string().uuid(), pageId: z.string().uuid() });
const range = z.object({ offset: z.coerce.number().int().min(0).max(1000000).default(0) }).strict();
const stamp = { version: z.string().uuid(), revision: z.number().int().min(0).max(2147483646) };
const edit = z.union([
  z.object({ ...stamp, listed: z.boolean(), restart: z.literal(true).optional() }).strict(),
  z.object({ ...stamp, index: z.number().int().min(0).max(19), checked: z.boolean() }).strict(),
]);
type Page = LessonPage & {
  version: string; source: string; previous: string | null; revision: number | null;
  listed: boolean | null; checked: number[] | null; total: number | null;
};

// Shared checkboxes and procedures have their own rules. Never project a
// superseded page, a template or the working copy of a published procedure.
async function readList(space: string, user: string, page: string) {
  const row = await one<Page>(
    `SELECT p.id,p.title,p.history_id AS version,g.revision AS source,
        CASE WHEN length(p.markdown)<=3000 THEN p.markdown ELSE '' END AS markdown,
        CASE WHEN length(p.markdown)<=3000 THEN p.content END AS content,
        c.version AS previous,c.revision,c.listed,c.checked,c.total
       FROM pages p JOIN guidance_pages g ON g.id=p.id AND g.space_id=p.space_id
       LEFT JOIN page_checklists c ON c.page_id=p.id AND c.space_id=p.space_id AND c.user_id=$2
      WHERE p.space_id=$1 AND p.id=$3 AND NOT p.is_template AND g.release_id IS NULL AND NOT g.superseded`,
    [space, user, page]);
  if (!row) return;
  const list = pageSteps(row.markdown);
  const supported = list && !hasRichLesson(row);
  const changed = row.previous && (row.version !== row.previous || !supported || row.total !== list?.steps.length);
  return {
    title: row.title, source: row.source, version: row.version, revision: row.revision ?? 0,
    checked: changed ? [] : row.checked ?? [], listed: !changed && !!row.listed,
    ...(changed && { previous: { total: row.total, done: row.checked?.length, listed: row.listed } }),
    ...(supported && list),
  };
}

async function privatePage(req: FastifyRequest, reply: FastifyReply) {
  reply.header('Cache-Control', 'private, no-store');
  const target = params.safeParse(req.params);
  if (!target.success) return reply.code(400).send({ error: 'Invalid page or workspace.' });
  const { spaceId, pageId } = target.data;
  if (!await requireSpace(req, reply, spaceId)) return;
  if (!human(req)) return reply.code(403).send({ error: 'Use a personal session.' });
  const user = req.user!.id;
  const input = req.method === 'GET' ? undefined : edit.safeParse(req.body);
  if (input && !input.success) return reply.code(400).send({ error: 'Check the step and page version.' });
  const action = input?.data;
  const conflict = () => reply.code(409).send({ error: 'The page or checklist changed. Review the latest steps.' });
  // A retry may confirm a mark that was already saved. It must never toggle
  // the mark or reset a newer list. Recheck the source inside the write.
  for (let attempt = 0; attempt < 2; attempt++) {
    const current = await readList(spaceId, user, pageId);
    if (!current) return reply.code(404).send({ error: 'Page unavailable.' });
    if (!action) return current;
    const { revision, version, previous, steps, checked, listed } = current;
    if (action.version !== version) return conflict();
    const hide = 'listed' in action && !action.listed;
    if (!hide && !steps) return conflict();
    if ('index' in action && (!listed || !steps || action.index >= steps.length)) return conflict();
    const visible = previous?.listed ?? listed;
    if ('listed' in action ? (hide ? !visible : listed) : checked.includes(action.index) === action.checked) return current;
    if (attempt || action.revision !== revision) return conflict();
    if (!hide && previous && (!('restart' in action) || !action.restart)) return conflict();
    const next = 'listed' in action ? checked : action.checked
      ? [...checked, action.index].sort((a,b) => a - b) : checked.filter(i => i !== action.index);
    // A removal preserves the previous version, even if the new page no
    // longer contains a list. Only an explicit restart replaces those marks.
    const saved = await one(
      `INSERT INTO page_checklists AS c (space_id,user_id,page_id,version,total,checked,listed)
       SELECT p.space_id,$2,p.id,p.history_id,$5,$6,$7
         FROM pages p JOIN guidance_pages g ON g.id=p.id AND g.space_id=p.space_id
        WHERE p.space_id=$1 AND p.id=$3 AND p.history_id=$4 AND NOT p.is_template
          AND g.release_id IS NULL AND NOT g.superseded
          AND ($8::int=0 OR EXISTS (SELECT FROM page_checklists present WHERE present.space_id=$1
            AND present.user_id=$2 AND present.page_id=$3 AND present.revision=$8))
       ON CONFLICT (space_id,user_id,page_id) DO UPDATE SET
         version=CASE WHEN $7 THEN excluded.version ELSE c.version END,
         total=CASE WHEN $7 THEN excluded.total ELSE c.total END,
         checked=CASE WHEN $7 THEN excluded.checked ELSE c.checked END,
         listed=$7, revision=c.revision+1, updated_at=now()
       WHERE c.revision=$8 RETURNING revision`,
      [spaceId, user, pageId, version, steps?.length ?? previous?.total, next, !hide, revision]);
    if (saved) {
      const result = await readList(spaceId, user, pageId);
      if (result && result.version === version) return result;
      return conflict();
    }
  }
  return conflict();
}

export function pageChecklistRoutes(app: FastifyInstance) {
  app.get('/spaces/:spaceId/mytasks/checklists', async (req, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const { spaceId } = req.params as { spaceId: string };
    const role = await requireSpace(req, reply, spaceId);
    if (!role) return;
    if (!human(req)) return reply.code(403).send({ error: 'Use a personal session.' });
    const page = range.safeParse(req.query);
    if (!page.success) return reply.code(400).send({ error: 'Invalid checklist offset.' });
    const user = req.user!.id;
    const agents = role !== 'viewer' && config.mcpEnabled && await getRole(user, spaceId, 'mcpUse');
    return listChecklists(spaceId, user, page.data.offset, agents ? 'both' : 'pages');
  });
  app.get('/spaces/:spaceId/mytasks/checklists/:pageId', privatePage);
  app.put('/spaces/:spaceId/mytasks/checklists/:pageId', privatePage);
}
