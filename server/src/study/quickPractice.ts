import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { config } from '../config.js';
import { one } from '../db.js';
import { ContentError } from '../learning/editions.js';
import { getRole, requireSpace } from '../lib/http.js';
import { human } from '../mcp/personal.js';
import { questionSources, sourceSnapshot } from '../mcp/question-sources.js';
import { fail, hash, version } from '../operations/core.js';
import { currentReply } from '../operations/passage-context.js';
import {
  findPassages, keywords, passageResult, practiceSelection, readablePassages,
  resolvePassages, selectionScope, type Passage,
} from '../operations/passages.js';
import { briefPassages, briefPractice, briefResult, currentBrief, permitsBrief, resolvePriorities } from '../operations/priorities.js';
import { sourceRound } from './sourceRound.js';

const selection = z.object({ sources: questionSources, topic: keywords.optional() }).strict();
const assignment = z.object({ workId: z.string().uuid(), version }).strict();
const myBrief = z.object({ brief: z.literal(true) }).strict();
const origin = z.union([
  myBrief,
  z.object({ sources: questionSources, passages: passageResult.optional() }).strict(),
  assignment.extend({ brief: z.literal(true).optional() }).strict(),
]);
const revision = z.number().int().min(0).max(2147483646);
const remaining = z.array(z.number().int().min(0).max(4)).min(1).max(5)
  .refine(items => new Set(items).size === items.length);
export const savePractice = z.union([
  z.object({ revision, remaining, from: z.union([selection, assignment, myBrief]),
    roundKey: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
  z.object({ revision: version, remaining }).strict(),
  z.object({ revision: version, remove: z.literal(true) }).strict(),
]);

type Save = z.infer<typeof savePractice>;
type Origin = z.infer<typeof origin>;
type Slot = { revision: number; receipt: string; origin: Origin | null; roundKey: string | null; remaining: number[] };
type Member = { space: string; user: string };

// Keep the original bookmark fingerprint. Exact notebook links add
// navigation metadata to existing cards, without changing their content.
function cardContent(cards: ReturnType<typeof sourceRound>) {
  return cards.map(({ source: { chunkId, ...source }, ...cue }) => ({ ...cue, source }));
}

export function replyRound(work: string, version: number, hits: Passage[]) {
  const practice = sourceRound(hits);
  return { practice, practiceKey: hash([work, version, cardContent(practice)]) };
}

async function passages(space: string, results: z.infer<typeof passageResult>) {
  const found = await resolvePassages(space, [{ id: 'practice', results }]);
  return found.get('practice')!.hits;
}

// A saved keyword search pins the matched positions. We never persist the
// keywords, copy source text into a second store or search again on resume.
async function build({ space, user }: Member, from: Origin | z.infer<typeof selection>) {
  if ('brief' in from && !('workId' in from)) {
    const { practice, practiceKey } = briefPractice(await currentBrief(space, user));
    return { cards: practice, roundKey: practiceKey, origin: from };
  }
  const role = config.mcpEnabled && await getRole(user, space, 'mcpUse');
  if ('workId' in from) {
    if (role !== 'editor' && role !== 'owner') fail('Agent access is unavailable.', 403);
    const item = await currentReply(space, user, from.workId, from.version);
    const results = readablePassages(item);
    const brief = briefResult.safeParse(item.results).data;
    const resolved = brief && permitsBrief(item)
      ? (await resolvePriorities(space, user, [{ id: from.workId, results: brief }])).get(from.workId) : undefined;
    const hits = results ? await passages(space, results)
      : resolved?.tool === 'prepare_my_tasks' ? briefPassages(resolved) : undefined;
    if (!hits) fail('Check the agent’s access to these sources.', 403);
    const { practice, practiceKey } = replyRound(from.workId, from.version, hits);
    return { cards: practice, roundKey: practiceKey, origin: brief ? { ...from, brief: true as const } : from };
  }

  if (!role && !await getRole(user, space, 'aiUse')) fail('Agent access is unavailable.', 403);
  const { sources } = from;
  const { revisions } = await sourceSnapshot(space, sources);
  if (revisions.some(value => !value)) fail('A source is unavailable. Check the selection and try again.');
  const results = 'topic' in from && from.topic
    ? (await findPassages(space, selectionScope(sources), from.topic, sources)).results
    : 'passages' in from ? from.passages : undefined;
  const hits = results ? await passages(space, results) : await practiceSelection(space, sources);
  const cards = sourceRound(hits);
  return { cards, roundKey: hash([sources, revisions, cardContent(cards)]), origin: { sources, passages: results } };
}

async function slot({ space, user }: Member) {
  return one<Slot>(
    `SELECT revision, receipt, origin, round_key AS "roundKey", remaining
     FROM saved_practice_rounds WHERE space_id=$1 AND user_id=$2`, [space, user]);
}

function summary(row: Pick<Slot, 'revision' | 'remaining' | 'origin'> | null) {
  return { revision: row?.revision ?? 0, left: row?.remaining.length ?? 0,
    ...(row?.origin && 'brief' in row.origin && row.origin.brief && { brief: true }) };
}

const conflict = 'Your saved round changed. Check My Tasks.';
const stale = 'A source changed. Start a new round from the current text.';

async function reopen(member: Member, row: Slot | null, expected: number) {
  if (!row?.origin || row.revision !== expected) fail(conflict, 412);
  const round = await build(member, origin.parse(row.origin));
  if (row.roundKey !== round.roundKey || row.remaining.some(i => !round.cards[i])) fail(stale);
  return round;
}

async function update(member: Member, input: Save) {
  const { space, user } = member;
  const { revision } = input;
  const queue = 'remaining' in input ? input.remaining : [];
  // Compare only the intended result. A lost successful response can be
  // retried, but a later save or removal always wins over a stale device.
  const receipt = hash([revision, 'from' in input ? input.roundKey : null, queue]);
  const current = await slot(member);
  if (current?.receipt === receipt) return summary(current);
  if (revision !== (current?.revision ?? 0)) fail(conflict, 412);
  let key: string | null = null;
  let source: Origin | null = null;
  if ('remaining' in input) {
    const round = 'from' in input ? await build(member, input.from) : await reopen(member, current, revision);
    if ('roundKey' in input && round.roundKey !== input.roundKey) fail(stale);
    if (queue.some(index => !round.cards[index])) fail('Choose cards in this round.', 400);
    key = round.roundKey;
    source = round.origin;
  }
  const values = [space, user, receipt, source, key, queue];
  const saved = current
    ? await one(`UPDATE saved_practice_rounds SET revision=revision+1, receipt=$3, origin=$4, round_key=$5, remaining=$6
        WHERE space_id=$1 AND user_id=$2 AND revision=$7 RETURNING revision`, [...values, revision])
    : await one(`INSERT INTO saved_practice_rounds(space_id,user_id,revision,receipt,origin,round_key,remaining)
        VALUES ($1,$2,1,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING revision`, values);
  if (saved) return summary({ revision: saved.revision, remaining: queue, origin: source });
  const latest = await slot(member);
  if (latest?.receipt === receipt) return summary(latest);
  fail(conflict, 412);
}

type Session = (member: Member, body: unknown) => Promise<unknown>;

function personal(action: Session) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    reply.header('Cache-Control', 'private, no-store');
    const { spaceId } = z.object({ spaceId: z.string().uuid() }).parse(req.params);
    if (!(await requireSpace(req, reply, spaceId))) return;
    if (!human(req)) return reply.code(403).send({ error: 'Use a personal session.' });
    try {
      return await action({ user: req.user!.id, space: spaceId }, req.body);
    } catch (error) {
      if (error instanceof ContentError) return reply.code(error.status).send({ error: error.message });
      throw error;
    }
  };
}

export function quickPracticeRoutes(app: FastifyInstance) {
  const base = '/spaces/:spaceId/mcp/practice';
  app.post(base, personal(async (member, body) => {
    const input = selection.safeParse(body);
    if (!input.success) fail('Choose one to five different sources. Use 2–120 characters for optional keywords.', 400);
    const { cards, roundKey } = await build(member, input.data);
    return { cards, roundKey };
  }));
  // An active member can still remove a bookmark after source or agent access ends.
  app.get(base + '/saved', personal(async member => summary(await slot(member))));
  app.put(base + '/saved', personal(async (member, body) => {
    const request = savePractice.safeParse(body);
    if (!request.success) fail('Check the cards and saved round.', 400);
    return update(member, request.data);
  }));
  app.post(base + '/resume', personal(async (member, body) => {
    const request = z.object({ revision: version }).strict().safeParse(body);
    if (!request.success) fail('Open the saved round from My Tasks.', 400);
    const row = await slot(member);
    const { cards } = await reopen(member, row, request.data.revision);
    return {
      cards, remaining: row!.remaining,
      sources: cards.map(({ source: { kind, id } }) => ({ kind, id })),
    };
  }));
}
