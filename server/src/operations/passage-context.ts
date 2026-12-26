import { one } from '../db.js';
import { personalAssignment } from './assignment-mailbox.js';
import { fail } from './core.js';
import { readContext, readablePassages } from './passages.js';
import { briefResult, permitsBrief, resolvePriorities } from './priorities.js';
import { readableQuotes } from './source-quotes.js';
import { permitsPickup } from './pickup.js';

type Row = Parameters<typeof readablePassages>[0] & { version: number; refs?: unknown; state: string; grants: string[] | null };

export async function currentReply(space: string, user: string, work: string, version: number) {
  const assignment = await one<Row>(
    `SELECT w.version, w.state, w.detail->'questionSources' AS refs, w.background_run AS "backgroundRun", w.detail->>'searchIn' AS "searchIn",
      w.detail->'results' AS results, a.policy, a.allowed_tools, a.review_tools,
      (SELECT array_agg(g.scope) FROM agent_assignment_grants g WHERE g.agent_id=a.id AND g.user_id=a.user_id
        AND g.space_id=a.space_id AND (g.expires_at IS NULL OR g.expires_at>now())) AS grants
     FROM agent_work w JOIN workspace_agents a ON a.id=w.agent
     WHERE ${personalAssignment} AND w.id=$3 AND a.client_id IS NOT NULL AND w.background_run AND w.state='completed'`,
    [space, user, work]);
  if (!assignment) fail('Reply unavailable.', 404);
  if (assignment.version !== version) fail('The reply changed. Refresh the assignment.', 409);
  if (!assignment.grants?.some(scope => permitsPickup(assignment, scope)))
    fail('Check the agent’s access to these sources.', 403);
  return assignment;
}

export async function passageContext(space: string, user: string, work: string, version: number, index: number) {
  const assignment = await currentReply(space, user, work, version);
  const brief = briefResult.safeParse(assignment.results).data;
  const result = readablePassages(assignment) ?? readableQuotes(assignment);
  if (brief) {
    if (!permitsBrief(assignment)) fail('Check the agent’s access to these sources.', 403);
    const current = (await resolvePriorities(space, user, [{ id: work, results: brief }])).get(work);
    if (!current?.priorities[index]) fail('Your priorities changed. Request a new brief.', 409);
  } else if (!result) fail('Check the agent’s access to these sources.', 403);
  const ref = brief ? brief.references[index] : result?.hits[index];
  if (!ref) fail('Passage unavailable.', 404);
  const context = await readContext(space, ref);
  if (!context) fail('The source changed or is unavailable. Run the search again.', 409);
  return ref.kind === 'page' && ref.revision.startsWith('/')
    ? { ...context, pageRevision: ref.revision.slice(1) }
    : context;
}
