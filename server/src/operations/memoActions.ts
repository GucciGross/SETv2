import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { savePrivateDraft, saveSchema } from '../learning/drafts.js';
import { mdToDoc } from '../lib/markdown.js';
import { getSurfaces } from '../surfaces.js';
import { fail, type Ctx } from './core.js';
import { memoLimit, memoTasks, spokenSop } from './memoText.js';
import { proposeSop } from './sop.js';

export const memoKind = z.enum(['page', 'notebook', 'course', 'sop', 'update_sop']);
type Kind = z.infer<typeof memoKind>;
export const choices = z.array(z.object({
  taskIndex: z.number().int().min(0).max(memoLimit - 1),
  kind: memoKind,
}).strict()).max(10).describe('Opt in per task. Pass its zero-based position in tasks and the exact action kind returned by preview_voice_memo.');
type Action = { kind: Kind; title: string; wording?: string; reviewOnly?: true };
type Selection = Action & { taskIndex: number };
export type Receipt = Pick<Selection, 'taskIndex' | 'kind'> & {
  id: string; url: string; status: 'created' | 'needs_review';
};

const create = /^(?:create|make|write|build|prepare|draft|add|set up)\s+(?:(?:a|an|new|a new|the)\s+)?(notebook|page|sop|procedure|(?:training )?course|training|learning path)(?:\s+(?:called|named|titled|on|about|for|covering)\s+|\s*:\s*|\s+)(.+)$/i;
const update = /^(?:update|revise|edit|change)\s+(?:the\s+)?(.+?\b(?:SOP|procedure)|(?:SOP|procedure)\s+.+?)\s+to\s+(?:add|include)\s*:?\s+(.+)$/i;

function title(input: string) {
  return input.trim().replace(/[.!?]$/, '').replace(/^["“](.+)["”]$/, '$1').trim();
}

// Only literal requests can name a new SET object. No links, identities,
// destinations, grants or arbitrary tool names are inferred from speech.
export function memoAction(text: string): Action | undefined {
  const spoken = spokenSop(text);
  if (spoken) return { kind: 'update_sop', ...spoken, reviewOnly: true };
  if (/[\r\n]|:\/\/|www\.|@|(?:^|\s)(?:if|unless|except|instead|but|then|without|never|do not|don['’]t)\b|[;]|[.?!]\s|\band (?:send|delete|publish|share|assign|run|pay|invite|create|add)\b/i.test(text)) return;
  const change = update.exec(text);
  if (change) {
    const name = title(change[1]);
    if (!name || name.length > 160 || !change[2].trim()) return;
    return { kind: 'update_sop', title: name, wording: change[2].trim() };
  }
  const match = create.exec(text);
  if (!match) return;
  const [head, ...body] = match[2].split(/:\s+/);
  const name = title(head);
  if (!name || name.length > 160 || /^(?:called|on|for|named|titled|about|it|this|that|covering)$/i.test(name)) return;
  const noun = match[1].toLowerCase();
  const kind = noun === 'page' || noun === 'notebook' ? noun
    : noun === 'sop' || noun === 'procedure' ? 'sop' : 'course';
  const wording = body.join(': ').trim();
  return { kind, title: name, ...(wording && { wording }) };
}

const needsPaths = (action: Action) => !['page', 'notebook'].includes(action.kind);
// A later correction can invalidate any earlier request. Don't guess which
// task "that" refers to or let a non-interactive import act on it.
const correction = /\b(?:hold off|scratch that|disregard (?:it|that|the|my)|on second thought|change of plan|never mind|nevermind|cancel (?:it|that|the|my)|(?:do not|don['’]t|stop) (?:create|make|write|start|update|add|send|publish|run|do|build|draft|prepare|set up|proceed|change|edit|revise|creating|writing|building|updating))\b/i;
function correctionAt(transcript: string) {
  return transcript.split('\n').findIndex(line => correction.test(line)) + 1;
}

export function checkMemoReview(transcript: string, actions: Selection[], reviewed: boolean) {
  if (reviewed || !actions.length) return;
  const line = correctionAt(transcript);
  if (line) fail('Possible correction on line ' + line + '. Review the memo in SET before running actions.', 400);
  if (actions.some(a => a.reviewOnly)) fail('Review the suggested SOP wording in SET before running this action.', 400);
}

export async function previewMemo(transcript: string, space: string) {
  const { tasks, skipped } = memoTasks(transcript);
  const correctionLine = correctionAt(transcript);
  const actions = tasks.map(t => memoAction(t.text));
  const enabled = !actions.some(a => a && needsPaths(a)) || (await getSurfaces(space)).paths;
  return { skipped, ...(correctionLine && { correctionLine }), tasks: tasks.map((task, i) => {
    const a = actions[i];
    return a ? { ...task, action: { ...a, ...(correctionLine && { reviewOnly: true }), available: enabled || !needsPaths(a) } } : task;
  }) };
}

export function selectActions(tasks: string[], selected: z.infer<typeof choices>): Selection[] {
  const used = new Set<string>();
  return selected.map(({ taskIndex, kind }) => {
    const a = memoAction(tasks[taskIndex] ?? '');
    if (!a || a.kind !== kind) fail('This task changed. Preview it again or keep it as a task.', 400);
    const key = kind + ':' + a.title.toLowerCase();
    if (used.has(key)) fail('Select one action per title.', 400);
    used.add(key);
    return { ...a, taskIndex };
  }).sort((a, b) => a.taskIndex - b.taskIndex);
}

export async function performActions(db: PoolClient, c: Ctx, actions: Selection[],
  memo: { sourceId: string; link: string; tags: string[]; title: string }) {
  const base = '/app/space/' + c.spaceId;
  const items: Receipt[] = [];
  if (actions.some(needsPaths) && !(await db.query(
    `SELECT 1 FROM settings WHERE space_id=$1 AND data @> '{"surfaces":{"paths":true}}' FOR SHARE`,
    [c.spaceId])).rowCount) fail('Enable Learning Paths or keep the request as a task.');
  for (const { kind, title, taskIndex, wording } of actions) {
    const id = randomUUID();
    if (kind === 'update_sop') {
      const { rows } = await db.query(`SELECT g.id,g.release_id,g.markdown FROM guidance_pages g
        JOIN procedure_guidance h ON h.page_id=g.id AND h.space_id=g.space_id
        WHERE g.space_id=$1 AND NOT g.superseded AND lower(g.title)=lower($2) LIMIT 2`, [c.spaceId, title]);
      if (rows.length !== 1) fail('Use the exact name of one approved SOP or keep the request as a task.');
      const current = rows[0];
      const next = await proposeSop(db, c, { requestId: id, sourceId: memo.sourceId, pageId: current.id,
        releaseId: current.release_id, markdown: current.markdown.trimEnd() + '\n\n' + wording,
        reason: 'From ' + memo.title });
      items.push({ kind, taskIndex, id: next.suggestionId, url: next.reviewUrl, status: 'needs_review' });
    } else if (kind === 'notebook') {
      await db.query('INSERT INTO notebooks(id,space_id,title,description) VALUES($1,$2,$3,$4)',
        [id, c.spaceId, title, wording ?? '']);
      items.push({ kind, taskIndex, id, url: base + '/notebook/' + id, status: 'created' });
    } else if (kind === 'page') {
      const markdown = (wording ? wording + '\n\n' : '') + '[Read transcript](' + memo.link + ')';
      await db.query(`INSERT INTO pages(id,space_id,title,markdown,content,created_by,tags)
        VALUES ($1,$2,$3,$4,$5,$6,$7)`, [id, c.spaceId, title, markdown, JSON.stringify(mdToDoc(markdown)), c.userId, memo.tags]);
      items.push({ kind, taskIndex, id, url: base + '/page/' + id, status: 'created' });
    } else {
      const data = saveSchema.parse({ title, description: '', revision: false,
        lessons: [{ title, markdown: wording ?? '', note: 'Source: ' + memo.title }],
        warnings: wording ? [] : ['Add the lesson text before publishing. The recording only supplied a title.'] });
      if (!await savePrivateDraft(c.spaceId, c.userId, id, data, db)) fail('Draft changed. Try again.');
      items.push({ kind, taskIndex, id, url: base + '/paths?draft=' + id, status: 'needs_review' });
    }
  }
  return items;
}
