import { one, q } from '../db.js';
import { runDelegated } from '../lib/delegation.js';
import { getSurfaces } from '../surfaces.js';
import { acknowledge, readEdition } from '../learning/editions.js';
import { hasGrant } from '../spaces/permissions.js';
import { allowEdit } from '../spaces/resource-rules.js';
import { fail, hash, type Ctx } from './core.js';
import { decide, inbox } from './work.js';
import { view } from './cards.js';

// Only the server constructs actions. Slack echoes a position in a specific
// delivered version. Never take a resource ID, user, route or method from input.
type Lesson = { screen: 'lesson'; path: string; edition?: string; index: number; part: number };
type Screen =
  | { screen: 'home' | 'closed' }
  | { screen: 'docs' | 'paths' | 'quizzes' | 'reviews'; offset: number }
  | { screen: 'doc' | 'edit'; id: string; part: number }
  | { screen: 'review'; id: string }
  | Lesson
  | { screen: 'quiz'; id: string; index: number; offset: number };
type Choice =
  | Screen
  | { screen: 'save'; id: string; part: number; revision: string }
  | { screen: 'done'; lesson: Lesson; pageId: string; revision: string }
  | { screen: 'decide'; id: string; version: number; decision: 'approve' | 'reject' }
  | { screen: 'start'; deck: string }
  | { screen: 'answer'; id: string; index: number; option?: number; prior: string }
  | { screen: 'submit'; id: string; prior: string };
type Session = {
  kind: 'workspace';
  expires: number;
  session: number;
  position: Screen;
  choices?: Choice[];
  notice?: string;
};
type Bound = { id: string; channel: string };
type Delivery = { id: string; version: number; data: Session };
const home: Screen = { screen: 'home' };
const literal = (text: string) => ({ type: 'plain_text', text: text || '—', emoji: false });
const short = (s: string, n: number) =>
  s.length > n ? s.slice(0, n - 1).replace(/[\uD800-\uDBFF]$/, '') + '…' : s;
function chunks(text: string) {
  const parts: string[] = [];
  for (let start = 0; start < text.length; ) {
    let end = start + 2200;
    if (/[\uD800-\uDBFF]/.test(text[end - 1] ?? '')) end--;
    parts.push(text.slice(start, end));
    start = end;
  }
  return parts.length ? parts : [''];
}
const batch = 6;

export async function openWorkspace(c: Ctx) {
  const binding = await one('SELECT id,channel FROM slack_bindings WHERE space_id=$1 AND user_id=$2', [
    c.spaceId,
    c.userId,
  ]);
  if (!binding?.channel.startsWith('D')) fail('Connect your personal Hermes DM first.', 403);
  const user = await one('SELECT session_version FROM users WHERE id=$1', [c.userId]);
  const data: Session = {
    kind: 'workspace',
    expires: Date.now() + 8 * 3600000,
    session: user.session_version,
    position: home,
  };
  const saved = await one(
    `INSERT INTO slack_cards(binding,request_id,digest,data)
 VALUES($1,$1,'workspace',$2) ON CONFLICT(binding,request_id) DO UPDATE
 SET data=excluded.data,version=slack_cards.version+1,lease=NULL,lease_until=NULL
 WHERE slack_cards.digest='workspace' AND (slack_cards.lease_until IS NULL OR slack_cards.lease_until<now())
 RETURNING id,version`,
    [binding.id, JSON.stringify(data)],
  );
  return saved ? { queued: true } : fail('Wait for the current update to finish.');
}

async function active(c: Ctx, b: Bound, data: Session) {
  return (
    b.channel.startsWith('D') &&
    data.expires > Date.now() &&
    (await hasGrant(c.spaceId, c.userId, 'slackWorkspace')) &&
    !!(await one('SELECT 1 FROM users WHERE id=$1 AND session_version=$2', [c.userId, data.session]))
  );
}

// These requests pass through the same workspace, surface, collection and
// resource checks as SET. This function is private to the handlers below.
async function call(c: Ctx, method: 'GET' | 'POST' | 'PATCH', pattern: string, id: string, payload?: object) {
  const user = await one('SELECT id,email,name FROM users WHERE id=$1', [c.userId]);
  const route = '/api' + pattern;
  const url =
    route.replace(':id', id).replace(':spaceId', c.spaceId) +
    (method === 'PATCH' && pattern === '/pages/:id' ? '?markdownOnly=1' : '');
  // Fastify's inject is lazy. Await it inside the scoped identity.
  const r = await runDelegated(
    { user, spaceId: c.spaceId, method, route },
    async () => await c.server!.inject({ method, url, payload }),
  );
  if (r.statusCode >= 300) fail('Refresh the workspace and check permissions.');
  return r.json();
}
const page = async (c: Ctx, id: string) => (await call(c, 'GET', '/pages/:id', id)).page;
const canEdit = async (c: Ctx, id: string) =>
  c.role !== 'viewer' &&
  (await hasGrant(c.spaceId, c.userId, 'pages')) &&
  (await allowEdit(c.spaceId, c.userId, 'pages', id, true));
async function lesson(c: Ctx, p: Lesson) {
  if (!(await getSurfaces(c.spaceId)).paths) fail('Learning paths disabled.', 403);
  if (p.edition) {
    const { edition } = await readEdition(c, p.path, p.edition);
    if (edition.procedureState) fail('Open My Tasks in SET for the current procedure.');
    const item = edition.snapshot.lessons[p.index];
    if (!edition.assignment || !item) fail('Assignment unavailable.');
    return {
      title: edition.snapshot.title + ' · Edition ' + edition.number,
      total: edition.snapshot.lessons.length,
      done: edition.receipts.some((r: { index: number }) => r.index === p.index),
      ...item,
      revision: p.edition,
    };
  }
  const { path, progress } = await call(c, 'GET', '/paths/:id', p.path);
  if (path.procedure) fail('Open My Tasks in SET for the current procedure.');
  const item = path.items[p.index];
  const doc = await page(c, item.pageId);
  if (doc.workingCopy || doc.superseded) fail('This page is not current guidance.');
  return {
    title: path.title,
    total: path.items.length,
    done: progress.some((r: any) => r.item_index === p.index && r.done),
    pageId: doc.id,
    markdown: doc.markdown,
    revision: doc.revision,
    note: item.note,
    lessonTitle: doc.title,
  };
}
async function attempt(c: Ctx, id: string) {
  const { attempt: a } = await call(c, 'GET', '/attempts/:id', id);
  if (a.user_id !== c.userId) fail('Wrong learner.', 403);
  return a;
}

async function perform(c: Ctx, a: Choice, input?: string): Promise<[Screen, string?]> {
  switch (a.screen) {
    case 'save': {
      if (!input?.trim() || !(await canEdit(c, a.id))) fail('Cannot save.');
      const doc = await page(c, a.id);
      if (doc.revision !== a.revision) fail('Document changed.');
      const parts = chunks(doc.markdown);
      parts[a.part] = input;
      await call(c, 'PATCH', '/pages/:id', a.id, { markdown: parts.join(''), revision: a.revision });
      return [{ screen: 'doc', id: a.id, part: a.part }, 'Saved your changes.'];
    }
    case 'done': {
      const l = a.lesson,
        current = await lesson(c, l);
      if (current.pageId !== a.pageId || current.revision !== a.revision) fail('Lesson changed.');
      if (l.edition) await acknowledge(c, l.path, l.edition, l.index);
      else
        await call(c, 'POST', '/paths/:id/progress', l.path, {
          itemIndex: l.index,
          pageId: a.pageId,
          done: true,
        });
      return [
        l.index + 1 < current.total ? { ...l, index: l.index + 1, part: 0 } : { screen: 'paths', offset: 0 },
        'Lesson completed.',
      ];
    }
    case 'start': {
      const { attempts } = await call(c, 'GET', '/decks/:id', a.deck);
      const active = attempts.find((t: any) => t.status === 'in_progress');
      const quiz = active ?? (await call(c, 'POST', '/decks/:id/attempts', a.deck, {})).attempt;
      return [{ screen: 'quiz', id: quiz.id, index: 0, offset: 0 }];
    }
    case 'answer':
    case 'submit': {
      const quiz = await attempt(c, a.id);
      if (quiz.status !== 'in_progress' || a.prior !== hash(quiz.answers)) fail('Answers changed.');
      if (a.screen === 'submit') {
        await call(c, 'POST', '/attempts/:id/submit', a.id, {});
        return [{ screen: 'quiz', id: a.id, index: 0, offset: 0 }];
      }
      const answer = a.option ?? input?.trim();
      if (answer === undefined || answer === '') fail('Enter an answer.');
      await call(c, 'PATCH', '/attempts/:id', a.id, { answers: { ...quiz.answers, [a.index]: answer } });
      return [
        { screen: 'quiz', id: a.id, index: Math.min(a.index + 1, quiz.items.length - 1), offset: 0 },
        'Answer saved.',
      ];
    }
    case 'decide': {
      if (c.role !== 'owner') fail('Owner required.', 403);
      const v = await view(c, { kind: 'work', id: a.id });
      if (v.work?.version !== a.version || !v.work.buttons.includes(a.decision))
        fail('Refresh the work item.');
      const result = await decide(c, { id: a.id, version: a.version, decision: a.decision });
      return [{ screen: 'reviews', offset: 0 }, 'Request ' + result.state + '.'];
    }
    default:
      return [a];
  }
}

export async function workspaceClick(
  c: Ctx,
  b: Bound,
  e: { id: string; version: number; ts: string; choice: number; input?: string },
) {
  const row = await one(
    `SELECT data FROM slack_cards WHERE id=$1 AND binding=$2 AND message_ts=$3 AND version=$4 AND sent=version AND digest='workspace'`,
    [e.id, b.id, e.ts, e.version],
  );
  const data: Session = row?.data;
  const choice = data?.choices?.[e.choice];
  if (!choice || !(await active(c, b, data))) fail('Refresh your Slack workspace.');
  // Claim before a side effect. If the process stops here, polling recovers
  // the home screen after the lease, without repeating a save or submission.
  const reset: Session = {
    ...data,
    position: home,
    choices: [],
    notice: 'Refresh and check the last action before trying again.',
  };
  const claimed = await one(
    `UPDATE slack_cards SET version=version+1, data=$4,lease=gen_random_uuid(),lease_until=now()+interval '90 seconds'
 WHERE id=$1 AND binding=$2 AND version=$3 AND sent=version RETURNING lease`,
    [e.id, b.id, e.version, JSON.stringify(reset)],
  );
  if (!claimed) fail('Already handled.');
  try {
    [reset.position, reset.notice] = await perform(c, choice, e.input);
  } catch {
    reset.notice =
      'Could not complete this action. Check the current version, access and any deadline before retrying.';
  }
  await q('UPDATE slack_cards SET data=$3,lease=NULL,lease_until=NULL WHERE id=$1 AND lease=$2', [
    e.id,
    claimed.lease,
    JSON.stringify(reset),
  ]);
  return { queued: true };
}

// No document text, quiz keys or typed answers are stored in slack_cards.
export async function workspaceBlocks(c: Ctx, row: Delivery, position: Screen, notice?: string) {
  const blocks: unknown[] = [],
    choices: Choice[] = [];
  let title = 'SET workspace';
  const say = (s: string) => blocks.push({ type: 'section', text: literal(short(s, 2900)) });
  const field = (label: string, initial: string) =>
    blocks.push({
      type: 'input',
      block_id: 'set_input_' + row.version,
      label: literal(label),
      element: {
        type: 'plain_text_input',
        action_id: 'set_text',
        multiline: true,
        max_length: 2400,
        ...(initial ? { initial_value: initial } : {}),
      },
    });
  const buttons = (...items: [string, Choice, string?][]) => {
    const elements = items.map(([label, action, confirm], i) => {
      const value = [row.id, row.version, choices.length].join(':');
      choices.push(action);
      return {
        type: 'button',
        text: literal(short(label, 72)),
        action_id: 'set_workspace_' + i,
        value,
        ...(confirm
          ? {
              confirm: {
                title: literal(short(label, 72)),
                text: literal(confirm),
                confirm: literal('Confirm'),
                deny: literal('Cancel'),
              },
            }
          : {}),
      };
    });
    if (elements.length) blocks.push({ type: 'actions', elements });
  };
  function list(items: { label: string; target: Choice }[], offset: number, at: (n: number) => Choice) {
    if (!items.length) say('Nothing here yet.');
    for (const item of items.slice(offset, offset + batch)) buttons([item.label, item.target]);
    if (offset > 0) buttons(['Previous results', at(offset - batch)]);
    if (offset + batch < items.length) buttons(['More results', at(offset + batch)]);
  }
  function read(text: string, part: number, at: (n: number) => Choice) {
    const parts = chunks(text);
    if (parts.length > 1) say('Section ' + (part + 1) + ' of ' + parts.length);
    say(parts[part] || 'Empty page');
    if (part > 0) buttons(['Previous section', at(part - 1)]);
    if (part + 1 < parts.length) buttons(['Next section', at(part + 1)]);
    return part === parts.length - 1;
  }
  if (notice) say(notice);
  const p = position;
  switch (p.screen) {
    case 'closed':
      say('This session has ended. Send a fresh workspace card from SET to continue.');
      break;
    case 'home': {
      const space = await one('SELECT name FROM spaces WHERE id=$1', [c.spaceId]);
      title = 'SET · ' + space.name;
      say('Choose what to work on in this private conversation.');
      if ((await getSurfaces(c.spaceId)).paths) buttons(['Learning paths', { screen: 'paths', offset: 0 }]);
      buttons(['Quizzes', { screen: 'quizzes', offset: 0 }], ['Documents', { screen: 'docs', offset: 0 }]);
      if (c.role === 'owner') buttons(['Review requests', { screen: 'reviews', offset: 0 }]);
      break;
    }
    case 'docs': {
      title = 'Documents';
      const docs = await q(
        'SELECT id,title FROM pages WHERE space_id=$1 AND deleted_at IS NULL AND NOT is_template ORDER BY updated_at DESC,id LIMIT $2 OFFSET $3',
        [c.spaceId, batch + 1, p.offset],
      );
      for (const d of docs.slice(0, batch))
        buttons([d.title || 'Untitled', { screen: 'doc', id: d.id, part: 0 }]);
      if (!docs.length) say('No more documents.');
      if (p.offset) buttons(['Previous documents', { ...p, offset: p.offset - batch }]);
      if (docs.length > batch) buttons(['More documents', { ...p, offset: p.offset + batch }]);
      break;
    }
    case 'edit':
    case 'doc': {
      const d = await page(c, p.id);
      title = d.title || 'Untitled';
      if (!d.revision) fail('Unavailable.');
      if (d.workingCopy || d.superseded) say('This is an authoring copy. Open SET for current guidance.');
      if (p.screen === 'edit') {
        if (!(await canEdit(c, p.id))) fail('Editing unavailable.', 403);
        field('Edit this section in Markdown', chunks(d.markdown)[p.part]);
        buttons(
          [
            'Save changes',
            { screen: 'save', id: d.id, part: p.part, revision: d.revision },
            'Save this section to the shared document?',
          ],
          ['Cancel', { ...p, screen: 'doc' }],
        );
      } else {
        read(d.markdown, p.part, (part) => ({ ...p, part }));
        if (await canEdit(c, p.id)) buttons(['Edit document', { ...p, screen: 'edit' }]);
        buttons(['All documents', { screen: 'docs', offset: 0 }]);
      }
      break;
    }
    case 'paths': {
      title = 'Learning paths';
      const { paths, editionAssignments = [] } = await call(c, 'GET', '/spaces/:spaceId/paths', '');
      const items = [
        ...editionAssignments.map((e: any) => ({
          label: e.done + '/' + e.total + ' · ' + e.title + ' · Edition ' + e.number,
          target: {
            screen: 'lesson',
            path: e.pathId,
            edition: e.editionId,
            index: e.nextIndex ?? 0,
            part: 0,
          },
        })),
        ...paths
          .filter((l: any) => l.items?.length)
          .map((l: any) => ({
            label: l.done_indices.length + '/' + l.items.length + ' · ' + l.title,
            target: {
              screen: 'lesson',
              path: l.id,
              index: Math.max(
                0,
                l.items.findIndex((_: any, i: number) => !l.done_indices.includes(i)),
              ),
              part: 0,
            },
          })),
      ];
      list(items, p.offset, (offset) => ({ ...p, offset }));
      break;
    }
    case 'lesson': {
      const l = await lesson(c, p);
      title = 'Lesson ' + (p.index + 1) + ' of ' + l.total + ' · ' + (l.lessonTitle || l.title);
      say((l.done ? 'Completed' : 'In progress') + (l.note ? ' · ' + l.note : ''));
      const last = read(l.markdown, p.part, (part) => ({ ...p, part }));
      if (last && !l.done)
        buttons([
          'Mark complete',
          { screen: 'done', lesson: p, pageId: l.pageId, revision: l.revision },
          'Record your completion for this lesson?',
        ]);
      if (p.index > 0) buttons(['Previous lesson', { ...p, index: p.index - 1, part: 0 }]);
      if (p.index + 1 < l.total) buttons(['Next lesson', { ...p, index: p.index + 1, part: 0 }]);
      buttons(['All paths', { screen: 'paths', offset: 0 }]);
      break;
    }
    case 'quizzes': {
      title = 'Quizzes';
      const { decks } = await call(c, 'GET', '/spaces/:spaceId/decks', '');
      list(
        decks
          .filter((d: any) => d.kind === 'quiz' && d.item_count > 0)
          .map((d: any) => ({
            label: d.title + ' · ' + d.item_count + ' questions',
            target: { screen: 'start', deck: d.id },
          })),
        p.offset,
        (offset) => ({ ...p, offset }),
      );
      say('Choose a quiz to resume it or start an attempt. Time and attempt limits apply.');
      break;
    }
    case 'quiz': {
      const a = await attempt(c, p.id);
      if (a.status !== 'in_progress') {
        title = 'Quiz · ' + a.status;
        say(
          a.status === 'graded'
            ? 'Score · ' + a.final_score + ' of ' + a.total_points
            : 'Submitted for grading.',
        );
        buttons(['All quizzes', { screen: 'quizzes', offset: 0 }]);
        break;
      }
      const item = a.items[p.index],
        prior = hash(a.answers),
        answer = a.answers?.[p.index];
      title = 'Question ' + (p.index + 1) + ' of ' + a.items.length;
      if (a.deadline) say('Due ' + a.deadline);
      const timedOut = a.deadline && Date.parse(a.deadline) < Date.now();
      if (!timedOut) {
        if (item.question.length > 2900) fail('Question too long.');
        say(item.question);
        const action = { screen: 'answer' as const, id: p.id, index: p.index, prior };
        if (item.type === 'open') {
          if ((answer?.length ?? 0) > 2400) fail('Answer too long.');
          field('Your answer', answer ?? '');
          buttons(['Save answer', action]);
        } else {
          list(
            item.options.map((option: string, i: number) => ({
              label: (answer === i ? '✓ ' : '') + (i + 1) + '. ' + option,
              target: { ...action, option: i },
            })),
            p.offset,
            (offset) => ({ ...p, offset }),
          );
          for (const [i, s] of item.options.entries())
            if (s.length > 65 && i >= p.offset && i < p.offset + batch) say(i + 1 + '. ' + s);
        }
        if (p.index) buttons(['Previous question', { ...p, index: p.index - 1, offset: 0 }]);
        if (p.index + 1 < a.items.length) buttons(['Next question', { ...p, index: p.index + 1, offset: 0 }]);
      } else say('Time is up. Submit the saved answers to finish.');
      const saved = Object.keys(a.answers ?? {}).length;
      say(saved + ' of ' + a.items.length + ' answers saved');
      buttons([
        'Submit quiz',
        { screen: 'submit', id: p.id, prior },
        'Submit ' + saved + ' saved answers? Unsaved text will not be included.',
      ]);
      break;
    }
    case 'reviews': {
      if (c.role !== 'owner') fail('Owner required.', 403);
      title = 'Review requests';
      const items = (await inbox(c)).filter((w) => w.kind === 'approval' && w.recipient === c.userId);
      list(
        items.map((w) => ({ label: w.summary, target: { screen: 'review' as const, id: w.id } })),
        p.offset,
        (offset) => ({ ...p, offset }),
      );
      break;
    }
    case 'review': {
      if (c.role !== 'owner') fail('Owner required.', 403);
      const card = await view(c, { kind: 'work', id: p.id });
      title = card.title;
      say(card.body);
      say(card.fields.join('\n'));
      for (const decision of ['approve', 'reject'] as const)
        if (card.work?.buttons.includes(decision))
          buttons([
            decision === 'approve' ? 'Approve' : 'Reject',
            { screen: 'decide', decision, id: p.id, version: card.work.version },
            'Confirm your decision on this exact version?',
          ]);
      buttons(['Inbox', { screen: 'reviews', offset: 0 }]);
      break;
    }
  }
  if (p.screen !== 'closed') {
    blocks.push({ type: 'divider' });
    if (p.screen === 'home') buttons(['End session', { screen: 'closed' }]);
    else buttons(['Workspace', home], ['End session', { screen: 'closed' }]);
  }
  blocks.unshift({ type: 'header', text: literal(short(title, 140)) });
  return { blocks, choices, text: 'SET workspace updated' };
}

export async function deliverWorkspace(c: Ctx, b: Bound, row: Delivery & { lease: string }) {
  const data = row.data;
  if (!(await active(c, b, data))) data.position = { screen: 'closed' };
  let card;
  try {
    card = await workspaceBlocks(c, row, data.position, data.notice);
  } catch {
    card = await workspaceBlocks(c, row, home, 'This item is unavailable. Check access or open it in SET.');
  }
  const { choices, ...payload } = card;
  if (
    !(await one('UPDATE slack_cards SET data=$4 WHERE id=$1 AND lease=$2 AND version=$3 RETURNING id', [
      row.id,
      row.lease,
      row.version,
      JSON.stringify({ ...data, choices }),
    ]))
  )
    fail('Refresh the workspace.');
  return payload;
}
