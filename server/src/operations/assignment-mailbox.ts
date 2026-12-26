import { z } from 'zod';
import { one } from '../db.js';
import { config } from '../config.js';
import { watchCounts } from './watch-counts.js';
import { watchUsage } from './watch-usage.js';
import { watchAccessSql } from './result-watches.js';
import { canWatch, watchPlan, type WatchSource, type WatchAccess } from './watch-plan.js';

export const filters = z.enum(['all', 'unread', 'attention', 'active', 'saved', 'watching', 'stopped']);

// Only the sponsoring member's own assignments. The named connection history
// can also include installations without an OAuth client.
export const personalAssignment = `w.space_id=$1 AND w.sponsor=$2 AND w.recipient=$2 AND w.creator IS NULL
  AND w.kind='handoff' AND a.space_id=w.space_id AND a.user_id=w.sponsor AND a.revoked_at IS NULL`;
export const mailboxWhere = `${personalAssignment} AND ($3::uuid IS NULL AND a.client_id IS NOT NULL OR w.agent=$3)
  AND ($5::uuid IS NULL OR w.request_id=$5)`;
export const mailboxFrom = `FROM agent_work w JOIN workspace_agents a ON a.id=w.agent
  LEFT JOIN mcp_clients c ON c.client_id=a.client_id
  LEFT JOIN agent_work_marks m ON m.work_id=w.id
  LEFT JOIN agent_portraits ap ON ap.agent_id=a.id AND ap.user_id=a.user_id AND ap.space_id=a.space_id
  LEFT JOIN agent_result_watches f ON f.root_id=coalesce(w.watch_root,w.id)
    AND f.space_id=w.space_id AND f.agent=a.id AND f.user_id=w.sponsor`;
const stopped = "(w.background_run AND w.state='pending')";
const reply = `(w.state IN ('completed','declined') OR ${stopped})`;
export const unread = `(${reply} AND w.version>coalesce(m.seen_version,0))`;
const live = "w.state IN ('pending','accepted','running')";
const overdue = `(${live} AND w.due_at IS NOT NULL AND w.due_at<now())`;
const attention = `(w.state='declined' OR ${stopped} OR ${overdue})`;
const agentName = "coalesce(a.label,c.client_name,'SET agent')";
export const summaryColumns = `w.id, w.summary, w.state, w.version, w.due_at AS "dueAt", w.request_id AS "requestId",
  w.updated_at AS "updatedAt", a.id AS "agentId", ${agentName} AS "agentName",
  ap.appearance AS "agentLook", a.client_id='set-background' AS native, w.background_run AS "backgroundRun",
  coalesce(f.enabled AND f.latest_id=w.id,false) AS watching, w.watch_root IS NOT NULL AS "watchUpdate",
  coalesce(NOT f.enabled AND f.latest_id=w.id,false) AS "watchStopped",
  coalesce(m.saved,false) AS saved, ${unread} AS unread,
  ${overdue} AS overdue, ${attention} AS attention`;

// Link straight to a single unread update. Never put titles, instructions,
// source ids or response text in the global notification feed.
export async function unreadAgentUpdates(spaceId: string, userId: string) {
  return one<{ unread: number; requestId: string | null }>(
    `SELECT count(*)::int AS unread,
       CASE WHEN count(*)=1 THEN min(w.request_id::text) END AS "requestId"
     ${mailboxFrom} WHERE ${personalAssignment} AND a.client_id IS NOT NULL AND ${unread}`,
    [spaceId, userId]);
}

type ListOptions = {
  id?: string; requestId?: string; forAgent?: string; offset: number; limit: number;
  filter: z.infer<typeof filters>; query?: string; preview?: boolean; home?: boolean;
};

// Project only Home pins or this page of Watching in the same snapshot.
// Recheck the live grant before projecting a summary, even between checks.
type WatchRow = WatchAccess & {
  detail: WatchSource & { watchDiff?: unknown }; signature: string; id: string; requestId: string;
  summary: string; agentName: string; agentLook: unknown; updatedAt: string; unread: boolean;
};
const summaries = (home: boolean) => `(SELECT jsonb_agg(p ORDER BY p.home_pinned_at DESC,p.id)
  FROM (
    SELECT ${watchAccessSql},f.signature,f.home_pinned_at,w.detail,w.id,w.request_id AS "requestId",
      w.summary,${agentName} AS "agentName",ap.appearance AS "agentLook",w.updated_at AS "updatedAt",${unread} AS unread
    ${mailboxFrom} WHERE ${personalAssignment} AND a.client_id IS NOT NULL
      AND w.background_run AND w.state='completed'
      AND ${home ? 'f.home_pinned_at IS NOT NULL' : 'w.watch_root IS NOT NULL AND w.id IN (SELECT id FROM page)'}
      AND f.enabled AND f.latest_id=w.id AND f.pickup_id=a.pickup_id
  ) p) AS summaries,`;

function visibleWatches(rows: WatchRow[]) {
  return rows.flatMap(row => {
    const plan = watchPlan(row.detail);
    if (!plan || plan.signature !== row.signature || !canWatch(row, plan)) return [];
    const { id, requestId, summary, agentName, agentLook, updatedAt, unread } = row;
    const changes = row.detail.watchDiff ? watchCounts(plan.result, row.detail.watchDiff) : undefined;
    return [{ id, requestId, summary, agentName, agentLook, updatedAt, unread, tool: plan.shortcut, ...(changes && { changes }) }];
  });
}

export const watchPin = `CASE WHEN f.enabled AND f.latest_id=w.id AND a.pickup_id=f.pickup_id
  THEN jsonb_build_object('version',f.home_revision,'pinned',f.home_pinned_at IS NOT NULL) END`;

// Only the dedicated Watching list needs these fields. Never return a
// signature, a search term, a source ID or the watch's private results.
const watchControls = `, CASE WHEN f.enabled AND f.latest_id=w.id AND a.pickup_id=f.pickup_id
  THEN jsonb_build_object('generation',f.generation,'pickupId',f.pickup_id,'checkedAt',f.checked_at,'home',${watchPin},
    'kind',CASE w.detail#>>'{results,tool}'
      WHEN 'watch_sources' THEN 'sources' WHEN 'find_passages' THEN 'search'
      WHEN 'prepare_my_tasks' THEN 'brief' WHEN 'list_my_tasks' THEN 'priorities' WHEN 'get_next_learning_step' THEN 'lesson'
    END) END AS "watchControl"`;

// Scope the list to the member's connection even when it has no matches.
// A disconnected, foreign or API-only ID cannot broaden the Inbox.
const selectedAgent = `(SELECT jsonb_build_object('id',a.id,'name',${agentName},
    'look',ap.appearance,'native',a.client_id='set-background',
    'usage',CASE WHEN a.pickup_mode='set' AND a.pickup_id IS NOT NULL THEN ${watchUsage} END)
  FROM workspace_agents a LEFT JOIN mcp_clients c ON c.client_id=a.client_id
    LEFT JOIN agent_portraits ap ON ap.agent_id=a.id AND ap.user_id=a.user_id AND ap.space_id=a.space_id
  WHERE a.id=$9 AND a.space_id=$1 AND a.user_id=$2 AND a.client_id IS NOT NULL AND a.revoked_at IS NULL)`;

// Only summaries and counts cross this boundary. Even search cannot match
// private instructions, replies or source text. Counts share the same snapshot.
export async function listAssignments(spaceId: string, userId: string, options: ListOptions) {
  const { id, requestId, forAgent, offset, limit, filter, query } = options;
  const controls = filter === 'watching' && !options.preview && !requestId && !id ? watchControls : '';
  const includePins = options.home && options.preview && !id && !forAgent && !offset && !query && !requestId && filter === 'all';
  const includeUpdates = !!controls && config.mcpEnabled;
  const result = await one<{ items: { id: string }[]; counts: Record<string, number>; agent?: object | null; summaries?: WatchRow[] }>(
    `WITH mailbox AS (
       SELECT ${summaryColumns}${controls}, (${live} AND NOT ${attention}) AS active, w.created_at
       ${mailboxFrom} WHERE ${mailboxWhere}
         AND ($9::uuid IS NULL OR w.agent=$9)
         AND ($7::text IS NULL OR strpos(lower(w.summary),lower($7))>0 OR strpos(lower(${agentName}),lower($7))>0
              OR strpos(lower(ap.appearance->>'name'),lower($7))>0)
     ), page AS (
       SELECT * FROM mailbox WHERE $8='all' OR ($8='unread' AND unread) OR ($8='attention' AND attention)
         OR ($8='active' AND active) OR ($8='saved' AND saved) OR ($8='watching' AND watching)
         OR ($8='stopped' AND "watchStopped")
       ORDER BY ${id ? 'created_at' : '"updatedAt"'} DESC, id DESC LIMIT $6 OFFSET $4
     )
     SELECT ${includePins || includeUpdates ? summaries(!!includePins) : ''} ${forAgent ? selectedAgent + ' AS agent,' : ''}
       json_build_object('all',count(*),'unread',count(*) FILTER (WHERE unread),
         'attention',count(*) FILTER (WHERE attention),'active',count(*) FILTER (WHERE active),
         'saved',count(*) FILTER (WHERE saved),
         'watching',count(*) FILTER (WHERE watching),
         'stopped',count(*) FILTER (WHERE "watchStopped")) AS counts,
       (SELECT coalesce(jsonb_agg(to_jsonb(p)-'active'-'created_at'
         ORDER BY ${id ? 'created_at' : '"updatedAt"'} DESC, id DESC),'[]') FROM page p) AS items
     FROM mailbox`,
    [spaceId, userId, id ?? null, offset, requestId ?? null, limit + 1, query ?? null, filter, forAgent ?? null]);
  const { counts, items, agent } = result!;
  const visible = visibleWatches(result!.summaries ?? []);
  const page = items.slice(0, limit);
  if (includeUpdates) {
    for (const item of page) {
      const changes = visible.find(w => w.id === item.id)?.changes;
      if (changes) Object.assign(item, { changes });
    }
  }
  return { counts, items: page, more: items.length > limit, ...(forAgent && { agent }),
    ...(includePins && { pins: visible }) };
}

// A delayed receipt acknowledges only the version the member opened. The
// independent upserts preserve a save in another tab and never claim a job.
export async function markAssignment(spaceId: string, userId: string, workId: string, version: number, saved?: boolean) {
  const row = await one<{ saved: boolean; seen_version: number }>(
    `INSERT INTO agent_work_marks (work_id,seen_version,saved)
     SELECT w.id,CASE WHEN $5::boolean IS NULL THEN w.version ELSE 0 END,coalesce($5,false)
     FROM agent_work w JOIN workspace_agents a ON a.id=w.agent
     WHERE ${personalAssignment} AND a.client_id IS NOT NULL AND w.id=$3 AND w.version=$4
       AND ($5 IS NOT NULL OR ${reply})
     ON CONFLICT (work_id) DO UPDATE SET
       seen_version=greatest(agent_work_marks.seen_version,excluded.seen_version),
       saved=coalesce($5,agent_work_marks.saved)
     RETURNING saved,seen_version`, [spaceId, userId, workId, version, saved ?? null]);
  return row && { saved: row.saved, seen: row.seen_version === version };
}

// A watch can be restarted from an older reply. Use completion order, not
// the current head, link ancestry, client time or the latest server clock.
// A root result is an assignment in its own right and has no watch_root.
const earlierUpdates = `SELECT prior.id, prior.version
  FROM agent_work prior
  LEFT JOIN agent_work_marks m ON m.work_id=prior.id
  WHERE prior.watch_root=w.watch_root AND prior.agent=w.agent AND prior.id<>w.id
    AND prior.space_id=w.space_id AND prior.sponsor=w.sponsor AND prior.recipient=w.sponsor
    AND prior.creator IS NULL AND prior.kind='handoff' AND prior.background_run AND prior.state='completed'
    AND prior.version>coalesce(m.seen_version,0)
    AND EXISTS (SELECT 1 FROM agent_events e WHERE e.work_id=prior.id AND e.action='completed'
      AND e.id < (SELECT id FROM agent_events WHERE work_id=w.id AND action='completed' ORDER BY id LIMIT 1))`;

export const earlierUnread = `CASE WHEN w.watch_root IS NOT NULL
  THEN (SELECT count(*)::int FROM (${earlierUpdates}) earlier) END`;

export async function markEarlierUpdates(spaceId: string, userId: string, workId: string, version: number) {
  return one<{ marked: number }>(`
    WITH opened AS (
      SELECT w.id,w.watch_root,w.space_id,w.sponsor,w.agent
      FROM agent_work w JOIN workspace_agents a ON a.id=w.agent
      WHERE ${personalAssignment} AND a.client_id IS NOT NULL AND w.id=$3 AND w.version=$4
        AND w.watch_root IS NOT NULL AND w.background_run AND w.state='completed'
    ), receipts AS (
      INSERT INTO agent_work_marks(work_id,seen_version)
      SELECT earlier.id,earlier.version FROM opened w CROSS JOIN LATERAL (${earlierUpdates}) earlier
      ORDER BY earlier.id
      ON CONFLICT(work_id) DO UPDATE SET seen_version=excluded.seen_version
        WHERE agent_work_marks.seen_version<excluded.seen_version
      RETURNING work_id
    )
    SELECT count(*)::int AS marked FROM receipts HAVING EXISTS(SELECT 1 FROM opened)`,
    [spaceId, userId, workId, version]);
}
