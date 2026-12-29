import { assertEdit } from '../spaces/resource-rules.js';
import { human } from '../mcp/personal.js';
import { recordExcerpt, type Origin } from '../notes/excerpts.js';
import { hasRichLesson } from '../learning/trainingSchema.js';
import type { FastifyInstance } from 'fastify';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { createPageLink, linkRequest, pageLinks } from './sharing.js';
import { ContentError } from '../learning/editions.js';
import { mergeRoutes } from './merges.js';
import { editPage, pageHistory, pageChange, prepareWrite, writeTransaction, conflict } from './history.js';
import { pageActor } from '../mcp/actor.js';
import { one, pool, q } from '../db.js';
import { presentedSession } from '../auth/session.js';
import { connections, lessonPositions, pageTrail } from './connections.js';
import { activeSpaceSql } from '../lib/cloud-access.js';
import { requireResourceSpace, requireSpace, rid } from '../lib/http.js';
import { docToMd, extractWikiTargets, mdToDoc, nodeToMd, type TNode } from '../lib/markdown.js';
import { applySuggestion, findSuggestions } from './suggest.js';
import { inlineEdit, type InlinePage } from './inline-edit.js';
import { bus } from '../lib/events.js';
import { recordActivity } from '../team/activity.js';
import { searchWorkspace } from '../spaces/search.js';
import { searchTags } from '../spaces/tags.js';
import { searchMyLearning } from '../team/tasks.js';

function normalizeTitle(t: string) {
  return t.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** Add forward and back links for a batch of new pages without rewriting unrelated links. */
export async function linkNewPages(db: PoolClient, spaceId: string, newIds: string[]) {
  if (!newIds.length) return;
  const fresh = new Set(newIds);
  const { rows } = await db.query<{ id: string; title: string; wiki: string | null }>(
    `SELECT id,title,CASE WHEN markdown LIKE '%[[%' THEN markdown END AS wiki FROM pages
      WHERE space_id=$1 AND deleted_at IS NULL AND NOT is_template ORDER BY created_at,id`, [spaceId]);
  const targets = new Map<string, string>();
  for (const page of rows) {
    const key = normalizeTitle(page.title);
    if (!targets.has(key)) targets.set(key, page.id);
  }
  const links: { source: string; target: string; label: string }[] = [];
  for (const { id, wiki } of rows) {
    if (!wiki) continue;
    for (const label of new Set(extractWikiTargets(wiki))) {
      const target = targets.get(normalizeTitle(label));
      if (target && target !== id && (fresh.has(id) || fresh.has(target))) links.push({ source: id, target, label });
    }
  }
  if (links.length) await db.query(
    `INSERT INTO links(space_id,source_id,target_id,text)
     SELECT $1,source,target,label FROM jsonb_to_recordset($2::jsonb) AS l(source uuid,target uuid,label text)
     ON CONFLICT (source_id,target_id,text) DO NOTHING`, [spaceId, JSON.stringify(links)]);
}

/** Re-resolve [[wiki links]] in a page's markdown against space pages. */
export async function syncLinks(pageId: string, spaceId: string, markdown: string, query = q) {
  await query(`DELETE FROM links WHERE source_id = $1`, [pageId]);
  const targets = [...new Set(extractWikiTargets(markdown))];
  if (!targets.length) return;
  const pages = await query<{ id: string; title: string }>(
    `SELECT id, title FROM pages WHERE space_id = $1 AND deleted_at IS NULL AND is_template = false`,
    [spaceId]
  );
  const byTitle = new Map(pages.map((p) => [normalizeTitle(p.title), p.id]));
  for (const target of targets) {
    const targetId = byTitle.get(normalizeTitle(target));
    if (!targetId || targetId === pageId) continue;
    await query(
      `INSERT INTO links (space_id, source_id, target_id, text) VALUES ($1, $2, $3, $4)
       ON CONFLICT (source_id, target_id, text) DO NOTHING`,
      [spaceId, pageId, targetId, target]
    );
  }
}


// Same content fingerprint as My Tasks. Templates still use the original save flow.
const pageFields = `*, CASE WHEN NOT is_template THEN md5(markdown) END AS revision`;

export async function savePageContent(
  pageId: string,
  spaceId: string,
  patch: { content?: any; markdown?: string; expectedMarkdown?: string; markdownOnly?: boolean },
  editedBy?: string
) {
  if(editedBy) await assertEdit(spaceId,editedBy,'pages',pageId);
  let markdown = patch.markdown;
  let content = patch.content;
  if (content !== undefined && markdown === undefined) markdown = docToMd(content as TNode);
  if (markdown !== undefined && content === undefined) content = mdToDoc(markdown);
  const actor = pageActor(spaceId, editedBy);
  // Lock the exact base revision. A rejected write cannot create a history entry.
  const saved = await one(
    `WITH prior AS (
       SELECT id, title, markdown FROM pages
       WHERE id = $1 AND space_id = $4
         AND ($5::text IS NULL OR (deleted_at IS NULL AND NOT is_template AND markdown = $5))
         AND ($10::jsonb IS NULL OR content = 'null'::jsonb OR content = $10::jsonb)
       FOR UPDATE
     ), saved AS (
       UPDATE pages SET content = $2, markdown = $3, updated_at = now()
       FROM prior WHERE pages.id = prior.id RETURNING pages.id,pages.history_id
     ), history AS (
       INSERT INTO page_versions (id, page_id, space_id, title, markdown, edited_by, agent_id, agent_name, agent_tool, result_markdown)
       SELECT saved.history_id, prior.id, $4, prior.title, COALESCE(prior.markdown, ''), $6, $7, $8, $9, $3
       FROM prior JOIN saved USING (id) WHERE COALESCE(prior.markdown, '') <> $3
       RETURNING id, page_id, space_id, title, edited_by, agent_id, agent_name, agent_tool
     ), agent_event AS (
       INSERT INTO activities (space_id, user_id, type, payload)
       SELECT space_id, edited_by, 'agent_edit', jsonb_build_object(
         'agentId', agent_id, 'agentName', agent_name, 'tool', agent_tool,
         'pageId', page_id, 'title', title, 'versionId', id)
       FROM history WHERE agent_id IS NOT NULL
     ) SELECT id FROM saved`,
    [pageId, JSON.stringify(content ?? null), markdown ?? '', spaceId, patch.expectedMarkdown ?? null,
      editedBy ?? null, actor?.id ?? null, actor?.name ?? null, actor?.tool ?? null,
      patch.markdownOnly ? JSON.stringify(mdToDoc(patch.expectedMarkdown ?? '')) : null]
  );
  if (!saved) return false;
  await syncLinks(pageId, spaceId, markdown ?? '');
  bus.publish({ spaceId, type: 'page_updated', payload: { pageId } });
  return true;
}

/**
 * Wiki links are resolved at write time — but a [[target]] may point to a page that
 * doesn't exist yet (forward links). Re-resolve the whole space when
 * pages are created or renamed so forward links materialize.
 */
export async function relinkSpace(spaceId: string) {
  const pagesToRelink = await q<{ id: string; markdown: string }>(
    `SELECT id, markdown FROM pages WHERE space_id = $1 AND deleted_at IS NULL AND is_template = false`,
    [spaceId]
  );
  for (const p of pagesToRelink) await syncLinks(p.id, spaceId, p.markdown ?? '');
}

export async function createPage(body: {
  spaceId: string; title: string; markdown: string; parentId?: string | null; icon?: string; isDaily?: boolean; requestId?: string;
}, userId: string, origin?: Origin) {
  if (origin && !body.requestId) conflict('A request ID is required to share an excerpt.', 400);
  const { title, markdown } = body;
  const statement = `INSERT INTO pages (space_id, parent_id, title, icon, markdown, content, is_daily, daily_date, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING ${pageFields}`;
  const values = [
      body.spaceId,
      body.parentId ?? null,
      title,
      body.icon ?? null,
      markdown,
      JSON.stringify(mdToDoc(markdown)),
      body.isDaily ?? false,
      body.isDaily ? new Date().toISOString().slice(0, 10) : null,
      userId,
    ];
  let repeated = false;
  const page = body.requestId ? await writeTransaction(async db => {
    const input = origin ? { ...body, origin } : body;
    const prior = await prepareWrite(db, body.spaceId, userId, 'page', null, input);
    if (prior) {
      const { rows: [previous] } = await db.query(`SELECT ${pageFields} FROM pages WHERE id=$1 AND space_id=$2
        AND deleted_at IS NULL AND history_id=$3`, [prior.resource_id, body.spaceId, prior.id]);
      if (!previous) conflict();
      repeated = true;
      return previous;
    }
    const { rows: [created] } = await db.query(statement, values);
    if (origin) await recordExcerpt(db, { spaceId: body.spaceId, userId }, origin, created);
    await syncLinks(created.id, body.spaceId, markdown, async (sql,args) => (await db.query(sql,args)).rows);
    return created;
  }) : await one<any>(statement, values);
  if (repeated) return page;
  if (!body.requestId) await syncLinks(page!.id, body.spaceId, markdown);
  await relinkSpace(body.spaceId); // forward links: [[targets]] that now resolve
  void recordActivity(body.spaceId, userId, 'page_created', { pageId: page!.id, title: page!.title });
  bus.publish({ spaceId: body.spaceId, type: 'page_created', payload: { pageId: page!.id } });
  const { telemetry } = await import('../telemetry/index.js');
  telemetry.track(body.isDaily ? 'daily_note_created' : 'page_created');
  return page;
}

// Missing, conflicting, and already-applied writes are different outcomes.
// The final read covers a concurrent winner during version capture or relinking.
export async function saveMarkdown(id: string, spaceId: string, userId: string, markdown: string, revision: string, markdownOnly = false) {
  const activePage = `FROM pages WHERE id = $1 AND space_id = $2 AND deleted_at IS NULL AND NOT is_template`;
  const prior = await one(`SELECT markdown, md5(markdown) AS revision ${activePage}`, [id, spaceId]);
  if (!prior) return null;
  if (prior.markdown !== markdown) {
    if (prior.revision !== revision) return false;
    await savePageContent(id, spaceId, { markdown, expectedMarkdown: prior.markdown, markdownOnly }, userId);
  }
  const page = await one(`SELECT ${pageFields} ${activePage}`, [id, spaceId]);
  return page?.markdown === markdown ? page : false;
}

export async function pageRoutes(app: FastifyInstance) {
  await mergeRoutes(app);
  app.get('/spaces/:spaceId/pages', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    if (!(await requireSpace(req, reply, spaceId))) return;
    const rows = await q(
      `SELECT id, parent_id, title, icon, is_daily, daily_date, is_template, sort_order, created_at, updated_at
       FROM pages WHERE space_id = $1 AND deleted_at IS NULL ORDER BY sort_order, created_at`,
      [spaceId]
    );
    return { pages: rows };
  });

  app.post('/pages', async (req, reply) => {
    const body = z
      .object({
        spaceId: z.string(),
        parentId: z.string().nullable().optional(),
        title: z.string().optional(),
        icon: z.string().optional(),
        markdown: z.string().optional(),
        templateId: z.string().optional(),
        requestId: z.string().uuid().optional(),
        isDaily: z.boolean().optional(),
      })
      .parse(req.body);
    if (!(await requireSpace(req, reply, body.spaceId, 'editor', 'pages'))) return;
    if (body.parentId && !await one('SELECT 1 FROM pages WHERE id=$1 AND space_id=$2', [body.parentId, body.spaceId]))
      return reply.code(400).send({ error: 'Choose a parent page in this workspace.' });
    let title = body.title ?? 'Untitled';
    let markdown = body.markdown ?? '';
    if (body.templateId) {
      const tpl = await one<{ title: string; markdown: string }>(
        `SELECT title, markdown FROM pages WHERE id = $1 AND space_id = $2 AND is_template = true`,
        [body.templateId, body.spaceId]
      );
      if (tpl) {
        title = body.title ?? tpl.title.replace(/^Template:\s*/i, '');
        markdown = tpl.markdown;
      }
    }
    const page = await createPage({ ...body, title, markdown }, req.user!.id);
    return { page };
  });

  app.get('/pages/:id', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'pages', id);
    if (!ctx) return;
    // Only authenticated reads include personal lesson positions. The same
    // page can occur more than once, even within a single path.
    const checkTextStep = (req.query as { lesson?: string }).lesson === '1' && human(req);
    const page = await one(
      `SELECT p.*, CASE WHEN NOT p.is_template THEN md5(p.markdown) END AS revision,
       (SELECT pg.release_id FROM procedure_guidance pg WHERE pg.space_id=p.space_id AND pg.page_id=p.id) AS "activeReleaseId",
       g.working_copy AS "workingCopy", g.superseded,
       CASE WHEN g.working_copy OR g.superseded THEN g.edition_url END AS "editionUrl",
       ${lessonPositions(checkTextStep)} AS lessons
       FROM pages p JOIN guidance_pages g ON g.id = p.id AND g.space_id = p.space_id
       WHERE p.id = $1 AND p.space_id = $2 AND p.deleted_at IS NULL`,
      [id, ctx.spaceId, req.user!.id]
    );
    if (page) {
      if (!page.lessons?.length) delete page.lessons;
      else if (hasRichLesson(page)) page.richLesson = true;
      if (!page.workingCopy) delete page.workingCopy;
      if (!page.superseded) delete page.superseded;
      if (!page.editionUrl) delete page.editionUrl;
    }
    return { page };
  });

  app.patch('/pages/:id', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'pages', id, 'editor', 'pages');
    if (!ctx) return;
    const parsed = z
      .object({
        title: z.string().optional(),
        icon: z.string().nullable().optional(),
        content: z.any().optional(),
        markdown: z.string().optional(),
        revision: z.string().regex(/^[0-9a-f]{32}$/).optional(),
        expectedReleaseId: z.string().uuid().nullable().optional(),
        baseId: z.string().uuid().optional(),
        requestId: z.string().uuid().optional(),
        parentId: z.string().nullable().optional(),
        sortOrder: z.number().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid page update.' });
    const body = parsed.data;

    if (body.parentId && !await one('SELECT 1 FROM pages WHERE id=$1 AND space_id=$2', [body.parentId, ctx.spaceId]))
      return reply.code(400).send({ error: 'Choose a parent page in this workspace.' });
    const plainOnly = (req.query as { markdownOnly?: string }).markdownOnly === '1' || !!pageActor(ctx.spaceId, req.user!.id);
    if (body.expectedReleaseId !== undefined && (!body.baseId || !body.requestId || !body.revision || body.markdown === undefined))
      return reply.code(400).send({ error: 'Include the original page revision and retry key with this draft.' });
    if (body.baseId || body.requestId) {
      if (!body.baseId && !body.revision) return reply.code(400).send({ error: 'Include the revision to compare.' });
      return { page: await editPage(ctx.spaceId, req.user!.id, id, body, plainOnly) };
    }
    if (body.revision !== undefined) {
      if (body.markdown === undefined || Object.keys(body).length !== 2) {
        return reply.code(400).send({ error: 'Send the revision with Markdown alone.' });
      }
      const page = await saveMarkdown(id, ctx.spaceId, req.user!.id, body.markdown, body.revision,
        plainOnly);
      if (page === null) return reply.code(404).send({ error: 'Page not found' });
      if (!page) return reply.code(409).send({ error: 'Page changed. Review the latest version before saving.' });
      return { page };
    }

    // A single multi-field update has a single before/after pair.
    if (body.content === undefined && body.markdown !== undefined && Object.keys(body).length === 1) {
      await savePageContent(id, ctx.spaceId, { markdown: body.markdown }, req.user!.id);
      return { page: await one(`SELECT ${pageFields} FROM pages WHERE id = $1`, [id]) };
    }
    return { page: await editPage(ctx.spaceId, req.user!.id, id, body, plainOnly) };
  });

  app.delete('/pages/:id', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'pages', id, 'editor', 'trash');
    if (!ctx) return;
    await q(`UPDATE pages SET deleted_at = now() WHERE id = $1`, [id]);
    bus.publish({ spaceId: ctx.spaceId, type: 'page_deleted', payload: { pageId: id } });
    return { ok: true };
  });

  app.post('/pages/:id/restore', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'pages', id, 'editor', 'trash');
    if (!ctx) return;
    // Older clients explicitly expect a top-level restore. Never reparent
    // a live page on retry, even if its location has since changed.
    const { keepParent } = z.object({ keepParent: z.boolean().optional() }).parse(req.body ?? {});
    const restored = await one(`UPDATE pages SET deleted_at = NULL,
      parent_id = CASE WHEN $2::boolean THEN parent_id ELSE NULL END
      WHERE id = $1 AND deleted_at IS NOT NULL RETURNING id`, [id, !!keepParent]);
    if (restored) bus.publish({ spaceId: ctx.spaceId, type: 'page_created', payload: { pageId: id } });
    return { ok: true };
  });

  app.get('/spaces/:spaceId/trash', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    if (!(await requireSpace(req, reply, spaceId))) return;
    const rows = await q(
      `SELECT id, title, icon, deleted_at FROM pages WHERE space_id = $1 AND deleted_at IS NOT NULL ORDER BY deleted_at DESC`,
      [spaceId]
    );
    return { pages: rows };
  });

  // ---- version history ----

  app.get('/pages/:id/versions', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'pages', id);
    if (!ctx) return;
    const rows = await pageHistory(ctx.spaceId, id, z.coerce.number().int().min(0).max(10000000).parse((req.query as any).offset ?? 0));
    return { versions: rows };
  });

  app.get('/pages/:id/versions/:versionId', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'pages', id);
    if (!ctx) return;
    const version = await pageChange(ctx.spaceId, id, rid((req.params as any).versionId));
    if (!version) return reply.code(404).send({ error: 'Version not found' });
    return { version };
  });

  app.post('/pages/:id/versions/:versionId/restore', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'pages', id, 'editor', 'pages');
    if (!ctx) return;
    const check = z.object({ baseId: z.string().uuid(), requestId: z.string().uuid() }).safeParse(req.body);
    if (!check.success) return reply.code(409).send({ error: 'Reload and compare the latest page before restoring.' });
    const page = await editPage(ctx.spaceId, req.user!.id, id, { ...check.data, restore: rid((req.params as any).versionId) });
    return { page };
  });

  // ---- public read-only share links ----

  app.post('/pages/:id/share', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'pages', id, 'editor', 'share');
    if (!ctx) return;
    reply.header('Cache-Control', 'private, no-store');
    const input = linkRequest.safeParse(req.body ?? {});
    if (!input.success) return reply.code(400).send({ error: 'Invalid sharing request.' });
    try {
      return { share: await createPageLink(ctx.spaceId, req.user!.id, id, input.data.requestId) };
    } catch (e) {
      if (e instanceof ContentError) return reply.code(e.status).send({ error: e.message });
      throw e;
    }
  });

  app.get('/pages/:id/shares', async (req, reply) => {
    const id = rid((req.params as any).id);
    reply.header('Cache-Control', 'private, no-store');
    const ctx = await requireResourceSpace(req, reply, 'pages', id, 'editor', 'share');
    if (!ctx) return;
    return { shares: await pageLinks(ctx.spaceId, id) };
  });

  app.delete('/share-links/:id', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'share_links', id, 'editor', 'share');
    if (!ctx) return;
    const link = await one<{ page_id: string }>(
      `UPDATE share_links SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL RETURNING page_id`,
      [id]
    );
    if (link) {
      const page = await one<{ title: string }>(`SELECT title FROM pages WHERE id = $1`, [link.page_id]);
      void recordActivity(ctx.spaceId, req.user!.id, 'share_revoked', { pageId: link.page_id, title: page?.title ?? '' });
    }
    return { ok: true };
  });

  /** Unauthenticated reader for a published page — title + markdown only. */
  app.get('/share/:token', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const token = String((req.params as any).token ?? '');
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return reply.code(404).send({ error: 'Not found' });
    const page = await one<any>(
      `SELECT p.id, p.title, p.icon, p.markdown, p.updated_at
       FROM share_links s JOIN pages p ON p.id = s.page_id
       WHERE s.token = $1 AND s.revoked_at IS NULL AND p.deleted_at IS NULL AND ${activeSpaceSql('p.space_id')}`,
      [token]
    );
    if (!page) return reply.code(404).send({ error: 'This link is no longer available' });
    void q(`UPDATE share_links SET view_count = view_count + 1, last_viewed_at = now() WHERE token = $1`, [token]);
    return { page };
  });

  app.get('/pages/:id/backlinks', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'pages', id);
    if (!ctx) return;
    const back = await q(
      `SELECT p.id, p.title, p.icon, l.text FROM links l JOIN pages p ON p.id = l.source_id
       WHERE l.target_id = $1 AND l.space_id=$2 AND p.space_id=$2 AND p.deleted_at IS NULL`,
      [id,ctx.spaceId]
    );
    const outgoing = await q(
      `SELECT p.id, p.title, p.icon, l.text FROM links l JOIN pages p ON p.id = l.target_id
       WHERE l.source_id = $1 AND l.space_id=$2 AND p.space_id=$2 AND p.deleted_at IS NULL`,
      [id,ctx.spaceId]
    );
    const include = (req.query as {references?:string}).references === '1'
      && presentedSession(req)?.userId === req.user!.id;
    if (!include) return {backlinks:back,outgoing};
    reply.header('Cache-Control','private, no-store');
    const [references,trail]=await Promise.all([
      connections(pool,ctx.spaceId,[id]),pageTrail(pool,ctx.spaceId,id,req.user!.id),
    ]);
    return {backlinks:back,outgoing,connections:references,trail};
  });

  app.get('/pages/:id/mentions', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'pages', id);
    if (!ctx) return;
    const page = await one<{ title: string }>(`SELECT title FROM pages WHERE id = $1`, [id]);
    if (!page || page.title.length < 3) return { mentions: [] };
    const rows = await q<{ id: string; title: string; icon: string | null }>(
      `SELECT id, title, icon FROM pages
       WHERE space_id = $1 AND id <> $2 AND deleted_at IS NULL
         AND (markdown ILIKE '%' || $3 || '%' OR title ILIKE '%' || $3 || '%')
         AND NOT EXISTS (SELECT 1 FROM links WHERE source_id = pages.id AND target_id = $2)`,
      [ctx.spaceId, id, page.title]
    );
    return { mentions: rows };
  });

  /**
   * Self-assembling map: pages that mention another page's title in plain
   * text become one-tap link suggestions. Read-only; applying is a separate,
   * editor-gated call that edits the source page in one small way (wrapping
   * the mention in [[brackets]]).
   */
  app.get('/spaces/:spaceId/link-suggestions', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    if (!(await requireSpace(req, reply, spaceId))) return;
    const [pages, links] = await Promise.all([
      q<any>(`SELECT id, title, markdown FROM pages WHERE space_id = $1 AND deleted_at IS NULL AND is_template = false`, [spaceId]),
      q<any>(`SELECT source_id, target_id FROM links WHERE space_id = $1`, [spaceId]),
    ]);
    const linkedPairs = new Set(links.map((l: any) => `${String(l.source_id)}→${String(l.target_id)}`));
    const suggestions = findSuggestions(
      pages.map((p: any) => ({ id: String(p.id), title: p.title, markdown: p.markdown ?? '' })),
      linkedPairs
    );
    return { suggestions };
  });

  app.post('/spaces/:spaceId/link-suggestions/apply', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    if (!(await requireSpace(req, reply, spaceId, 'editor', 'pages'))) return;
    const { sourceId, targetId } = z
      .object({ sourceId: z.string().uuid(), targetId: z.string().uuid() })
      .parse(req.body);
    const src = await one<InlinePage & { id: string }>(
      `SELECT id, markdown, content, history_id FROM pages WHERE id::text = $1 AND space_id = $2 AND deleted_at IS NULL AND NOT is_template`,
      [sourceId, spaceId]
    );
    const tgt = await one<{ title: string }>(
      `SELECT title FROM pages WHERE id::text = $1 AND space_id = $2 AND deleted_at IS NULL`,
      [targetId, spaceId]
    );
    if (!src || !tgt) return reply.code(404).send({ error: 'Page not found' });
    const next = applySuggestion(src.markdown ?? '', tgt.title);
    if (next === null) return reply.code(409).send({ error: 'No plain mention left to link' });
    const content = inlineEdit(src, next, { link: tgt.title });
    if (!content) return reply.code(422).send({ error: 'Open the page to add this link without losing formatting.' });
    await editPage(spaceId, req.user!.id, src.id, { baseId: src.history_id, markdown: next, content });
    return { ok: true, sourceId: src.id, targetId };
  });

  app.post('/spaces/:spaceId/daily', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    if (!(await requireSpace(req, reply, spaceId, 'editor', 'pages'))) return;
    const today = new Date().toISOString().slice(0, 10);
    const existing = await one<any>(`SELECT * FROM pages WHERE space_id = $1 AND is_daily AND daily_date = $2`, [spaceId, today]);
    if (existing) return { page: existing };
    const settings = await one<{ data: any }>(`SELECT data FROM settings WHERE space_id = $1`, [spaceId]);
    let markdown = `# Daily — ${today}\n\n## Notes\n\n`;
    if (settings?.data?.dailyTemplateId) {
      const tpl = await one<{ markdown: string }>(
        `SELECT markdown FROM pages WHERE id = $1 AND space_id = $2 AND is_template = true`,
        [settings.data.dailyTemplateId, spaceId]
      );
      if (tpl) markdown = tpl.markdown;
    }
    const page = await one<any>(
      `INSERT INTO pages (space_id, title, icon, markdown, content, is_daily, daily_date, created_by)
       VALUES ($1, $2, '', $3, $4, true, $5, $6) RETURNING *`,
      [spaceId, today, markdown, JSON.stringify(mdToDoc(markdown)), today, req.user!.id]
    );
    await syncLinks(page!.id, spaceId, markdown);
    return { page };
  });

  app.get('/spaces/:spaceId/graph', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    if (!(await requireSpace(req, reply, spaceId))) return;
    const guidance = (req.query as { guidance?: string }).guidance === '1';
    const nodes = guidance ? await q(
      `SELECT id,title,icon,edition_url AS "editionUrl" FROM guidance_pages
       WHERE space_id=$1 AND NOT is_template AND NOT superseded AND (release_id IS NULL OR edition_url IS NOT NULL)`,
      [spaceId]
    ) : await q(
      `SELECT id, title, icon, is_daily, updated_at, created_at FROM pages WHERE space_id = $1 AND deleted_at IS NULL AND is_template = false`,
      [spaceId]
    );
    const edges = await q<{ source: string; target: string }>(
      `SELECT l.source_id AS source, l.target_id AS target FROM links l
       JOIN pages s ON s.id = l.source_id
       JOIN pages t ON t.id = l.target_id
       WHERE l.space_id = $1 AND s.space_id=$1 AND t.space_id=$1
         AND s.deleted_at IS NULL AND s.is_template = false
         AND t.deleted_at IS NULL AND t.is_template = false`,
      [spaceId]
    );
    if (guidance) {
      const visible = new Set(nodes.map(n => n.id));
      return { nodes, edges: edges.filter(e => visible.has(e.source) && visible.has(e.target)) };
    }
    return { nodes, edges };
  });

  app.get('/spaces/:spaceId/search', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    if (!(await requireSpace(req, reply, spaceId))) return;
    reply.header('Cache-Control', 'private, no-store');
    const term = String((req.query as any).q ?? '').trim();
    if (term.startsWith('#')) {
      const matching = await searchTags(spaceId, term);
      if (matching) return matching;
    }
    if (term.length < 2) return { pages: [], notebooks: [], databases: [] };
    const [content, tagged, learning] = await Promise.all([
      searchWorkspace(spaceId, term, { source: 'web' }),
      term.startsWith('#') ? undefined : searchTags(spaceId, term),
      (req.query as any).learning === '1' ? searchMyLearning(spaceId, req.user!.id, term) : undefined,
    ]);
    if (!tagged) return { ...content, ...(learning && { learning }) };
    // Exact tags work in ordinary search. Prefer a tagged SOP's approved
    // destination when a working copy also matches the free text.
    const pages = [...tagged.pages, ...content.pages.filter(p => !tagged.pages.some(t => t.id === p.id))];
    const sources = [...tagged.sources, ...(content.sources ?? []).filter(s => !tagged.sources.some(t => t.id === s.id))];
    return { ...content, pages, sources, ...(learning && { learning }) };
  });

  // Markdown import (front-matter aware)
  app.post('/spaces/:spaceId/import-md', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    if (!(await requireSpace(req, reply, spaceId, 'editor', 'imports'))) return;
    const files = req.files ? await req.files() : [];
    const created: any[] = [];
    for await (const file of files) {
      if (!file.filename.endsWith('.md') && !file.filename.endsWith('.markdown')) continue;
      let md = await file.toBuffer().then((b) => b.toString('utf8'));
      let title = file.filename.replace(/\.(md|markdown)$/i, '');
      const fm = md.match(/^---\n([\s\S]*?)\n---\n/);
      if (fm) {
        const t = fm[1].match(/^title:\s*(.+)$/m);
        if (t) title = t[1].trim();
      }
      const page = await one<any>(
        `INSERT INTO pages (space_id, title, markdown, content, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING *`,
        [spaceId, title, md, JSON.stringify(mdToDoc(md)), req.user!.id]
      );
      await syncLinks(page!.id, spaceId, md);
      created.push(page);
    }
    return { pages: created };
  });

  app.get('/pages/:id/export.md', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'pages', id, 'viewer', 'export');
    if (!ctx) return;
    const page = await one<{ title: string; markdown: string }>(`SELECT title, markdown FROM pages WHERE id = $1`, [id]);
    reply.header('content-type', 'text/markdown; charset=utf-8');
    reply.header('content-disposition', `attachment; filename="${encodeURIComponent(page!.title)}.md"`);
    return page!.markdown;
  });

  app.get('/spaces/:spaceId/export.md', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    if (!(await requireSpace(req, reply, spaceId, 'viewer', 'export'))) return;
    const pages = await q<{ title: string; markdown: string }>(
      `SELECT title, markdown FROM pages WHERE space_id = $1 AND deleted_at IS NULL ORDER BY created_at`,
      [spaceId]
    );
    reply.header('content-type', 'text/markdown; charset=utf-8');
    return pages.map((p) => `# ${p.title}\n\n${p.markdown}`).join('\n\n---\n\n');
  });

  // Block-level references: find a block by its permanent id within a space
  app.get('/spaces/:spaceId/blocks/:blockId', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    if (!(await requireSpace(req, reply, spaceId))) return;
    const blockId = String((req.params as any).blockId);
    const pages = await q<{ id: string; title: string; content: any }>(
      `SELECT id, title, content FROM pages WHERE space_id = $1 AND deleted_at IS NULL`,
      [spaceId]
    );
    for (const p of pages) {
      const stack = [...((p.content as TNode)?.content ?? [])];
      while (stack.length) {
        const node = stack.pop()!;
        if (node.attrs?.blockId === blockId) {
          return { pageId: p.id, pageTitle: p.title, text: inlineTextOf(node), markdown: nodeToMdOf(node) };
        }
        if (node.content) stack.push(...node.content);
      }
    }
    reply.code(404).send({ error: 'Block not found' });
  });

  app.get('/spaces/:spaceId/templates', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    if (!(await requireSpace(req, reply, spaceId))) return;
    const rows = await q(
      `SELECT id, title, icon, markdown FROM pages WHERE space_id = $1 AND is_template = true AND deleted_at IS NULL`, [spaceId]
    );
    return { templates: rows };
  });

  app.post('/spaces/:spaceId/templates', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    if (!(await requireSpace(req, reply, spaceId, 'editor', 'templates'))) return;
    const body = z.object({ title: z.string(), markdown: z.string().optional() }).parse(req.body);
    const tpl = await one<any>(
      `INSERT INTO pages (space_id, title, icon, markdown, content, is_template, created_by)
       VALUES ($1, $2, '', $3, $4, true, $5) RETURNING *`,
      [spaceId, body.title, body.markdown ?? '', JSON.stringify(mdToDoc(body.markdown ?? '')), req.user!.id]
    );
    return { template: tpl };
  });
}

function inlineTextOf(node: TNode): string {
  if (node.type === 'text') return node.text ?? '';
  return (node.content ?? []).map(inlineTextOf).join('');
}
function nodeToMdOf(node: TNode): string {
  return nodeToMd(node);
}
