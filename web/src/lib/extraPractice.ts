import type { LearningPath, Recall } from './learningPaths';

export interface PracticePrompt extends Recall {
  pathId: string;
  pathTitle: string;
  pageId: string;
  pageTitle: string;
  index: number;
}

/** Extra practice uses completed positions, without a scheduled review token. */
export function extraQuestions(
  path: LearningPath,
  done: ReadonlySet<number>,
  titles: ReadonlyMap<string, string>,
): PracticePrompt[] {
  const prompts: PracticePrompt[] = [];
  for (const [index, { pageId, recall }] of path.items.entries()) {
    if (!done.has(index) || !recall) continue;
    const pageTitle = titles.get(pageId);
    const { question, answer } = recall;
    if (!pageTitle?.trim() || typeof question !== 'string' || !question.trim() ||
      typeof answer !== 'string' || !answer.trim()) continue;
    prompts.push({ pathId: path.id, pathTitle: path.title, pageId, pageTitle, index, question, answer });
  }
  return prompts;
}
