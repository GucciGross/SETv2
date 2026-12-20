export interface CheckStats {
  submitted: number;
  eligible: number;
  correct: number;
  total: number;
  missed: number;
}

export interface CurrentProcedure {
  releaseId: string;
  pathId: string;
  pageId: string;
  editionId: string;
  title: string;
  approvedAt: string;
  workingCopy: boolean;
  lessonCount?: number;
  agentReady: boolean;
  onboardViewers: boolean;
  assigned: number;
  acknowledged: number;
  assessed: boolean;
  immediate: CheckStats;
  delayed: CheckStats;
}

export const materialLabels = {
  page: 'Page', path: 'Learning path', activity: 'Activity', quiz: 'Quiz', rule: 'Enrollment rule',
  flashcards: 'Flashcards', studyguide: 'Study guide', audio: 'Audio overview',
};
export interface HeldMaterial {
  releaseId: string;
  pathId: string;
  kind: keyof typeof materialLabels;
  id: string;
  title: string;
  reason: string;
}

export interface Alignment {
  canApprove: boolean;
  procedures: CurrentProcedure[];
  pending: { id: string; pathId: string; title: string; author: string }[];
  materials: HeldMaterial[];
  conflicts: { pathId: string; title: string; otherPathId: string; otherTitle: string; reason: string }[];
  truncated: boolean;
}

export type QuizItem = { question: string; options: string[]; answerIndex: number };
export type StudyMaterial =
  | { kind: 'studyguide'; markdown: string }
  | { kind: 'audio'; segments: { speaker: 'Host' | 'Expert'; text: string }[] }
  | { kind: 'flashcards'; cards: { front: string; back: string }[] };
export type Decision = { digest: string; action: 'restore' | 'retire'; quiz?: QuizItem[]; study?: StudyMaterial };
export interface MaterialReview {
  digest: string;
  approved: string;
  material: string;
  action: Decision['action'] | null;
  instruction: string;
  quiz?: QuizItem[];
  study?: StudyMaterial;
}

export const alignmentApi = (spaceId: string) => '/spaces/' + spaceId + '/alignment';
// A shared material can require separate decisions for two current procedures.
export const materialKey = (m: HeldMaterial) => [m.releaseId, m.kind, m.id].join('/');

export function checkSummary(row: Pick<CurrentProcedure, 'assessed' | 'assigned'>, stats: CheckStats) {
  if (!row.assessed) return 'No check';
  if (!row.assigned) return 'No assignments';
  if (!stats.eligible) return 'Not due yet';
  if (!stats.total) return 'No submissions';
  return `${stats.correct} of ${stats.total} correct`;
}

export function validateReplacement(original: QuizItem[], items: QuizItem[]) {
  let changed = false;
  for (const [i, item] of items.entries()) {
    const options = item.options.map(text => text.trim());
    if (!item.question.trim() || options.some(option => !option) || !options[item.answerIndex]) {
      return `Complete question ${i + 1} and select its correct answer.`;
    }
    if (new Set(options.map(o => o.toLowerCase().replace(/\s+/g, ' '))).size !== options.length) {
      return `Use distinct choices for question ${i + 1}.`;
    }
    const base = original[i];
    if (item.question.trim() !== base.question.trim() || base.answerIndex !== item.answerIndex ||
      options.length !== base.options.length || options.some((text, j) => text !== base.options[j].trim())) changed = true;
  }
  if (!changed) return 'Change a question, a choice or the correct answer to create a replacement.';
}
