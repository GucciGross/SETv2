import { z } from 'zod';
import { isDeepStrictEqual } from 'node:util';
import { fail, id, version } from '../operations/core.js';
import { validText } from '../notes/model.js';
import { tagList } from '../spaces/tags.js';
import { conflictingKeys } from '../pages/reconcile.js';

const label = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\x00-\x1f\x7f]+$/);
export const message = z.string().trim().min(1).max(6000).pipe(validText(6000));
export const state = z.enum(['backlog', 'active', 'blocked', 'review', 'done']);
export const assignee = z.object({ kind: z.enum(['person', 'agent']), id }).strict();
export const source = z
  .object({
    kind: z.enum(['page', 'canvas', 'activity']),
    id,
    revision: z.string().regex(/^[a-f0-9]{32}$/),
    releaseId: id.nullable(),
    task: z.number().int().min(0).max(99999999).optional(),
  })
  .strict()
  .refine((s) => s.kind === 'page' || (!s.releaseId && s.task === undefined));
export type Source = z.output<typeof source>;
const refs = z
  .array(source)
  .max(8)
  .refine((list) => new Set(list.map((s) => [s.kind, s.id, s.task].join('/'))).size === list.length);
const date = z.string().date().nullable();
export const input = {
  title: label(180),
  description: validText(12000),
  project: label(100).nullable(),
  milestone: label(100).nullable(),
  priority: z.enum(['none', 'low', 'normal', 'high', 'urgent']),
  due: date,
  labels: tagList,
  blockers: z
    .array(id)
    .max(24)
    .refine((ids) => new Set(ids).size === ids.length),
  sources: refs,
  assignee: assignee.nullable(),
  state,
};
export const createFields = z.object(input).partial().required({ title: true }).strict();
export const patchFields = z
  .object(input)
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0);
export const outcome = z
  .object({
    summary: message,
    evidence: refs,
    userId: id,
    agentId: id.nullable(),
    submittedAt: z.string().datetime(),
    decision: z.enum(['accepted', 'rejected']).nullable(),
    reason: z.string().nullable(),
  })
  .strict();
export const document = z.object({ ...input, outcome: outcome.nullable() }).strict();
export type Issue = z.output<typeof document>;
export const receipt = z
  .object({
    eventId: id,
    issueId: id,
    version,
    requestId: id,
    userId: id,
    agentId: id.nullable(),
    createdAt: z.string().datetime(),
    action: z.enum(['created', 'edited', 'commented', 'submitted', 'accepted', 'rejected']),
    changes: document.partial(),
    message: z.string(),
  })
  .strict();
export type Event = z.output<typeof receipt>;

export const command = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('created'), requestId: id, fields: createFields }),
  z.object({ kind: z.literal('edited'), requestId: id, issueId: id, version, changes: patchFields }),
  z.object({ kind: z.literal('handed_off'), requestId: id, issueId: id, version, assignee }),
  z.object({ kind: z.literal('commented'), requestId: id, issueId: id, message }),
  z.object({
    kind: z.literal('submitted'),
    requestId: id,
    issueId: id,
    version,
    summary: message,
    evidence: refs,
  }),
  z.object({
    kind: z.literal('decision'),
    requestId: id,
    issueId: id,
    version,
    decision: z.enum(['accept', 'reject']),
    reason: message,
  }),
]);
export type Command = z.output<typeof command>;
export const empty = (): Issue => ({
  title: '',
  description: '',
  project: null,
  milestone: null,
  priority: 'normal',
  due: null,
  labels: [],
  blockers: [],
  sources: [],
  assignee: null,
  state: 'backlog',
  outcome: null,
});

export function revise(original: Issue, live: Issue, changes: Partial<Issue>, agent: boolean) {
  if (agent && changes.assignee !== undefined) fail('A member must assign work.', 403);
  if (changes.state === 'review') fail('Submit an outcome to request review.', 400);
  if (live.state === 'review' || original.state === 'review')
    fail('Review the submitted result before editing this issue.');
  if (live.state === 'done' && (agent || changes.state !== 'active'))
    fail('Reopen this issue to make changes.');
  if (
    changes.state === 'done' &&
    (agent || live.assignee?.kind === 'agent' || changes.assignee?.kind === 'agent')
  )
    fail('An agent result needs a member’s review.', 403);
  const conflicts = conflictingKeys(original, live, changes);
  if (conflicts.length) fail('Compare your edits with the latest changes to ' + conflicts.join(', ') + '.');
  if (changes.state === 'done' && !isDeepStrictEqual(original, live))
    fail('Check the latest changes before completing this issue.');
  return { ...live, ...changes, ...(live.state === 'done' && { outcome: null }) };
}

export function differences(base: Issue, next: Issue) {
  return Object.fromEntries(
    (Object.keys(next) as (keyof Issue)[])
      .filter((k) => !isDeepStrictEqual(base[k], next[k]))
      .map((k) => [k, next[k]]),
  );
}
