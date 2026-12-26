import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { one, q } from '../db.js';
import { hasGrant } from '../spaces/permissions.js';
import { presentedSession } from '../auth/session.js';
import { getRole, requireSpace, requireResourceSpace, requireUser, rid } from '../lib/http.js';
import { activeSpaceSql } from '../lib/cloud-access.js';
import { requireSurface } from '../surfaces.js';
import { human } from '../mcp/personal.js';
import { unreadAgentUpdates } from '../operations/assignment-mailbox.js';
import { recordActivity } from './activity.js';
import { notifyUser } from './push.js';
import { agentAlertRoutes } from './agent-alerts.js';
import { inboxPage, notificationFeed } from './notifications.js';

/**
 * Team layer v1: notifications feed, page comments, and per-member progress
 * roll-ups for assigned learning paths.
 */

/** GET /notifications — stored notifications + synthesized due-soon entries. */
export async function notificationRoutes(app: FastifyInstance) {
  agentAlertRoutes(app);
  app.get('/spaces/:spaceId/inbox', async (req, reply) => {
    const spaceId = rid((req.params as any).spaceId);
    if (!spaceId) return reply.code(400).send({ error: 'Invalid workspace' });
    if (!await requireSpace(req, reply, spaceId)) return;
    const userId = req.user!.id;
    if (presentedSession(req)?.userId !== userId) return reply.code(403).send({ error: 'Sign in to open your inbox.' });
    const query = z.object({ before: z.string().uuid().optional(), unread: z.literal('1').optional() }).safeParse(req.query);
    if (!query.success) return reply.code(400).send({ error: 'Invalid inbox page' });
    reply.header('Cache-Control', 'no-store');
    return inboxPage(userId, spaceId, { before: query.data.before, unread: !!query.data.unread });
  });

  app.put('/spaces/:spaceId/inbox/:noticeId', async (req, reply) => {
    const spaceId = rid((req.params as any).spaceId);
    const noticeId = rid((req.params as any).noticeId);
    const body = z.object({ read: z.boolean() }).strict().safeParse(req.body);
    if (!spaceId || !noticeId || !body.success) return reply.code(400).send({ error: 'Invalid notification update' });
    if (!await requireSpace(req, reply, spaceId)) return;
    const userId = req.user!.id;
    if (presentedSession(req)?.userId !== userId) return reply.code(403).send({ error: 'Sign in to update your inbox.' });
    const row = await one<{ read: boolean }>(
      'UPDATE notifications SET read=$4 WHERE user_id=$1 AND space_id=$2 AND id=$3 RETURNING read',
      [userId, spaceId, noticeId, body.data.read]);
    if (!row) return reply.code(404).send({ error: 'Notification unavailable' });
    return row;
  });

  app.get('/notifications', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;

    reply.header('Cache-Control', 'private, no-store');
    const query = z.object({ agentSpaceId: z.string().uuid() }).safeParse(req.query);
    const feed = notificationFeed(user.id, 'all');
    if (!query.success || !human(req)) return feed;
    const { agentSpaceId } = query.data;
    const [notices, role] = await Promise.all([feed, getRole(user.id, agentSpaceId, 'mcpUse')]);
    if (role !== 'owner' && role !== 'editor') return notices;
    const agents = await unreadAgentUpdates(agentSpaceId, user.id);
    return agents?.unread ? { ...notices, agents } : notices;
  });

  app.post('/notifications/read', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    await q(`UPDATE notifications SET read = true WHERE user_id = $1 AND read = false
      AND ${activeSpaceSql('space_id')}`, [user.id]);
    return { ok: true };
  });
}

/** Page comments — discussion threads under any page. */
export async function commentRoutes(app: FastifyInstance) {
  app.get('/pages/:id/comments', async (req, reply) => {
    const id = rid((req.params as any).id);
    const user = await requireUser(req, reply);
    if (!user) return;
    const page = await one<{ space_id: string }>(`SELECT space_id FROM pages WHERE id = $1`, [id]);
    if (!page) return reply.code(404).send({ error: 'Not found' });
    if (!(await getRole(user.id, page.space_id))) return reply.code(404).send({ error: 'Not found' });
    const rows = await q(
      `SELECT c.id, c.body, c.created_at, u.name AS author_name, u.id AS author_id
       FROM comments c JOIN users u ON u.id = c.user_id
       WHERE c.page_id = $1 ORDER BY c.created_at`,
      [id]
    );
    return { comments: rows };
  });

  app.post('/pages/:id/comments', async (req, reply) => {
    const id = rid((req.params as any).id);
    const user = await requireUser(req, reply);
    if (!user) return;
    const body = z.object({ body: z.string().min(1).max(4000) }).parse(req.body);
    const page = await one<{ space_id: string; title: string }>(`SELECT space_id, title FROM pages WHERE id = $1 AND deleted_at IS NULL`, [id]);
    if (!page) return reply.code(404).send({ error: 'Not found' });
    if (!await requireSpace(req, reply, page.space_id, 'editor', 'comment')) return;
    const comment = await one<any>(
      `INSERT INTO comments (page_id, user_id, body) VALUES ($1, $2, $3)
       RETURNING id, body, created_at`,
      [id, user.id, body.body]
    );
    // @mentions: match @Name (or @FirstName) against space members — takes precedence
    const members = await q<{ user_id: string; name: string }>(
      `SELECT m.user_id, u.name FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.space_id = $1`,
      [page.space_id]
    );
    const escapeRe = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const mentioned = new Set<string>();
    for (const m of members) {
      if (m.user_id === user.id) continue;
      const first = m.name.split(/\s+/)[0];
      const re = new RegExp('@\\[?' + escapeRe(m.name) + '\\]?(?![\\w])', 'i');
      const reFirst = new RegExp('@\\[?' + escapeRe(first) + '\\]?(?![\\w])', 'i');
      if (re.test(body.body) || reFirst.test(body.body)) mentioned.add(m.user_id);
    }

    // notify page owner + other commenters (excluding self); mentioned members get 'mention'
    const recipients = await q<{ user_id: string }>(
      `SELECT DISTINCT user_id FROM comments WHERE page_id = $1 AND user_id <> $2
       UNION SELECT created_by FROM pages WHERE id = $1 AND created_by <> $2`,
      [id, user.id]
    );
    for (const r of recipients) {
      if (!members.some(m => m.user_id === r.user_id)) continue;
      const type = mentioned.has(r.user_id) ? 'mention' : 'comment';
      await q(`INSERT INTO notifications (user_id, space_id, type, payload) VALUES ($1, $2, $3, $4)`, [
        r.user_id,
        page.space_id,
        type,
        JSON.stringify({ pageId: id, pageTitle: page.title, fromName: user.name, commentId: comment!.id }),
      ]);
      void notifyUser(r.user_id, {
        title: type === 'mention' ? `${user.name} mentioned you` : `${user.name} commented`,
        body: `${page.title}`,
        url: `/app/space/${page.space_id}/page/${id}`,
      });
    }
    for (const uid of mentioned) {
      if (recipients.some((r) => r.user_id === uid)) continue;
      await q(`INSERT INTO notifications (user_id, space_id, type, payload) VALUES ($1, $2, 'mention', $3)`, [
        uid,
        page.space_id,
        JSON.stringify({ pageId: id, pageTitle: page.title, fromName: user.name, commentId: comment!.id }),
      ]);
      void notifyUser(uid, {
        title: `${user.name} mentioned you`,
        body: `${page.title}`,
        url: `/app/space/${page.space_id}/page/${id}`,
      });
    }
    void recordActivity(page.space_id, user.id, 'comment', { pageId: id, pageTitle: page.title });
    return { comment: { ...comment, author_name: user.name, author_id: user.id } };
  });

  app.delete('/comments/:id', async (req, reply) => {
    const id = rid((req.params as any).id);
    const access = await requireResourceSpace(req, reply, 'comments', id);
    if (!access) return;
    const userId = req.user!.id;
    const moderate = presentedSession(req)?.userId === userId &&
      (access.role === 'owner' || await hasGrant(access.spaceId, userId, 'moderate'));
    const removed = await one(`DELETE FROM comments c USING pages p WHERE c.id = $1 AND (c.user_id = $2 OR $4)
      AND c.page_id = p.id AND p.space_id = $3 AND ${activeSpaceSql('p.space_id')} RETURNING c.user_id`,
      [id, userId, access.spaceId, moderate]);
    if (removed && removed.user_id !== userId) void recordActivity(access.spaceId, userId, 'comment_moderated', { id });
    return { ok: true };
  });
}

/** Assignment progress by member and lesson (editor/owner view). */
export async function pathProgressRoutes(app: FastifyInstance) {
  app.get('/paths/:id/progress/all', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'learning_paths', id, 'editor', 'progress');
    if (!ctx) return;
    if (!(await requireSurface(reply, ctx.spaceId, 'paths'))) return;
    // One snapshot for both totals. Keep the path even if nobody is assigned.
    const rows = await q<{ total: number; user_id: string | null; name: string; positions: number[] }>(
      `SELECT jsonb_array_length(lp.items) AS total, m.user_id, u.name,
         ARRAY(SELECT pp.item_index FROM path_progress pp
               WHERE pp.path_id = lp.id AND pp.user_id = m.user_id AND pp.done) AS positions
       FROM learning_paths lp
       LEFT JOIN memberships m ON m.space_id = lp.space_id AND lp.assignees ? m.user_id::text
       LEFT JOIN users u ON u.id = m.user_id
       WHERE lp.id = $1 AND lp.space_id = $2
       ORDER BY u.name, m.user_id`,
      [id, ctx.spaceId]
    );
    const total = rows[0]?.total ?? 0;
    const lessonCompletions = Array<number>(total).fill(0);
    const members = [];
    for (const { user_id, name, positions } of rows) {
      if (!user_id) continue;
      let done = 0;
      for (const index of positions) {
        if (index < 0 || index >= total) continue;
        lessonCompletions[index]++;
        done++;
      }
      members.push({ userId: user_id, name, done, total });
    }
    return { total, members, lessonCompletions };
  });
}
