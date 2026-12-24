import { z } from 'zod';
import { workspaceLink } from './workspaceLink';

const progress = z.object({
  title: z.string().max(200).nullable(), lesson: z.string().max(200).nullable(), url: z.string(),
  done: z.int().nonnegative(), total: z.int().positive(),
});
const result = z.object({
  myTasksUrl: z.string(),
  step: z.discriminatedUnion('kind', [
    progress.extend({ kind: z.enum(['assigned_path', 'self_study']), dueDate: z.iso.date().nullable() }),
    progress.extend({ kind: z.literal('assigned_edition'), editionNumber: z.int().positive() }),
    z.object({ kind: z.literal('practice'), due: z.int().positive(), url: z.string() }),
  ]).nullable(),
});

// A model or a copied thread can refer to a different workspace. Render a
// link only for a matching server result with the expected route and IDs.
export function parseLearningStep(spaceId: string, value: unknown) {
  const data = result.safeParse(value).data;
  const root = '/app/space/' + spaceId;
  if (!data || data.myTasksUrl !== root + '/tasks') return;
  const step = data.step;
  if (!step) return data;
  if (workspaceLink(step.url) !== step.url) return;
  if (step.kind === 'practice') return step.url === root + '/practice' ? data : undefined;
  if (step.done >= step.total) return;
  if (step.kind === 'assigned_edition') return step.url.startsWith(root + '/paths?path=') ? data : undefined;
  if (step.url.startsWith(root + '/page/') && step.url.includes('?path=') && step.url.includes('&step=')) return data;
}

export type LearningStep = NonNullable<ReturnType<typeof parseLearningStep>>;
