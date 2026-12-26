import type { PoolClient } from 'pg';
import { one } from '../db.js';
import { getRole } from '../lib/http.js';
import { questionLinks } from '../mcp/question-sources.js';
import { saveSchema } from '../drafts/content.js';
import { fail, tx } from './core.js';
import { passageText, readablePassages, resolvePassages } from './passages.js';
import { personalAssignment } from './assignment-mailbox.js';

// Personal assignments have one sender and one recipient, both the member.
// A grant to write drafts alone never grants access to a private assignment.
const personal = `${personalAssignment} AND a.client_id IS NOT NULL`;
const searchFields = `w.background_run AS "backgroundRun",w.detail->>'searchIn' AS "searchIn",
  w.detail->'results' AS results, a.policy,a.allowed_tools,a.review_tools`;

export async function replyOrigin(spaceId: string, userId: string, draftId: string) {
  const origin = await one<Parameters<typeof readablePassages>[0] & {
    request_id: string; refs: unknown; versions: Record<string, string> | null;
  }>(
    `SELECT w.request_id, ${searchFields}, w.detail->'questionSources' AS refs, w.detail->'questionVersions' AS versions
     FROM page_drafts d JOIN agent_work w ON w.id=d.reply_work_id
       JOIN workspace_agents a ON a.id=w.agent
     WHERE d.space_id=$1 AND d.author_id=$2 AND d.id=$3 AND d.content IS NOT NULL
       AND w.state='completed' AND ${personal}`, [spaceId, userId, draftId]);
  if (!origin?.request_id || !await getRole(userId, spaceId, 'mcpUse')) return;
  const results = readablePassages(origin);
  if (results) {
    const found = await resolvePassages(spaceId, [{ id: draftId, results }]);
    const replyLinks = found.get(draftId)?.hits.map(hit => {
      if ('unavailable' in hit) return hit;
      const { excerpt, locator, source, ...link } = hit;
      return { ...link, title: source ? hit.title + ' · ' + source : hit.title };
    });
    return { replyId: origin.request_id, replyLinks };
  }
  return { replyId: origin.request_id,
    replyLinks: origin.refs ? await questionLinks(spaceId, origin.refs, origin.versions) : undefined };
}

export function saveReplyDraft(spaceId: string, userId: string, workId: string, version: number, previous: string | null) {
  return tx(db => writeDraft(db, spaceId, userId, workId, version, previous));
}

// Finish the member’s one-time request inside the same transaction as the
// reply. A copy failure must never discard a paid reply or trigger a retry.
export async function copyRequestedReply(db: PoolClient, spaceId: string, userId: string, workId: string, version: number) {
  await db.query('SAVEPOINT copy_reply');
  try {
    const role = await getRole(userId, spaceId, 'drafts');
    if (role === 'editor' || role === 'owner') await writeDraft(db, spaceId, userId, workId, version, null);
  } catch {
    await db.query('ROLLBACK TO SAVEPOINT copy_reply');
  }
  await db.query('RELEASE SAVEPOINT copy_reply');
}

async function writeDraft(db: PoolClient, spaceId: string, userId: string, workId: string, version: number, previous: string | null) {
  // Lock the assignment before checking for an existing copy. Two tabs or
  // a lost response must open the same draft, even if it has since changed.
  const { rows: [work] } = await db.query(
    `SELECT w.state,w.version,w.summary,${searchFields},
        (SELECT e.note FROM agent_events e WHERE e.space_id=w.space_id AND e.work_id=w.id
           AND e.agent=a.id AND e.action='completed' ORDER BY e.id DESC LIMIT 1) AS reply
     FROM agent_work w JOIN workspace_agents a ON a.id=w.agent
     WHERE w.id=$3 AND ${personal} FOR UPDATE OF w FOR SHARE OF a`,
    [spaceId, userId, workId]);
  if (!work) fail('Assignment not found.', 404);
  if (work.state !== 'completed' || work.version !== version || !work.reply?.trim())
    fail('Open the completed reply before creating a draft.');
  const { rows: [prior] } = await db.query(
    `SELECT id, content IS NOT NULL AS active FROM page_drafts
     WHERE space_id=$1 AND author_id=$2 AND reply_work_id=$3 FOR UPDATE`, [spaceId, userId, workId]);
  if (prior?.active) return { id: prior.id };
  if ((prior?.id ?? null) !== previous) fail('Draft discarded. Refresh the assignment to start a new copy.');
  if (prior) {
    await db.query(`UPDATE page_drafts SET reply_work_id=NULL
      WHERE space_id=$1 AND author_id=$2 AND reply_work_id=$3`, [spaceId, userId, workId]);
  }
  if (work.backgroundRun && work.results?.tool === 'prepare_my_tasks')
    fail('Open your current task brief in the Inbox.', 400);
  let text = work.reply;
  if (work.searchIn) {
    const results = readablePassages(work);
    if (!results) fail('Check the agent’s search permissions.', 403);
    const found = (await resolvePassages(spaceId, [{ id: workId, results }], db)).get(workId);
    if (!found?.hits.some(hit => !('unavailable' in hit))) fail('No current passages. Run the search again.');
    text = passageText(found);
  }
  // Store the original text only. Never follow links or send a reply to a provider.
  const title = work.summary.trim().slice(0, 160).replace(/[\uD800-\uDBFF]$/, '').trimEnd();
  const content = saveSchema.omit({ version: true }).parse({ title, text, sources: [] });
  const { rows: [draft] } = await db.query<{ id: string }>(
    `INSERT INTO page_drafts (space_id,author_id,id,reply_work_id,content)
     VALUES ($1,$2,gen_random_uuid(),$3,$4::jsonb) RETURNING id`, [spaceId, userId, workId, JSON.stringify(content)]);
  return draft;
}
