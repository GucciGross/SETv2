import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import crypto from 'node:crypto';
import { one, pool, q } from '../db.js';
import { requireUser, requireSpace } from '../lib/http.js';
import { ingestSource } from '../rag/search.js';
import { syncLinks } from '../pages/routes.js';
import { mdToDoc } from '../lib/markdown.js';
import { personas, starterPages, starters, taskSamples, type Persona } from './starters.js';

/**
 * First-run onboarding: persona capture, an activation checklist whose
 * completion is derived from real workspace data (never self-reported),
 * and persona-shaped starter content so a fresh space is never empty.
 */

export type OnboardingState = {
  persona?: Persona;
  welcomed?: boolean;
  seededSpaces?: string[];
  checklistHidden?: boolean;
  tourDone?: boolean;
};

type StoredState = OnboardingState & {
  starterPages?: Record<string, { persona: Persona; ids: string[]; sampleTasks?: true }>;
};

const patchSchema = z.object({
  persona: z.enum(personas).optional(),
  welcomed: z.boolean().optional(),
  checklistHidden: z.boolean().optional(),
  tourDone: z.boolean().optional(),
});

async function getState(userId: string): Promise<OnboardingState> {
  const row = await one<{ onboarding: OnboardingState | null }>(`SELECT onboarding - 'starterPages' AS onboarding FROM users WHERE id = $1`, [userId]);
  return row?.onboarding ?? {};
}

async function patchState(userId: string, patch: StoredState, query = q): Promise<OnboardingState> {
  // Merge preferences without losing a seed receipt saved in another tab.
  const [row] = await query<{ onboarding: OnboardingState }>(
    `UPDATE users SET onboarding = COALESCE(onboarding, '{}'::jsonb) || $2::jsonb WHERE id = $1 RETURNING onboarding - 'starterPages' AS onboarding`,
    [userId, JSON.stringify(patch)]
  );
  return row.onboarding;
}

/** Checklist completion derived from workspace data — the source of truth. */
async function deriveChecklist(userId: string, spaceId: string) {
  const [pageActs, linkRows, providerRows, runRows, memberRows] = await Promise.all([
    one<{ n: string }>(
      `SELECT count(*)::text AS n FROM activities WHERE space_id = $1 AND user_id = $2 AND type = 'page_created'`,
      [spaceId, userId]
    ),
    one<{ n: string }>(`SELECT count(*)::text AS n FROM links WHERE space_id = $1`, [spaceId]),
    one<{ n: string }>(`SELECT count(*)::text AS n FROM providers WHERE space_id = $1`, [spaceId]),
    one<{ n: string }>(`SELECT count(*)::text AS n FROM agent_runs WHERE user_id = $1 AND space_id = $2`, [userId, spaceId]),
    one<{ n: string }>(`SELECT count(*)::text AS n FROM memberships WHERE space_id = $1`, [spaceId]),
  ]);
  return [
    { id: 'page', done: Number(pageActs?.n ?? 0) > 0 },
    { id: 'link', done: Number(linkRows?.n ?? 0) > 0 },
    { id: 'provider', done: Number(providerRows?.n ?? 0) > 0 },
    { id: 'copilot', done: Number(runRows?.n ?? 0) > 0 },
    { id: 'invite', done: Number(memberRows?.n ?? 0) > 1 },
  ];
}

export async function onboardingRoutes(app: FastifyInstance) {
  app.get('/users/onboarding', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const spaceId = (req.query as any).spaceId;
    if (spaceId !== undefined && !(await requireSpace(req, reply, spaceId))) return;
    const state = await getState(user.id);
    const checklist = spaceId ? await deriveChecklist(user.id, spaceId) : [];
    return { onboarding: state, checklist };
  });

  app.put('/users/onboarding', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const patch = patchSchema.parse(req.body);
    const onboarding = await patchState(user.id, patch);
    return { onboarding };
  });

  app.get<{ Params: { spaceId: string } }>('/spaces/:spaceId/onboarding/starters', async (req, reply) => {
    if (!(await requireSpace(req, reply, req.params.spaceId, 'editor', 'onboarding'))) return;
    return { starters, taskSamples };
  });

  /** Seed persona-shaped starter content into a space. Idempotent per user. */
  app.post<{ Params: { spaceId: string } }>('/spaces/:spaceId/onboarding/seed', async (req, reply) => {
    const spaceId = req.params.spaceId.toLowerCase();
    if (!(await requireSpace(req, reply, spaceId, 'editor', 'onboarding'))) return;
    const userId = req.user!.id;
    const choice = z.object({
      persona: z.enum(personas),
      openPage: z.number().int().min(0).max(2).optional(),
      sampleTasks: z.boolean().optional(),
    }).safeParse(req.body);
    if (!choice.success) return reply.code(400).send({ error: 'Choose a starter set and a page from its preview.' });
    const { persona, openPage, sampleTasks = false } = choice.data;
    if (sampleTasks && !(await requireSpace(req, reply, spaceId, 'editor', 'tasks'))) return;

    // Serialize a retry with the first request. The content and receipt either
    // commit together or both roll back before a second attempt can proceed.
    const client = await pool.connect();
    let result: { ids: string[]; sourceId?: string };
    try {
      await client.query('BEGIN');
      const query: typeof q = async (sql, params) => (await client.query(sql, params)).rows;
      const [row] = await query<{ onboarding: StoredState | null }>(
        'SELECT onboarding FROM users WHERE id = $1 FOR UPDATE', [userId]
      );
      const seeded = row.onboarding?.seededSpaces ?? [];
      if (seeded.some(id => id.toLowerCase() === spaceId)) {
        // Only return an existing page in the requested kit. Old receipts,
        // deleted pages and a different choice in another tab have no target.
        const prior = row.onboarding?.starterPages?.[spaceId];
        const id = prior?.persona === persona && !!prior.sampleTasks === sampleTasks && openPage !== undefined
          ? prior.ids[openPage] : undefined;
        const [page] = id ? await query<{ id: string }>(
          'SELECT id FROM pages WHERE space_id = $1 AND id = $2 AND deleted_at IS NULL AND NOT is_template',
          [spaceId, id]
        ) : [];
        await client.query('COMMIT');
        return { seeded: false, alreadySeeded: true, pageId: page?.id };
      }
      result = await writeStarter(spaceId, userId, persona, sampleTasks, query);
      await patchState(userId, {
        persona, seededSpaces: [...seeded, spaceId],
        starterPages: { ...row.onboarding?.starterPages, [spaceId]: { persona, ids: result.ids, ...(sampleTasks && { sampleTasks: true }) } },
      }, query);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    // The new source is visible to the indexer after commit. No model calls
    // during onboarding, even when the workspace already has a provider.
    if (result.sourceId) await ingestSource(result.sourceId, null, { skipAutoNotes: true });
    return { seeded: true, pageId: openPage === undefined ? undefined : result.ids[openPage] };
  });

  async function writeStarter(spaceId: string, userId: string, persona: Persona, sampleTasks: boolean, query: typeof q) {
    const { table, notebook } = starters[persona];
    const pages = starterPages(persona, sampleTasks);
    const ids: string[] = [];
    for (const { title, markdown } of pages) {
      const [page] = await query<{ id: string }>(
        `INSERT INTO pages (space_id, title, content, created_by, markdown) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [spaceId, title, JSON.stringify(mdToDoc(markdown)), userId, markdown]
      );
      ids.push(page.id);
    }
    // Resolve links in both directions once all three pages exist.
    for (const [i, page] of pages.entries()) await syncLinks(ids[i], spaceId, page.markdown, query);

    if (table) {
      const schema = table.columns.map(({ name, type, options }) => ({
        id: crypto.randomUUID(), name, type,
        ...(options && { config: { options: options.map(value => ({ value, color: 'slate' })) } }),
      }));
      const [db] = await query<{ id: string }>(
        'INSERT INTO databases (space_id, name, schema) VALUES ($1, $2, $3) RETURNING id',
        [spaceId, table.name, JSON.stringify(schema)]
      );
      for (const [sort, row] of table.rows.entries()) {
        const [page] = await query<{ id: string }>(
          `INSERT INTO pages (space_id, title, created_by, sort_order) VALUES ($1, $2, $3, $4) RETURNING id`,
          [spaceId, row.Name, userId, sort]
        );
        const values = Object.fromEntries(schema.map(column => [column.id, row[column.name]]));
        await query('INSERT INTO db_rows (database_id, page_id, cells, sort_order) VALUES ($1, $2, $3, $4)',
          [db.id, page.id, JSON.stringify(values), sort]);
      }
    }

    if (!notebook) return { ids };
    const [nb] = await query<{ id: string }>(
      'INSERT INTO notebooks (space_id, title) VALUES ($1, $2) RETURNING id', [spaceId, notebook.title]
    );
    const [source] = await query<{ id: string }>(
      `INSERT INTO sources (notebook_id, kind, name, size_bytes, text_content, status)
       VALUES ($1, 'text', $2, $3, $4, 'pending') RETURNING id`,
      [nb.id, notebook.title, Buffer.byteLength(notebook.text), notebook.text]
    );
    return { ids, sourceId: source.id };
  }
}
