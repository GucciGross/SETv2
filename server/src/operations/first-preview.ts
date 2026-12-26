import { z } from 'zod';
import { one } from '../db.js';
import { getSurfaces } from '../surfaces.js';
import { nextLearningStep } from '../team/next-learning.js';
import { listMyTasks } from '../team/tasks.js';
import { starterPages } from './background-replies.js';
import { fail } from './core.js';
import { findPassages, keywords, resolvePassages, type Passage } from './passages.js';
import { currentBrief, topPriorities } from './priorities.js';

export const firstPreview = z.union([
  z.object({ tool: z.literal('find_passages'), keywords }).strict(),
  z.object({ tool: z.enum(['list_pages', 'prepare_my_tasks', 'list_my_tasks', 'get_next_learning_step']) }).strict(),
]);

function passage(hit: Passage | null) {
  if (!hit || 'unavailable' in hit) return;
  return { title: hit.source || hit.title, excerpt: hit.excerpt };
}

// The member previews a built-in task before connecting the SET agent.
// No installation, provider selection, model call, assignment or read receipt.
export async function previewFirstTask(spaceId: string, userId: string, task: z.infer<typeof firstPreview>) {
  if (await one(`SELECT 1 FROM workspace_agents
    WHERE space_id=$1 AND user_id=$2 AND client_id='set-background' AND revoked_at IS NULL`, [spaceId, userId]))
    fail('SET agent already connected. Refresh connections.');
  if (task.tool === 'list_pages') return (await starterPages(spaceId)).map(({ title }) => ({ title }));
  if (task.tool === 'find_passages') {
    const { results } = await findPassages(spaceId, 'workspace', task.keywords);
    const found = await resolvePassages(spaceId, [{ id: 'preview', results }]);
    return found.get('preview')!.hits.flatMap(hit => {
      const item = passage(hit);
      return item ? [item] : [];
    });
  }
  if (task.tool === 'get_next_learning_step') {
    if (!(await getSurfaces(spaceId)).paths) fail('Learning Paths is off.', 403);
    const { step } = await nextLearningStep({}, { spaceId, userId });
    if (!step) return [];
    if (step.kind === 'practice') return [{ title: step.due + (step.due === 1 ? ' review due' : ' reviews due') }];
    return [{ title: step.title, subtitle: step.lesson, due: 'dueDate' in step ? step.dueDate : undefined }];
  }
  if (task.tool === 'list_my_tasks') {
    const tasks = topPriorities(await listMyTasks(spaceId, userId));
    return tasks.map(({ title, due }) => ({ title, due }));
  }
  const { brief } = await currentBrief(spaceId, userId);
  return brief.priorities.flatMap((item, i) => item ? [{
    title: item.title, due: item.due, subtitle: item.kind === 'page' ? item.page : item.lesson,
    ...(item.kind === 'path' && { lesson: true }), reference: passage(brief.references[i]),
  }] : []);
}
