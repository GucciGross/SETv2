import type { FastifyInstance } from 'fastify';
import { createHash } from 'node:crypto';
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

// Same content fingerprint as the list query. Used for edit conflicts only.
const revisionOf = (markdown: string) => createHash('md5').update(markdown).digest('hex');

/**
 * My Tasks: one view across everything assigned to or actionable by the user —
 * assigned learning paths plus every open checkbox task found in space pages.
 */
export async function myTasksRoutes(app: FastifyInstance) {
  pageChecklistRoutes(app);
  planRoutes(app);
  app.get('/spaces/:spaceId/mytasks', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    if (!(await requireSpace(req, reply, spaceId))) return;
    reply.header('Cache-Control', 'private, no-store');
    const [tasks, training, surfaces, plan] = await Promise.all([
      listMyTasks(spaceId, req.user!.id, { includeRevision: true }),
      pendingTraining(spaceId, req.user!.id),
      getSurfaces(spaceId),
      human(req) ? myPlan(req.user!.id, spaceId) : null,
    ]);
    return { ...tasks, ...(training.length ? { training } : {}), pathsEnabled: !!surfaces.paths,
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
