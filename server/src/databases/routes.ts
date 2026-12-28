import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { one, q, pool } from '../db.js';
import { requireResourceSpace, requireSpace, rid } from '../lib/http.js';
import { bus } from '../lib/events.js';
import { requireSurface } from '../surfaces.js';
import { assignedEditions } from '../learning/assignments.js';
import { livePath, procedurePaths } from '../learning/procedureScope.js';
import { textStep } from '../learning/textStep.js';
import { human } from '../mcp/personal.js';
import { studyLinks } from '../learning/procedureStudy.js';
import { recallSchema } from '../learning/practice.js';
import { recordActivity } from '../team/activity.js';
import { notifyUser } from '../team/push.js';
import { chatCompletion, ensureBootstrapProvider, getProvider } from '../llm/router.js';

const columnSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.enum(['text', 'number', 'select', 'multiSelect', 'date', 'checkbox', 'person', 'url']),
  config: z.record(z.any()).optional(), // {options:[{value,color}], format}
});

function notify(spaceId: string, databaseId: string) {
  bus.publish({ spaceId, type: 'db_updated', payload: { databaseId } });
}

/** Extract the first JSON array from an LLM reply (tolerates fences/prose). */
function parseJsonArray(text: string | null): any[] | null {
  if (!text) return null;
  const stripped = text.replace(/```(?:json)?/gi, '').trim();
  const start = stripped.indexOf('[');
  const end = stripped.lastIndexOf(']');
  if (start === -1 || end <= start) return null;
  try {
    const v = JSON.parse(stripped.slice(start, end + 1));
    return Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

/** Coerce an LLM-produced value to what the column type actually stores. undefined = skip the cell. */
function coerceCell(value: any, col: { type: string; config?: any }): any {
  const opts = (col.config?.options ?? []).map((o: any) => String(o.value));
  switch (col.type) {
    case 'number': {
      const n = Number(value);
      return Number.isFinite(n) ? n : null;
    }
    case 'checkbox':
      return value === true || value === 'true';
    case 'date': {
      const m = String(value ?? '').match(/\d{4}-\d{2}-\d{2}/);
      return m ? m[0] : null;
    }
    case 'select': {
      const s = String(value ?? '');
      const hit = opts.find((o: string) => o === s) ?? opts.find((o: string) => o.toLowerCase() === s.toLowerCase());
      return hit ?? null;
    }
    case 'multiSelect': {
      const arr = Array.isArray(value) ? value : String(value ?? '').split(',');
      const hits = arr.map((v: any) => String(v).trim()).filter((v: string) => opts.some((o: string) => o.toLowerCase() === v.toLowerCase()));
      return hits.length ? hits : undefined;
    }
    case 'person':
      return null; // never fabricate people
    default: {
      const s = String(value ?? '').slice(0, 2000);
      return s || undefined;
    }
  }
}

export async function databaseRoutes(app: FastifyInstance) {
  app.get('/spaces/:spaceId/databases', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    if (!(await requireSpace(req, reply, spaceId))) return;
    const rows = await q(
      `SELECT d.*, (SELECT count(*) FROM db_rows r WHERE r.database_id = d.id) AS row_count
       FROM databases d WHERE d.space_id = $1 ORDER BY d.created_at`,
      [spaceId]
    );
    return { databases: rows };
  });

  app.post('/databases', async (req, reply) => {
    const body = z
      .object({
        spaceId: z.string(),
        name: z.string().min(1),
        icon: z.string().optional(),
        parentId: z.string().nullable().optional(),
        columns: z.array(columnSchema).optional(),
      })
      .parse(req.body);
    if (!(await requireSpace(req, reply, body.spaceId, 'editor', 'databases'))) return;
    const db = await one<any>(
      `INSERT INTO databases (space_id, parent_page_id, name, icon, schema) VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [body.spaceId, body.parentId ?? null, body.name, body.icon ?? '', JSON.stringify(body.columns ?? [])]
    );
    await q(
      `INSERT INTO db_views (database_id, name, type) VALUES ($1, 'Table', 'table'), ($1, 'Board', 'kanban')`,
      [db!.id]
    );
    notify(body.spaceId, db!.id);
    return { database: db };
  });

  app.get('/databases/:id', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'databases', id);
    if (!ctx) return;
    const db = await one<any>(`SELECT * FROM databases WHERE id = $1`, [id]);
    const views = await q(`SELECT * FROM db_views WHERE database_id = $1 ORDER BY sort_order`, [id]);
    const rows = await q(
      `SELECT r.*, p.title AS page_title, p.icon AS page_icon
       FROM db_rows r LEFT JOIN pages p ON p.id = r.page_id WHERE r.database_id = $1 ORDER BY r.sort_order, r.created_at`,
      [id]
    );
    return { database: db, views, rows };
  });

  app.patch('/databases/:id', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'databases', id, 'editor', 'databases');
    if (!ctx) return;
    const body = z
      .object({ name: z.string().optional(), icon: z.string().optional(), schema: z.array(columnSchema).optional(),
        addColumn: columnSchema.extend({ id: z.string().uuid(), name: z.string().trim().min(1) }).optional() })
      .parse(req.body);
    if (body.addColumn) {
      if (body.schema || body.name !== undefined || body.icon !== undefined)
        return reply.code(400).send({ error: 'Add one column at a time.' });
      // Append on the server. Sending a stale copy of the entire schema can
      // silently drop a column another editor just created.
      const result = await one(`UPDATE databases SET schema = schema || $2::jsonb WHERE id = $1
        AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(schema) c
          WHERE c->>'id' = $3 OR lower(c->>'name') = lower($4)) RETURNING id`,
        [id, JSON.stringify([body.addColumn]), body.addColumn.id, body.addColumn.name]);
      if (!result) return reply.code(409).send({ error: 'A column with this name or ID already exists.' });
      notify(ctx.spaceId, id);
      return { ok: true };
    }
    const sets: string[] = [];
    const vals: any[] = [id];
    if (body.name !== undefined) { vals.push(body.name); sets.push(`name = $${vals.length}`); }
    if (body.icon !== undefined) { vals.push(body.icon); sets.push(`icon = $${vals.length}`); }
    if (body.schema !== undefined) { vals.push(JSON.stringify(body.schema)); sets.push(`schema = $${vals.length}`); }
    if (sets.length) await q(`UPDATE databases SET ${sets.join(', ')} WHERE id = $1`, vals);
    notify(ctx.spaceId, id);
    return { ok: true };
  });

  app.delete('/databases/:id', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'databases', id, 'editor', 'databases');
    if (!ctx) return;
    await q(`DELETE FROM databases WHERE id = $1`, [id]);
    notify(ctx.spaceId, id);
    return { ok: true };
  });

  app.post('/databases/:id/views', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'databases', id, 'editor', 'views');
    if (!ctx) return;
    const body = z
      .object({ name: z.string(), type: z.enum(['table', 'kanban', 'calendar', 'gallery']), config: z.record(z.any()).optional() })
      .parse(req.body);
    const view = await one<any>(
      `INSERT INTO db_views (database_id, name, type, config) VALUES ($1, $2, $3, $4) RETURNING *`,
      [id, body.name, body.type, JSON.stringify(body.config ?? {})]
    );
    notify(ctx.spaceId, id);
    return { view };
  });

  app.patch('/views/:viewId', async (req, reply) => {
    const viewId = rid((req.params as any).viewId);
    const view = await one<{ database_id: string }>(`SELECT database_id FROM db_views WHERE id = $1`, [viewId]);
    if (!view) return reply.code(404).send({ error: 'View not found' });
    const ctx = await requireResourceSpace(req, reply, 'db_views', viewId, 'editor', 'views');
    if (!ctx) return;
    const body = z.object({ name: z.string().optional(), config: z.record(z.any()).optional() }).parse(req.body);
    if (body.name !== undefined) await q(`UPDATE db_views SET name = $2 WHERE id = $1`, [viewId, body.name]);
    if (body.config !== undefined)
      await q(`UPDATE db_views SET config = $2 WHERE id = $1`, [viewId, JSON.stringify(body.config)]);
    notify(ctx.spaceId, view.database_id);
    return { ok: true };
  });

  app.delete('/views/:viewId', async (req, reply) => {
    const viewId = rid((req.params as any).viewId);
    const ctx = await requireResourceSpace(req, reply, 'db_views', viewId, 'editor', 'views');
    if (!ctx) return;
    await q(`DELETE FROM db_views WHERE id = $1`, [viewId]);
    return { ok: true };
  });

  app.post('/databases/:id/rows', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'databases', id, 'editor', 'rows');
    if (!ctx) return;
    const body = z
      .object({ cells: z.record(z.any()).optional(), title: z.string().optional(), createPage: z.boolean().optional() })
      .parse(req.body);
    let pageId: string | null = null;
    let pageTitle: string | null = null;
    if (body.createPage !== false) {
      const db = await one<{ name: string }>(`SELECT name FROM databases WHERE id = $1`, [id]);
      const page = await one<{ id: string; title: string }>(
        `INSERT INTO pages (space_id, title, markdown, created_by) VALUES ($1, $2, '', $3) RETURNING id, title`,
        [ctx.spaceId, body.title ?? `${db!.name} item`, req.user!.id]
      );
      pageId = page!.id;
      pageTitle = page!.title;
    }
    const row = await one<any>(
      `INSERT INTO db_rows (database_id, page_id, cells) VALUES ($1, $2, $3) RETURNING *`,
      [id, pageId, JSON.stringify(body.cells ?? {})]
    );
    notify(ctx.spaceId, id);
    return { row: { ...row, page_title: pageTitle } };
  });

  /**
   * AI auto-fill: generate schema-aware rows with the space's LLM provider so
   * users don't hand-type structured content (pluely-style assist, in-app).
   */
  app.post('/databases/:id/autofill', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'databases', id, 'editor', 'autofill');
    if (!ctx) return;
    const body = z
      .object({ count: z.number().int().min(1).max(25).default(5), hint: z.string().max(500).optional() })
      .parse(req.body ?? {});
    const db = await one<{ name: string; schema: any[] }>(`SELECT name, schema FROM databases WHERE id = $1`, [id]);
    const columns: { id: string; name: string; type: string; config?: any }[] = db?.schema ?? [];
    if (!columns.length) return reply.code(400).send({ error: 'Add at least one column before auto-filling' });

    await ensureBootstrapProvider(ctx.spaceId);
    const provider = await getProvider(ctx.spaceId);
    if (!provider)
      return reply.code(400).send({ error: 'No AI provider configured — add one under Settings → AI Providers first' });

    const existing = await q<{ cells: any }>(`SELECT cells FROM db_rows WHERE database_id = $1 ORDER BY created_at DESC LIMIT 6`, [id]);
    const colLines = columns.map((c) => {
      const opts = c.config?.options?.length ? `; allowed values: ${c.config.options.map((o: any) => o.value).join(' | ')}` : '';
      return `- "${c.name}" (${c.type}${opts})`;
    });
    const fewShot = existing.length
      ? `Existing rows for style and context — do not repeat them:\n${JSON.stringify(existing.map((r) => r.cells)).slice(0, 1500)}\n`
      : '';
    const hint = body.hint?.trim() ? `The user asks: "${body.hint.trim()}".\n` : '';
    let content: string | null;
    try {
      const res = await chatCompletion(provider, null, {
        messages: [
          { role: 'system', content: 'You fill in databases for a knowledge-management app. Reply with ONLY a JSON array — no markdown fences, no commentary.' },
          {
            role: 'user',
            content: `Database "${db!.name}" columns:\n${colLines.join('\n')}\n${fewShot}${hint}Generate ${body.count} realistic, diverse new rows as JSON: [{"title":"...","cells":{"<column name>": value}}]. Rules: select values must come from the allowed list; multiSelect is an array of allowed values; date is "YYYY-MM-DD"; number is a number; checkbox is true/false; person is null unless certain; other columns are concise strings.`,
          },
        ],
        temperature: 0.8,
        signal: AbortSignal.timeout(120_000),
      });
      content = res.content;
    } catch (e: any) {
      return reply.code(502).send({ error: `LLM call failed: ${e.message}` });
    }

    const rows = parseJsonArray(content);
    if (!rows?.length) return reply.code(502).send({ error: 'The model returned malformed JSON — try again' });

    const byName = new Map(columns.map((c) => [c.name.toLowerCase(), c]));
    let created = 0;
    for (const row of rows.slice(0, body.count)) {
      const title = typeof row?.title === 'string' ? row.title.slice(0, 200) : '';
      const cells: Record<string, any> = {};
      for (const [name, value] of Object.entries(row.cells ?? {})) {
        const col = byName.get(String(name).toLowerCase());
        if (!col) continue;
        const coerced = coerceCell(value, col);
        if (coerced !== undefined) cells[col.id] = coerced;
      }
      if (title && !cells[columns[0].id]) cells[columns[0].id] = title;
      const page = await one<{ id: string }>(
        `INSERT INTO pages (space_id, title, markdown, created_by) VALUES ($1, $2, '', $3) RETURNING id`,
        [ctx.spaceId, title || `${db!.name} item`, req.user!.id]
      );
      await q(`INSERT INTO db_rows (database_id, page_id, cells) VALUES ($1, $2, $3)`, [id, page!.id, JSON.stringify(cells)]);
      created++;
    }
    notify(ctx.spaceId, id);
    void recordActivity(String(ctx.spaceId), req.user!.id, 'autofill', { databaseId: id, created });
    return { created };
  });

  app.patch('/rows/:rowId', async (req, reply) => {
    const rowId = rid((req.params as any).rowId);
    const ctx = await requireResourceSpace(req, reply, 'db_rows', rowId, 'editor', 'rows');
    if (!ctx) return;
    const body = z.object({ cells: z.record(z.any()).optional(), sortOrder: z.number().optional(), title: z.string().optional() }).parse(req.body);
    if (body.cells !== undefined) {
      await q(`UPDATE db_rows SET cells = cells || $2, updated_at = now() WHERE id = $1`, [rowId, JSON.stringify(body.cells)]);
    }
    if (body.sortOrder !== undefined) await q(`UPDATE db_rows SET sort_order = $2 WHERE id = $1`, [rowId, body.sortOrder]);
    if (body.title !== undefined) {
      const row = await one<{ page_id: string | null }>(`SELECT page_id FROM db_rows WHERE id = $1`, [rowId]);
      if (row?.page_id) await q(`UPDATE pages SET title = $2, updated_at = now() WHERE id = $1`, [row.page_id, body.title]);
    }
    const row = await one<{ database_id: string }>(`SELECT database_id FROM db_rows WHERE id = $1`, [rowId]);
    if (row) notify(ctx.spaceId, row.database_id);
    return { ok: true };
  });

  app.delete('/rows/:rowId', async (req, reply) => {
    const rowId = rid((req.params as any).rowId);
    const ctx = await requireResourceSpace(req, reply, 'db_rows', rowId, 'editor', 'rows');
    if (!ctx) return;
    const row = await one<{ database_id: string; page_id: string | null }>(`SELECT database_id, page_id FROM db_rows WHERE id = $1`, [rowId]);
    await q(`DELETE FROM db_rows WHERE id = $1`, [rowId]);
    if (row?.page_id) await q(`UPDATE pages SET deleted_at = now() WHERE id = $1`, [row.page_id]);
    if (row) notify(ctx.spaceId, row.database_id);
    return { ok: true };
  });
}

const pathItems = z.array(z.object({
  pageId: z.string().uuid().toLowerCase(), note: z.string().optional(), recall: recallSchema.optional(),
}));
const pathInput = z.object({ title: z.string().min(1), description: z.string().optional(), items: pathItems.optional() });

async function validPages(spaceId: string, items: z.infer<typeof pathItems>) {
  const ids = [...new Set(items.map(item => item.pageId))];
  if (!ids.length) return true;
  const pages = await q(`SELECT id FROM guidance_pages WHERE space_id = $1 AND id = ANY($2::uuid[])
    AND NOT superseded AND release_id IS NULL`, [spaceId, ids]);
  return pages.length === ids.length;
}

export async function pathRoutes(app: FastifyInstance) {
  // Keep historical steps in storage. A local session must not replay retired keys.
  async function labelProcedures(spaceId: string, paths: {
    id: string; items: { pageId: string; note?: string; recall?: unknown }[];
    procedure?: { editionId: string | null; releaseId?: string; study?:object[] };
  }[]) {
    if (!paths.length) return;
    const held = await q<{ path_id: string; edition_id: string | null; release_id: string | null; study:object[] | null }>(
      `SELECT managed.path_id, managed.edition_id,h.release_id,${studyLinks('h')} AS study FROM (${procedurePaths}) managed
       LEFT JOIN procedure_heads h ON h.space_id=managed.space_id AND h.path_id=managed.path_id
       WHERE managed.space_id=$1 AND managed.path_id=ANY($2::uuid[])`,
      [spaceId, paths.map(p => p.id)]);
    const status = new Map(held.map(r => [r.path_id, r]));
    for (const path of paths) {
      const row = status.get(path.id);
      if (!row) continue;
      path.procedure = { editionId: row.edition_id, releaseId: row.release_id ?? undefined, study:row.study ?? undefined };
      for (const step of path.items) {
        delete step.note;
        delete step.recall;
      }
    }
  }

  app.get('/spaces/:spaceId/paths', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    const role = await requireSpace(req, reply, spaceId);
    if (!role) return;
    if (!(await requireSurface(reply, spaceId, 'paths'))) return;
    // Only the caller's completed positions are visible. The step lock, like
    // PATCH below, also counts other members' progress and unchecked steps.
    const rows = await q(
      `SELECT lp.*, lp.due_date::text AS due_date,
        jsonb_array_length(lp.items)::bigint AS item_count,
        EXISTS (SELECT 1 FROM path_editions e WHERE e.path_id = lp.id) AS has_editions,
        ($3::boolean AND EXISTS (SELECT 1 FROM sop_suggestions x JOIN procedure_heads h ON h.release_id=x.release_id
          WHERE x.path_id=lp.id AND x.dismissed_at IS NULL AND (x.author=$2 OR $4::boolean))) AS has_suggestions,
        count(*) FILTER (WHERE pp.user_id = $2 AND pp.done) AS done_count,
        COALESCE(array_agg(pp.item_index ORDER BY pp.item_index)
          FILTER (WHERE pp.user_id = $2 AND pp.done), '{}'::int[]) AS done_indices,
        ($3::boolean AND lp.assignees = '[]'::jsonb AND count(pp.path_id) = 0
          AND NOT EXISTS (SELECT 1 FROM procedure_heads h WHERE h.path_id=lp.id)) AS can_edit_steps,
        EXISTS (
          SELECT 1 FROM h5p_placements x JOIN h5p_activities a ON a.id = x.activity_id
          WHERE x.path_id = lp.id AND a.space_id = lp.space_id AND NOT a.archived
            AND ($3::boolean OR a.published_revision IS NOT NULL)
        ) AS has_activities
       FROM learning_paths lp
       LEFT JOIN path_progress pp ON pp.path_id = lp.id AND (pp.user_id = $2 OR $3::boolean)
       WHERE lp.space_id = $1 GROUP BY lp.id ORDER BY lp.created_at`,
      [spaceId, req.user!.id, role === 'owner' || role === 'editor', role === 'owner']
    );
    await labelProcedures(spaceId, rows);
    const editionAssignments = await assignedEditions(spaceId, req.user!.id);
    return { paths: rows, ...(editionAssignments.length ? { editionAssignments } : {}) };
  });

  app.post('/spaces/:spaceId/paths', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    if (!(await requireSpace(req, reply, spaceId, 'editor', 'paths'))) return;
    if (!(await requireSurface(reply, spaceId, 'paths'))) return;
    const parsed = pathInput.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Check the path title, steps and recall prompts.' });
    const body = parsed.data;
    if (!(await validPages(spaceId, body.items ?? []))) return reply.code(400).send({ error: 'Choose active pages from this space. Assign approved procedures through Alignment.' });
    const path = await one<any>(
      `INSERT INTO learning_paths (space_id, title, description, items) VALUES ($1, $2, $3, $4) RETURNING *`,
      [spaceId, body.title, body.description ?? '', JSON.stringify(body.items ?? [])]
    );
    return { path };
  });

  /** Clone a path (fresh cohort/semester): items + description copied, assignees + due date reset. */
  app.post('/paths/:id/clone', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'learning_paths', id, 'editor', 'paths');
    if (!ctx) return;
    if (!(await requireSurface(reply, ctx.spaceId, 'paths'))) return;
    const src = await one<any>(`SELECT title, description, items FROM learning_paths lp WHERE id = $1 AND ${livePath}`, [id]);
    if (!src) return reply.code(404).send({ error: 'Path not found' });
    const clone = await one<any>(
      `INSERT INTO learning_paths (space_id, title, description, items) VALUES ($1, $2, $3, $4) RETURNING *`,
      [ctx.spaceId, `${src.title} (copy)`, src.description ?? '', JSON.stringify(src.items ?? [])]
    );
    void recordActivity(ctx.spaceId, req.user!.id, 'path_cloned', { pathId: clone!.id, title: clone!.title });
    return { path: clone };
  });

  app.get('/paths/:id', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'learning_paths', id);
    if (!ctx) return;
    if (!(await requireSurface(reply, ctx.spaceId, 'paths'))) return;
    const path = await one<any>(`SELECT *, due_date::text AS due_date FROM learning_paths WHERE id = $1`, [id]);
    const progress = await q(
      `SELECT item_index, done FROM path_progress WHERE path_id = $1 AND user_id = $2`,
      [id, req.user!.id]
    );
    if (path) await labelProcedures(ctx.spaceId, [path]);
    return { path, progress };
  });

  app.patch('/paths/:id', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'learning_paths', id, 'editor', 'paths');
    if (!ctx) return;
    if (!(await requireSurface(reply, ctx.spaceId, 'paths'))) return;
    const parsed = pathInput.partial().safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Check the path title, steps and recall prompts.' });
    const body = parsed.data;
    if (body.items && !(await validPages(ctx.spaceId, body.items))) {
      return reply.code(400).send({ error: 'Choose active pages from this space. Assign approved procedures through Alignment.' });
    }
    // Progress is positional. Never transfer it to a different lesson.
    // Lock first, then re-read progress after any concurrent ticks commit.
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT id FROM learning_paths WHERE id = $1 FOR UPDATE', [id]);
      const updated = await client.query(
        `UPDATE learning_paths SET title = COALESCE($2, title), description = COALESCE($3, description),
           items = COALESCE($4::jsonb, items)
         WHERE id = $1 AND ($4::jsonb IS NULL OR items = $4::jsonb OR
           (assignees = '[]'::jsonb AND NOT EXISTS (SELECT 1 FROM path_progress WHERE path_id = $1)
             AND NOT EXISTS (SELECT 1 FROM procedure_heads WHERE path_id=$1)))`,
        [id, body.title, body.description, body.items && JSON.stringify(body.items)]
      );
      await client.query('COMMIT');
      if (!updated.rowCount) return reply.code(409).send({ error: 'Clone the path to change assigned or started steps' });
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
    return { ok: true };
  });

  app.delete('/paths/:id', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'learning_paths', id, 'editor', 'paths');
    if (!ctx) return;
    // A separate statement after taking the lock sees concurrent assignments
    // that committed while we waited. Do not cascade away assigned history.
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT id FROM learning_paths WHERE id = $1 AND space_id = $2 FOR UPDATE', [id, ctx.spaceId]);
      const removed = await client.query(
        `DELETE FROM learning_paths WHERE id = $1 AND space_id = $2
         AND NOT EXISTS (SELECT 1 FROM procedure_heads WHERE path_id=$1) AND NOT EXISTS (
           SELECT 1 FROM path_editions e JOIN edition_assignments a ON a.edition_id = e.id WHERE e.path_id = $1
         )`, [id, ctx.spaceId]);
      await client.query('COMMIT');
      if (!removed.rowCount) return reply.code(409).send({ error: 'This path has assigned editions. Keep it to preserve learner history.' });
      return { ok: true };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  });

  app.patch('/paths/:id/assign', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'learning_paths', id, 'editor', 'assign');
    if (!ctx) return;
    if (!(await requireSurface(reply, ctx.spaceId, 'paths'))) return;
    const assignees = z.array(z.string().uuid().toLowerCase()).max(100);
    const dueDate = z.string().date().refine(date => !date.startsWith('0000-')).nullable();
    const parsed = z.object({
      assignees, dueDate: dueDate.optional(), expected: z.object({ assignees, dueDate }).optional(),
    }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Check the assignment roster and due date.' });
    const body = parsed.data;
    // assignees must be members of the space
    if (body.assignees.length) {
      const valid = await q<{ user_id: string }>(
        `SELECT user_id FROM memberships WHERE space_id = $1 AND user_id = ANY($2::uuid[])`,
        [ctx.spaceId, body.assignees]
      );
      if (valid.length !== body.assignees.length) {
        return reply.code(400).send({ error: 'Assignees must be members of this space' });
      }
    }
    // Compare both sets against the locked row. A lost response can be retried
    // with the old snapshot if the requested assignment is already in place.
    const path = await one<{
      unchanged: boolean; saved: boolean; title: string | null; due: string | null; recipients: string[];
    }>(
      `WITH previous AS (
         SELECT id, assignees, due_date,
           assignees @> $2::jsonb AND assignees <@ $2::jsonb
             AND (NOT $3::boolean OR due_date IS NOT DISTINCT FROM $4::date) AS unchanged
         FROM learning_paths WHERE id = $1 AND space_id = $9 FOR UPDATE
       ), changed AS (
         UPDATE learning_paths lp SET assignees = $2::jsonb,
           due_date = CASE WHEN $3::boolean THEN $4::date ELSE lp.due_date END
         FROM previous p WHERE lp.id = p.id AND NOT p.unchanged AND ${livePath}
           AND ($7::jsonb IS NULL OR (p.assignees @> $7::jsonb AND p.assignees <@ $7::jsonb
             AND p.due_date IS NOT DISTINCT FROM $8::date))
         RETURNING lp.id, lp.space_id, lp.title, lp.due_date::text AS due, lp.assignees, p.assignees AS prior
       ), inbox AS (
         INSERT INTO notifications (user_id, space_id, type, payload)
         SELECT uid::uuid, c.space_id, 'assigned',
           jsonb_build_object('pathId', c.id, 'title', c.title, 'dueDate', c.due, 'fromName', $6::text)
         FROM changed c, jsonb_array_elements_text(c.assignees) AS users(uid)
         WHERE uid <> $5::text AND NOT (c.prior ? uid)
         RETURNING user_id
       )
       SELECT p.unchanged, c.id IS NOT NULL AS saved, c.title, c.due, ARRAY(SELECT user_id FROM inbox) AS recipients
       FROM previous p LEFT JOIN changed c ON c.id = p.id`,
      [id, JSON.stringify(body.assignees), body.dueDate !== undefined, body.dueDate ?? null, req.user!.id, req.user!.name,
        body.expected ? JSON.stringify(body.expected.assignees) : null, body.expected?.dueDate ?? null, ctx.spaceId]
    );
    if (!path) return reply.code(404).send({ error: 'Path not found' });
    if (path.unchanged) return { ok: true };
    if (!path.saved) return reply.code(409).send({ error: 'This assignment changed. Refresh the roster before saving again.' });
    bus.publish({ spaceId: ctx.spaceId, type: 'training_changed', payload: {} });
    for (const uid of path.recipients) {
      void notifyUser(uid, {
        title: `${req.user!.name} assigned you a learning path`,
        body: `${path?.title ?? 'Learning path'}${path.due ? ` — due ${path.due}` : ''}`,
        url: `/app/space/${ctx.spaceId}/paths#${id}`,
      });
    }
    void recordActivity(ctx.spaceId, req.user!.id, 'assigned', { pathId: id, title: path?.title, assignees: body.assignees.length, dueDate: path.due });
    return { ok: true };
  });

  app.post('/paths/:id/progress', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'learning_paths', id);
    if (!ctx) return;
    if (!(await requireSurface(reply, ctx.spaceId, 'paths'))) return;
    const body = z.object({
      itemIndex: z.number().int().min(0).max(2147483647), done: z.boolean(), pageId: z.string().uuid().optional(),
      expectedHistoryId: z.string().uuid().optional(),
    }).parse(req.body);
    if (body.expectedHistoryId) {
      if (!human(req)) return reply.code(403).send({ error: 'Sign in to complete this lesson.' });
      if (!body.pageId || !body.done) return reply.code(400).send({ error: 'Choose the page you just read.' });
    }
    const saved = await one(
      `WITH current_path AS (SELECT * FROM learning_paths WHERE id = $2 FOR SHARE)
       INSERT INTO path_progress (user_id, path_id, item_index, done, updated_at)
       SELECT $1, lp.id, $3::int, $4, now() FROM current_path lp
       JOIN pages p ON p.space_id = lp.space_id AND p.id::text = (lp.items -> $3::int ->> 'pageId')
       WHERE p.deleted_at IS NULL AND ($5::uuid IS NULL OR p.id = $5) AND ${livePath}
         ${body.expectedHistoryId ? `AND p.history_id = $6 AND lp.assignees ? $1::uuid::text
           AND ${textStep('lp.items -> $3::int')}` : ''}
       ON CONFLICT (user_id, path_id, item_index) DO UPDATE SET done = EXCLUDED.done, updated_at = now(),
         practice_due_at = CASE WHEN EXCLUDED.done THEN path_progress.practice_due_at END,
         practice_minutes = CASE WHEN EXCLUDED.done THEN path_progress.practice_minutes END,
         practice_last_version = CASE WHEN EXCLUDED.done THEN path_progress.practice_last_version END,
         practice_repeated = EXCLUDED.done AND path_progress.practice_repeated,
         practice_last_rating = CASE WHEN EXCLUDED.done THEN path_progress.practice_last_rating END
       RETURNING item_index`,
      [req.user!.id, id, body.itemIndex, body.done, body.pageId, ...(body.expectedHistoryId ? [body.expectedHistoryId] : [])]
    );
    if (!saved) return reply.code(409).send({ error: 'Step unavailable or changed. Refresh the path before retrying.' });
    return { ok: true };
  });
}
