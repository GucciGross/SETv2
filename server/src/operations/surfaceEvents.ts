import type { PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { actor, allowed, hash, fail, id, operation, type Ctx } from './core.js';
import { pool } from '../db.js';
import type { Actor } from '../mcp/actor.js';
import { activeSpaceSql } from '../lib/cloud-access.js';
import { resultContract } from './contract.js';
import { issueState, observationState } from './surfaceReferences.js';
import { openSecret, sealSecret } from '../spaces/memorySecrets.js';

export async function recordSurfaceChange(
  db: PoolClient,
  space: string,
  kind: 'issue' | 'canvas' | 'observation',
  resource: string,
  origin: string | undefined,
  operation: 'create' | 'edit' | 'delete',
  eventId = randomUUID() as string,
) {
  await db.query(
    `WITH head AS (
    INSERT INTO connector_heads(space_id,tick) VALUES($1,1)
    ON CONFLICT (space_id) DO UPDATE SET tick=connector_heads.tick+1 RETURNING tick
  ) INSERT INTO connector_events(space_id,tick,event_id,kind,resource_id,operation,origin)
    SELECT $1,tick,$2,$3,$4,$5,$6 FROM head`,
    [space, eventId, kind, resource, operation, origin],
  );
}

const tick = z.string().regex(/^\d{1,19}$/);
const cursor = z.object({ after: tick, through: tick, state: z.string().optional() }).strict();
const event = z
  .object({
    eventId: id,
    resourceId: id,
    operation: z.enum(['create', 'edit', 'delete', 'rename', 'restore', 'replace', 'merge', 'undo']),
  })
  .strict();
export const streams = z.enum(['issues', 'notes', 'canvas', 'observations']);
export const streamReads = {
  issues: 'read_issue',
  notes: 'read_private_note',
  canvas: 'read_canvas',
  observations: 'recall_observations',
} as const;

export function readDependencies(name: string, args: unknown) {
  if (name === 'apply_canvas_patch') return ['read_canvas', 'preview_canvas_patch'];
  if (['list_canvas_versions', 'read_canvas_version', 'preview_canvas_patch'].includes(name))
    return ['read_canvas'];
  if (name === 'sync_surface_changes') {
    const stream = streams.safeParse((args as { stream?: unknown })?.stream);
    return stream.success ? [streamReads[stream.data]] : [];
  }
  if (['update_issue', 'submit_issue', 'comment_issue'].includes(name)) return ['read_issue'];
  if (name === 'find_issue_sources') {
    const kind = (args as { kind?: string })?.kind;
    return [kind === 'activity' ? 'h5p_list_activities' : kind === 'canvas' ? 'read_canvas' : 'read_page'];
  }
  return undefined;
}

export const syncSurfaces = resultContract(
  operation(
    'sync_surface_changes',
    'Resume changes to a single work surface',
    'read',
    {
      stream: streams,
      cursor: z.string().min(1).max(1024).optional(),
      limit: z.number().int().min(1).max(100).default(50),
    },
    async (input, c) => {
      const a = actor(c);
      if (!a?.apiId && !a?.tokenId)
        fail('Use an authorized installation with read access to this surface.', 403);
      const result = await replayForInstallation(c, input, a);
      return result;
    },
    'Read committed change IDs for one stream. Also grant its read tool. Recheck each item and deduplicate eventId. On refresh, reload current source status even if events is empty. Then persist cursor. On access change discard the cached view and restart.',
  ),
  z.object({ events: z.array(event), more: z.boolean(), refresh: z.boolean(), cursor: z.string() }).strict(),
);

async function replayForInstallation(
  c: Ctx,
  input: { stream: z.infer<typeof streams>; cursor?: string; limit: number },
  a: Actor,
) {
  const db = await pool.connect();
  try {
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const {
      rows: [current],
    } = await db.query(
      `SELECT a.policy,a.allowed_tools,a.review_tools,a.api_tools
      FROM workspace_agents a JOIN memberships m USING(space_id,user_id) JOIN users u ON u.id=m.user_id
      WHERE a.space_id=$1 AND a.user_id=$2 AND a.id=$3 AND a.revoked_at IS NULL AND m.role=$4
      AND ` +
        activeSpaceSql('m.space_id') +
        ` AND (m.role='owner' OR coalesce((m.access_rules->>$7::text)::boolean,true))
      AND CASE WHEN $5::uuid IS NOT NULL THEN a.api_id=$5 AND a.api_expires_at>now()
        AND a.api_session_version=u.session_version AND 'tools:call'=ANY(a.api_scopes)
        AND NOT EXISTS(SELECT 1 FROM revoked_sessions r WHERE r.session_id=a.api_session AND r.expires_at>now())
      ELSE EXISTS(SELECT 1 FROM mcp_tokens t WHERE t.agent_id=a.id AND t.id=$6 AND t.status='active'
        AND 'mcp:read'=ANY(string_to_array(t.scope,' '))) END`,
      [c.spaceId, c.userId, a.id, c.role, a.apiId, a.tokenId, a.apiId ? 'contentApi' : 'mcpUse'],
    );
    const read = streamReads[input.stream];
    if (
      !current ||
      ![read, 'sync_surface_changes'].every(
        (name) => allowed(current, name, true) && (!a.apiId || current.api_tools.includes(name)),
      )
    )
      fail('Connection is no longer active.', 403);
    if (
      input.stream === 'canvas' &&
      !(
        await db.query(
          `SELECT 1 FROM settings WHERE space_id=$1
      AND data @> '{"surfaces":{"canvas":true}}'`,
          [c.spaceId],
        )
      ).rowCount
    )
      fail('Canvas is disabled.', 403);
    const can = (name: string) =>
      allowed(current, name, true) && (!a.apiId || current.api_tools.includes(name));
    const memory = input.stream === 'observations';
    const pages = memory && can('read_page');
    const ids =
      input.stream === 'notes' || (memory && can('read_private_note'))
        ? (
            await db.query(
              `SELECT n.page_id FROM note_access g
      JOIN memory_link_pages n USING(link_id,source_key) JOIN memory_links l ON l.id=n.link_id
      WHERE l.space_id=$1 AND l.user_id=$2 AND g.agent_id=$3 AND l.mode='notes' AND NOT (n.note_details->>'archived')::boolean
      ORDER BY n.page_id`,
              [c.spaceId, c.userId, a.id],
            )
          ).rows.map((row) => row.page_id)
        : null;
    const binding = hash([c.spaceId, c.userId, c.role, a.id, input.stream, ids, pages]);
    let after = '0',
      through = '0',
      previous: string | undefined;
    if (input.cursor) {
      try {
        ({
          after,
          through,
          state: previous,
        } = cursor.parse(openSecret('surface-cursor', binding, input.cursor)));
      } catch {
        fail('Cursor or access changed. Clear this local view and start again.', 409);
      }
    }
    const head =
      (await db.query('SELECT tick FROM connector_heads WHERE space_id=$1', [c.spaceId])).rows[0]?.tick ?? '0';
    if (BigInt(through) > BigInt(head)) fail('Workspace restored. Rebuild your local view.', 409);
    const until = after === through ? head : through;
    const kind = { issues: 'issue', canvas: 'canvas', notes: 'memory', observations: 'observation' }[
      input.stream
    ];
    const { rows } = await db.query(
      `SELECT tick,event_id AS "eventId",resource_id AS "resourceId",operation
      FROM connector_events WHERE space_id=$1 AND kind=$2 AND tick>$3 AND tick<=$4
        AND CASE WHEN $2='observation' THEN EXISTS(SELECT 1 FROM observations o WHERE o.space_id=$1 AND o.id=resource_id
          AND (o.scope='workspace' OR (o.scope='agent' AND o.agent_id=$7 AND o.custodian=$8))
          AND ((o.source_kind='page' AND $9) OR (o.source_kind='note' AND o.source_id=ANY($5::uuid[]))))
        ELSE ($5::uuid[] IS NULL OR resource_id=ANY($5)) END ORDER BY tick LIMIT $6`,
      [c.spaceId, kind, after, until, ids, input.limit + 1, a.id, c.userId, pages],
    );
    const state = memory
      ? await observationState(db, c.spaceId, c.userId, a.id, pages, ids !== null)
      : input.stream === 'issues'
        ? await issueState(db, c.spaceId)
        : undefined;
    const more = rows.length > input.limit;
    if (more) rows.pop();
    await db.query('COMMIT');
    return {
      events: rows.map(({ tick, ...data }) => data),
      more,
      refresh: !!input.cursor && state !== previous,
      cursor: sealSecret('surface-cursor', binding, {
        after: more ? rows.at(-1)!.tick : until,
        through: until,
        state,
      }),
    };
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
}
