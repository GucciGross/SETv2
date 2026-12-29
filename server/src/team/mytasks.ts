import type { FastifyInstance } from 'fastify';
import { createHash } from 'node:crypto';
import { assignedIssues } from '../issues/service.js';
import { z } from 'zod';
import { one, q } from '../db.js';
import { requireSpace } from '../lib/http.js';
import { editPage } from '../pages/history.js';
import { inlineEdit, type InlinePage } from '../pages/inline-edit.js';
import { listMyTasks, parsePageTasks } from './tasks.js';
import { pendingTraining } from '../operations/training.js';
import { getSurfaces } from '../surfaces.js';
import { myPlan, planRoutes } from './my-plan.js';
import { human } from '../mcp/personal.js';
import { pageChecklistRoutes } from './page-checklists.js';
import { hash } from '../operations/core.js';

// Same content fingerprint as the list query. Used for edit conflicts only.
const revisionOf = (markdown: string) => createHash('md5').update(markdown).digest('hex');

// Keep private destinations out of the shared checklist and all agent task
// results. Only the author can resume an existing draft or current suggestion.
async function memoReviews(spaceId: string, author: string, tasks: Awaited<ReturnType<typeof listMyTasks>>['tasks']) {
  const pages = [...new Set(tasks.filter(t => t.text.startsWith('Review ')).map(t => t.pageId))];
  if (!pages.length) return tasks;
  const rows = await q<{ page: string; index: number; label: string; draft: string | null; suggestion: string | null; path: string | null }>(
    `SELECT m.page_id AS page,(r->>'taskIndex')::int AS index,m.actions->'reviews'->>(r->>'id') AS label,
            d.request_id AS draft,x.id AS suggestion,x.path_id AS path
       FROM voice_memos m JOIN pages p ON p.id=m.page_id
       CROSS JOIN LATERAL jsonb_array_elements(m.actions->'items') AS r
       LEFT JOIN training_drafts d ON d.request_id=(r->>'id')::uuid AND d.created_by=$2 AND d.space_id=$1
         AND d.content IS NOT NULL AND r->>'kind' IN ('course','sop')
       LEFT JOIN sop_suggestions x ON x.id=(r->>'id')::uuid AND x.author=$2 AND x.space_id=$1
         AND x.dismissed_at IS NULL AND r->>'kind'='update_sop'
         AND EXISTS (SELECT 1 FROM guidance_pages g WHERE g.space_id=x.space_id AND g.id=x.page_id AND g.release_id=x.release_id)
      WHERE p.space_id=$1 AND p.created_by=$2 AND p.deleted_at IS NULL AND p.id=ANY($3::uuid[])
        AND (d.request_id IS NOT NULL OR x.id IS NOT NULL)`, [spaceId, author, pages]);
  const active = new Map(rows.map(row => [row.page + ':' + row.index, row]));
  return tasks.map(task => {
    const row = active.get(task.pageId + ':' + task.index);
    if (!row || row.label !== hash(task.text)) return task;
    const review = row.draft ? { draftId: row.draft } : { pathId: row.path, suggestionId: row.suggestion };
    return { ...task, review };
  });
}

/**
 * My Tasks: one view across everything assigned to or actionable by the user —
 * assigned learning paths plus every open checkbox task found in space pages.
 */
export async function myTasksRoutes(app: FastifyInstance) {
  pageChecklistRoutes(app);
  planRoutes(app);
  app.get('/spaces/:spaceId/mytasks', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    const role = await requireSpace(req, reply, spaceId);
    if (!role) return;
    reply.header('Cache-Control', 'private, no-store');
    const [tasks, training, surfaces, plan, issues] = await Promise.all([
      listMyTasks(spaceId, req.user!.id, { includeRevision: true }),
      pendingTraining(spaceId, req.user!.id),
      getSurfaces(spaceId),
      human(req) ? myPlan(req.user!.id, spaceId) : null,
      human(req) ? assignedIssues(spaceId, req.user!.id) : [],
    ]);
    const items = role !== 'viewer' && human(req) && surfaces.paths
      ? await memoReviews(spaceId, req.user!.id, tasks.tasks) : tasks.tasks;
    return { ...tasks, tasks: items, ...(issues.length && { issues }), ...(training.length ? { training } : {}), pathsEnabled: !!surfaces.paths,
      ...(plan?.sections.length && { pinnedPlan: true }) };
  });

  // toggle the nth checkbox of a page from the My Tasks view
  app.post('/spaces/:spaceId/mytasks/toggle', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    if (!(await requireSpace(req, reply, spaceId, 'editor', 'tasks'))) return;
    const body = z.object({
      pageId: z.string().uuid(), index: z.number().int().min(0), checked: z.boolean(),
      revision: z.string().length(32).optional(), // older clients omit this
    }).parse(req.body);
    const page = await one<InlinePage>(
      `SELECT markdown, content, history_id FROM pages WHERE id = $1 AND space_id = $2 AND deleted_at IS NULL AND NOT is_template`,
      [body.pageId, spaceId]
    );
    if (!page) return reply.code(404).send({ error: 'Page not found' });
    const conflict = () => reply.code(409).send({ error: 'Page changed. Refresh your tasks before trying again.' });
    const { markdown } = page;
    const tasks = parsePageTasks(markdown);
    const task = tasks.find(task => task.index === body.index);
    if (!task) return conflict();
    const withMark = (mark: string) => markdown.slice(0, task.markerOffset) + mark + markdown.slice(task.markerOffset + 1);
    const revision = revisionOf(markdown);
    if (body.revision && body.revision !== revision) {
      // A lost response may be retried. Only accept if the requested mark
      // is the sole difference between the two documents.
      const priorMarks = body.checked ? [' '] : ['x', 'X'];
      if (task.checked !== body.checked || !priorMarks.some(m => revisionOf(withMark(m)) === body.revision)) return conflict();
    }
    if (task.checked === body.checked) return { ok: true, revision };
    const updated = withMark(body.checked ? 'x' : ' ');
    const content = inlineEdit(page, updated, { task: tasks.indexOf(task), checked: body.checked });
    if (!content) return reply.code(422).send({ error: 'Open the page to change this task without losing formatting.' });
    await editPage(spaceId, req.user!.id, body.pageId, { baseId: page.history_id, markdown: updated, content });
    return { ok: true, revision: revisionOf(updated) };
  });
}

/** Template kits: export a space's templates as JSON, import to clone them into another space. */
export async function kitRoutes(app: FastifyInstance) {
  app.get('/spaces/:spaceId/templates/export', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    if (!(await requireSpace(req, reply, spaceId, 'viewer', 'export'))) return;
    const templates = await q(`SELECT title, markdown FROM pages WHERE space_id = $1 AND is_template = true AND deleted_at IS NULL`, [spaceId]);
    reply.header('content-type', 'application/json');
    reply.header('content-disposition', 'attachment; filename="set-template-kit.json"');
    return {
      kind: 'set-template-kit',
      version: 1,
      exportedAt: new Date().toISOString(),
      templates,
    };
  });

  app.post('/spaces/:spaceId/templates/import', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    if (!(await requireSpace(req, reply, spaceId, 'editor', 'templates'))) return;
    const body = z
      .object({
        kind: z.literal('set-template-kit'),
        templates: z.array(z.object({ title: z.string().min(1), markdown: z.string().max(200000) })).min(1).max(100),
      })
      .parse(req.body);
    const { mdToDoc } = await import('../lib/markdown.js');
    let created = 0;
    for (const t of body.templates) {
      const exists = await one(`SELECT id FROM pages WHERE space_id = $1 AND is_template = true AND title = $2`, [spaceId, t.title]);
      if (exists) continue;
      await q(
        `INSERT INTO pages (space_id, title, icon, markdown, content, is_template, created_by) VALUES ($1, $2, NULL, $3, $4, true, $5)`,
        [spaceId, t.title, t.markdown, JSON.stringify(mdToDoc(t.markdown)), req.user!.id]
      );
      created++;
    }
    return { created };
  });
}
