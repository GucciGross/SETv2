import { z } from 'zod';
import { id, offset, version } from '../operations/core.js';
import { validText } from '../notes/model.js';

const words = (n: number) =>
  validText(n)
    .transform((s) => s.trim())
    .refine((s) => !!s.length);
const date = z.string().datetime({ offset: true });
export const kind = z.enum(['fact', 'preference', 'decision', 'observation', 'task', 'insight', 'instruction']);
export const scope = z.enum(['personal', 'workspace', 'agent']);
export const origin = z.enum(['page', 'note']);
const project = words(100);
const source = { sourceKind: origin, sourceId: id };
const revision = validText(64).refine((s) => /^[0-9a-f-]{32,36}$/.test(s));
const claim = {
  kind,
  topic: words(140),
  statement: words(2000),
  project: project.nullable().default(null),
  evidence: words(1600).describe('Exact contiguous quote from the specified source revision.'),
  revision,
  releaseId: id.nullable(),
  observedAt: date.optional(),
  expiresAt: date.nullable().default(null),
};
export const record = z.strictObject({ ...claim, observedAt: date });
export const sourceInput = z.strictObject({ ...source });
export const retain = z.strictObject({
  requestId: id,
  ...source,
  scope: scope.default('personal'),
  agentId: id.optional(),
  ...claim,
});
export const identify = z.strictObject({ observationId: id, sourceKind: origin });
export const change = identify.extend({ version, requestId: id });
export const correct = change.extend(claim);
export const search = z.strictObject({
  scope: scope.default('personal'),
  agentId: id.optional(),
  sourceKind: origin.optional(),
  sourceId: id.optional(),
  kind: kind.optional(),
  project: project.optional(),
  query: validText(180).default(''),
  since: date.optional(),
  until: date.optional(),
  asOf: date.optional().describe('Only observations known by this time and still current.'),
  status: z.enum(['current', 'attention', 'all']).default('current'),
  offset,
  limit: z.number().int().min(1).max(50).default(25),
});
export const state = z.enum(['current', 'changed', 'expired', 'unavailable', 'disputed']);
const author = { userId: id, createdAt: date, recordedBy: id.nullable() };
export const result = z.strictObject({
  observationId: id,
  ...source,
  scope,
  agentId: id.nullable(),
  agentName: z.string().nullable(),
  sourceTitle: z.string().nullable(),
  url: z.string().nullable(),
  version,
  ...author,
  updatedAt: date,
  status: state,
  authority: z.enum(['approved_quote', 'member', 'agent', 'inference', 'withheld']),
  data: record.nullable(),
  why: z.array(z.string()),
  canEdit: z.boolean(),
  duplicates: z.number().int().nonnegative(),
  conflicts: z.number().int().nonnegative(),
});
export const receipt = z.strictObject({
  observationId: id,
  eventId: id,
  requestId: id,
  version,
  action: z.enum(['retained', 'corrected', 'forgotten']),
});
export const page = z.strictObject({ observations: z.array(result), nextOffset: z.number().nullable() });
export const inspection = z.strictObject({
  observation: result,
  history: z.array(
    z.strictObject({
      version,
      ...author,
      action: z.enum(['retained', 'corrected']),
      data: record,
      supersededBy: version.nullable(),
    }),
  ),
  nextOffset: z.number().nullable(),
});
export const evidence = z.strictObject({
  ...source,
  title: z.string(),
  markdown: z.string(),
  revision,
  releaseId: id.nullable(),
  url: z.string(),
});
export type Claim = z.output<typeof record>;
export type Search = z.output<typeof search>;
export type Result = z.output<typeof result>;
export type Command =
  | ({ action: 'retained' } & z.output<typeof retain>)
  | ({ action: 'corrected' } & z.output<typeof correct>)
  | ({ action: 'forgotten' } & z.output<typeof change>);

export function timeWindow(since?: string, until?: string) {
  return !(since && until && Date.parse(since) > Date.parse(until));
}

export function authority(
  data: Claim | null,
  agentId: string | null,
  status: Result['status'],
): Result['authority'] {
  if (!data || status !== 'current') return 'withheld';
  if (data.kind === 'instruction' && data.releaseId && data.statement === data.evidence)
    return 'approved_quote';
  if (data.kind === 'insight') return 'inference';
  return agentId ? 'agent' : 'member';
}

export function reasons(data: Claim | null, query: string, project?: string) {
  if (!data) return ['Source unavailable'];
  const why: string[] = [];
  const text = query.trim().toLowerCase();
  if (text) {
    if (data.topic.toLowerCase().includes(text)) why.push('Topic match');
    if (data.statement.toLowerCase().includes(text)) why.push('Statement match');
    if (data.evidence.toLowerCase().includes(text)) why.push('Evidence match');
    if (!why.length) why.push('Matching words');
  } else why.push('Most recent observations');
  if (project) why.push('Project match');
  if (data.releaseId) why.push('Procedure source');
  return why;
}
