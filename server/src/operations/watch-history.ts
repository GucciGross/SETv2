import { q } from '../db.js';
import { personalAssignment, unread } from './assignment-mailbox.js';
import { fail } from './core.js';
import { watchAccessSql } from './result-watches.js';
import { watchCounts } from './watch-counts.js';
import { canWatch, watchPlan, type WatchSource, type WatchAccess } from './watch-plan.js';

const pageSize = 4;
type Delivery = WatchAccess & {
  requestId: string; deliveredAt: Date; unread: boolean; initial: boolean;
  signature: string; detail: WatchSource & { watchDiff?: unknown };
};

// Read one private thread, including its original reply. Use completion
// order even when a member resumes from an old reply. The next page starts
// at a request ID in this same thread, so new arrivals cannot shift it.
export async function watchHistory(space: string, user: string, work: string, from?: string) {
  const rows = await q<Delivery>(`
    SELECT ${watchAccessSql}, f.signature, w.request_id AS "requestId", w.detail,
           w.updated_at AS "deliveredAt", w.id=f.root_id AS initial, ${unread} AS unread
      FROM agent_work focus
      JOIN agent_result_watches f ON f.root_id=coalesce(focus.watch_root, focus.id)
        AND f.space_id=focus.space_id AND f.agent=focus.agent AND f.user_id=focus.sponsor
      JOIN workspace_agents a ON a.id=f.agent
      JOIN agent_work w ON w.agent=f.agent AND (w.watch_root=f.root_id OR w.id=f.root_id)
      LEFT JOIN agent_work_marks m ON m.work_id=w.id
      JOIN LATERAL (
        SELECT id FROM agent_events WHERE work_id=w.id AND action='completed' ORDER BY id LIMIT 1
      ) delivered ON true
     WHERE ${personalAssignment} AND a.client_id IS NOT NULL AND w.background_run AND w.state='completed'
       AND focus.id=$3 AND focus.space_id=$1 AND focus.sponsor=$2 AND focus.recipient=$2
       AND focus.creator IS NULL AND focus.kind='handoff' AND focus.background_run AND focus.state='completed'
       AND ($4::uuid IS NULL OR delivered.id<=(
         SELECT e.id FROM agent_work edge JOIN agent_events e ON e.work_id=edge.id AND e.action='completed'
          WHERE edge.space_id=$1 AND edge.sponsor=$2 AND edge.agent=f.agent AND edge.request_id=$4
            AND coalesce(edge.watch_root,edge.id)=f.root_id ORDER BY e.id LIMIT 1))
     ORDER BY delivered.id DESC LIMIT ${pageSize + 1}`, [space, user, work, from]);
  if (!rows.length) fail('Watch history unavailable.', 404);

  // No titles, saved queries, source identifiers, prior text or settings.
  // Opening a linked reply still rechecks that reply's sources.
  const items = rows.map(row => {
    const plan = watchPlan(row.detail);
    if (!plan || plan.signature !== row.signature || !canWatch(row, plan))
      fail('Check agent access before viewing this history.', 403);
    const { requestId, deliveredAt, unread, initial } = row;
    return { requestId, deliveredAt, unread, initial,
      ...(!initial && { changes: watchCounts(plan.result, row.detail.watchDiff) }) };
  });
  return { items: items.slice(0, pageSize), next: items[pageSize]?.requestId };
}
