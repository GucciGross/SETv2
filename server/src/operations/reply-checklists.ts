import { z } from 'zod';
import { one, q } from '../db.js';
import { notebookKey, questionLinks, questionTools, type Ref } from '../mcp/question-sources.js';
import { personalAssignment } from './assignment-mailbox.js';
import { shortcuts } from './background-access.js';
import { allowed, fail, version } from './core.js';
import { acceptsMcpWork } from './pickup.js';
import { replySteps } from './reply-steps.js';

const stamp = { version, revision: z.number().int().min(0).max(2147483646) };
export const editChecklist = z.union([
  z.object({ ...stamp, listed: z.boolean() }).strict(),
  z.object({ ...stamp, index: z.number().int().min(0).max(19), checked: z.boolean() }).strict(),
]);

type Progress = { listed: boolean; checked: number[]; revision: number };
type Reply = Parameters<typeof acceptsMcpWork>[0] & {
  grants?: string[]; instructions: string; state: string; reply: string | null; results?: { tool: string };
  searchIn?: string; sourceWatch?: boolean; refs?: Ref[]; versions?: Record<string, string>;
  progress?: Progress;
};
const fresh: Progress = { listed: false, checked: [], revision: 0 };

// Only the signed-in member's opened reply receives its steps. No checklist
// state enters prompts, assignment history tools, API exports or model input.
export function checklistFor(row: Reply, links?: Awaited<ReturnType<typeof questionLinks>>) {
  if (row.state !== 'completed' || row.searchIn || row.sourceWatch ||
      (row.results && row.results.tool !== 'source_quotes') || Object.values<string>(shortcuts).includes(row.instructions)) return;
  const steps = replySteps(row.reply);
  if (!steps) return;
  const canUse = row.grants?.some(scope => acceptsMcpWork(row, scope)) &&
    questionTools(row.refs ?? []).every(t => allowed(row, t, true));
  const current = !row.refs || (links?.length === row.refs.length &&
    links.every(link => !('unavailable' in link) && !('changed' in link && link.changed)) &&
    row.refs.every(r => r.kind !== 'notebook' || row.versions?.[notebookKey(r.id)]));
  const blocked = !canUse ? 'access' : !current ? 'source' : undefined;
  if (blocked && !row.progress?.listed) return;
  return { ...(row.progress ?? fresh), steps, ...(blocked && { blocked }) };
}

export const progressFields = `CASE WHEN progress.work_id IS NOT NULL THEN json_build_object(
  'listed',progress.listed,'checked',progress.checked,'revision',progress.revision) END AS progress`;
export const progressJoin = `LEFT JOIN agent_reply_checklists progress ON progress.work_id=w.id AND progress.version=w.version
  AND progress.space_id=w.space_id AND progress.user_id=w.sponsor`;

export async function listChecklists(space: string, user: string, offset: number,
  scope: 'agents' | 'pages' | 'both' = 'agents') {
  const rows = await q(
    `SELECT ref, page, summary, total, done, changed FROM (
       SELECT w.request_id AS ref, false AS page, w.summary, c.total, cardinality(c.checked) AS done,
              false AS changed, c.updated_at
         FROM agent_reply_checklists c JOIN agent_work w ON w.id=c.work_id AND w.version=c.version
         JOIN workspace_agents a ON a.id=w.agent
        WHERE $4 AND ${personalAssignment} AND a.client_id IS NOT NULL AND w.state='completed'
          AND c.space_id=$1 AND c.user_id=$2 AND c.listed
       UNION ALL
       SELECT p.id, true, p.title, c.total, cardinality(c.checked), c.version<>p.history_id, c.updated_at
         FROM page_checklists c JOIN pages p ON p.id=c.page_id AND p.space_id=c.space_id
         JOIN guidance_pages g ON g.id=p.id AND g.space_id=p.space_id
        WHERE $5 AND c.space_id=$1 AND c.user_id=$2 AND c.listed
          AND NOT p.is_template AND g.release_id IS NULL AND NOT g.superseded
     ) lists ORDER BY (done=total AND NOT changed), updated_at DESC, ref LIMIT 6 OFFSET $3`,
    [space, user, offset, scope !== 'pages', scope !== 'agents']);
  return { items: rows.slice(0, 5).map(({ page, ref, changed, ...summary }) =>
    page ? { pageId: ref, ...summary, ...(changed && { changed: true }) } : { requestId: ref, ...summary }),
    more: rows.length > 5 };
}

export async function changeChecklist(space: string, user: string, work: string, edit: z.infer<typeof editChecklist>) {
  const ids = [space, user, work, edit.version];
  const changed = () => fail('The checklist changed. Refresh the reply.', 409);
  // Conditional writes serialize tabs. A lost response can be confirmed by
  // reading the same desired state, never by flipping a checkbox twice.
  for (let attempt = 0; attempt < 2; attempt++) {
    const row = await one<Reply>(
      `SELECT w.state, w.detail->>'instructions' AS instructions, w.detail->'results' AS results,
          w.detail->>'searchIn' AS "searchIn", w.detail ? 'sourceWatch' AS "sourceWatch",
          w.detail->'questionSources' AS refs, w.detail->'questionVersions' AS versions, ${progressFields},
          (SELECT e.note FROM agent_events e WHERE e.space_id=w.space_id AND e.work_id=w.id AND e.agent=a.id
            AND e.action='completed' AND e.note IS NOT NULL ORDER BY e.id DESC LIMIT 1) AS reply,
          (SELECT array_agg(t.scope) FROM agent_assignment_grants t WHERE t.agent_id=a.id AND t.user_id=a.user_id
            AND t.space_id=a.space_id AND (t.expires_at IS NULL OR t.expires_at>now())) AS grants,
          a.policy, a.allowed_tools, a.review_tools
         FROM agent_work w JOIN workspace_agents a ON a.id=w.agent ${progressJoin}
         WHERE ${personalAssignment} AND a.client_id IS NOT NULL AND w.id=$3 AND w.version=$4`, ids);
    if (!row) return changed();
    const links = row.refs ? await questionLinks(space, row.refs, row.versions ?? null) : undefined;
    const current = checklistFor(row, links);
    if (!current) return changed();
    const { steps, checked, listed, revision } = current;
    const hiding = 'listed' in edit && !edit.listed;
    if (current.blocked && !hiding) return changed();
    if ('index' in edit && (!listed || edit.index >= steps.length)) return changed();
    if ('listed' in edit ? listed === edit.listed : checked.includes(edit.index) === edit.checked) return current;
    if (attempt || edit.revision !== revision) return changed();
    const next = 'listed' in edit ? { listed: edit.listed, checked } : {
      listed, checked: edit.checked ? [...checked, edit.index].sort((a,b) => a - b) : checked.filter(i => i !== edit.index),
    };
    const saved = revision === 0
      ? await one<Progress>(
          `INSERT INTO agent_reply_checklists(space_id,user_id,work_id,version,total) VALUES($1,$2,$3,$4,$5)
           ON CONFLICT DO NOTHING RETURNING listed, checked, revision`, [...ids, steps.length])
      : await one<Progress>(
          `UPDATE agent_reply_checklists SET listed=$6, checked=$7, revision=revision+1, updated_at=now()
           WHERE space_id=$1 AND user_id=$2 AND work_id=$3 AND version=$4 AND revision=$5
           RETURNING listed, checked, revision`, [...ids, revision, next.listed, next.checked]);
    if (saved) return { ...saved, steps };
  }
  return changed();
}
