import { one, q } from '../db.js';
import { historyKey } from '../mcp/question-sources.js';
import { personalAssignment } from './assignment-mailbox.js';
import { fail } from './core.js';
import { watchAccessSql } from './result-watches.js';
import { canWatch, watchPlan, type WatchAccess, type WatchSource } from './watch-plan.js';

type Change = WatchAccess & {
  version: number; before: WatchSource; after: WatchSource;
  previousAt: Date; updatedAt: Date;
};
type PageText = { title: string; markdown: string };

// Both ends come from one member's watch history. The client cannot submit
// arbitrary pages, revisions, before text, or approved procedure snapshots.
export async function watchedSource(space: string, user: string, work: string, version: number, index: number) {
  const row = await one<Change>(
    `SELECT ${watchAccessSql}, w.version, w.detail AS after, old.detail AS before,
         w.created_at AS "updatedAt", old.created_at AS "previousAt"
       FROM agent_work w JOIN workspace_agents a ON a.id=w.agent
       JOIN agent_work old ON old.space_id=w.space_id AND old.sponsor=w.sponsor AND old.agent=w.agent
         AND coalesce(old.watch_root,old.id)=w.watch_root
         AND old.request_id=(w.detail#>>'{watchDiff,previousRequest}')::uuid
       WHERE ${personalAssignment} AND w.id=$3 AND w.state='completed' AND w.background_run
         AND old.state='completed' AND old.background_run AND old.creator IS NULL AND old.recipient=w.sponsor`,
    [space, user, work]);
  if (!row) fail('Update unavailable.', 404);
  if (row.version !== version) fail('Refresh the update and try again.', 409);
  const plan = watchPlan(row.after), previous = watchPlan(row.before);
  if (plan?.result.tool !== 'watch_sources' || previous?.result.tool !== 'watch_sources' ||
      plan.signature !== previous.signature) fail('Source comparison unavailable.', 404);
  if (!canWatch(row, plan)) fail('Check the agent’s access to these sources.', 403);

  const ref = plan.refs[index];
  const key = ref?.id.toLowerCase();
  const revisions = [previous.result.revisions[index], plan.result.revisions[index]];
  if (!ref || previous.refs[index]?.id.toLowerCase() !== key || previous.refs[index].kind !== ref.kind ||
      revisions[0] === revisions[1]) fail('Source change unavailable.', 404);
  return { row, ref, revisions };
}

export async function watchedPageChange(space: string, user: string, work: string, version: number, index: number) {
  const { row, ref, revisions } = await watchedSource(space, user, work, version, index);
  if (ref.kind !== 'page' || !revisions.every(r => r?.startsWith('/'))) fail('Page change unavailable.', 404);
  const key = ref.id.toLowerCase();
  const ids = [row.before, row.after].map(d => d.questionVersions?.[historyKey(key)]);
  if (!ids.every(Boolean)) fail('These versions are unavailable. Check page history.', 409);

  // A page predating revision history has its first snapshot on the next
  // edit's base. Match both stored text revisions, even after later edits.
  const pages = await q<PageText>(
    `SELECT image->>'title' AS title, image->>'markdown' AS markdown
     FROM guidance_pages g
     CROSS JOIN unnest($3::uuid[],$4::text[]) WITH ORDINALITY AS point(id,revision,position)
     CROSS JOIN LATERAL (SELECT coalesce(
       (SELECT result_snapshot FROM knowledge_revisions v WHERE v.id=point.id AND v.kind='page'
         AND v.space_id=g.space_id AND v.resource_id=g.id),
       (SELECT base_snapshot FROM knowledge_revisions v WHERE v.base_id=point.id AND v.kind='page'
         AND v.space_id=g.space_id AND v.resource_id=g.id ORDER BY seq LIMIT 1)) AS image) snapshot
     WHERE g.space_id=$1 AND g.id=$2 AND g.release_id IS NULL AND NOT g.is_template
       AND NOT g.superseded AND NOT g.working_copy AND image ? 'markdown' AND image ? 'title'
       AND '/'||md5(jsonb_build_array(image->>'title',image->>'markdown')::text)=point.revision
       AND octet_length(image->>'markdown')<=1048576
     ORDER BY point.position`, [space, key, ids, revisions]);
  if (pages.length !== 2) fail('These versions are unavailable. Check page history.', 409);
  return { before: { ...pages[0], at: row.previousAt }, after: { ...pages[1], at: row.updatedAt } };
}
