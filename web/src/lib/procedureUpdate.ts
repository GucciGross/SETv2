import type { HeldMaterial } from './alignment';
import type { TNode } from './markdown';
import type { Recall, StudyKind } from './learningPaths';

export interface ProcedureLesson {
  pageId: string;
  title: string;
  markdown: string;
  content?: TNode;
  recall?: Recall;
}
export type DraftLesson = ProcedureLesson & { native?: boolean };
export type LessonReview = ProcedureLesson & {
  before: string;
  changes: string[];
  liveMarkdown?: string;
  previousContent?: TNode;
  changesSource?: boolean;
};

export interface DecisionItem {
  question: string;
  options: string[];
  answerIndex: number;
  explanation: string;
}

export interface UpdatePlan {
  suggestionId?: string;
  markdown?: string;
  lessons?: { pageId: string; markdown: string; recall?: Recall }[];
  append?: true;
  formats?: StudyKind[];
  restoreEditionId?: string;
  assignees: string[];
  excludeIds: string[];
  onboardViewers?: boolean;
  forms?: { immediate: DecisionItem[]; delayed: DecisionItem[] };
}

export interface SopEvidence {
  observationId: string;
  version: number;
  status: 'current' | 'changed' | 'superseded' | 'disputed' | 'expired' | 'unavailable';
  sourceId?: string;
  sourceTitle?: string;
  url?: string;
  sourceRevision?: string;
  sourceReleaseId?: string | null;
  topic?: string;
  passage?: string;
  suggestionId: string;
  author: string;
  authorId: string;
  agentId: string | null;
  previousReleaseId: string;
  acceptedReleaseId: string | null;
  approvedBy: string | null;
}

export interface ImpactPreview {
  evidence?: SopEvidence;
  withdrawsEvidence?: boolean;
  connections?: import('../components/Connections').Connections;
  lessons?: LessonReview[];
  study?: {
    kind: StudyKind;
    title: string;
    items: {
      segments?: { speaker: string; text: string }[];
      cards?: { front: string; back: string }[];
      items?: { question: string; options: string[]; answerIndex: number }[];
      markdown?: string;
    };
  }[];
  conflicts?: { title: string; otherTitle: string; reason: string }[];
  digest: string;
  before: string;
  liveMarkdown?: string;
  changes: string[];
  truncated: boolean;
  dependencies?: {
    pageId: string;
    pathId: string;
    releaseId: string;
    editionId: string;
    title: string;
    reason: string;
    excerpt: string;
    conflict: boolean;
  }[];
  materials: {
    kind: HeldMaterial['kind'];
    id: string;
    title: string;
    reason: string;
    required: boolean;
  }[];
}

export interface Procedure {
  suggestions?: SopSuggestion[];
  source: ProcedureLesson & { lessons?: DraftLesson[] };
  active: {
    evidence?: SopEvidence;
    id: string;
    editionId: string;
    number: number;
    markdown: string;
    lessons?: ProcedureLesson[];
    approvedAt: string;
    onboardViewers?: boolean;
    workingCopy?: boolean;
  } | null;
  editions?: { id: string; number: number; publishedAt: string; lessonCount?: number }[];
  eligible: { id: string; name: string; assigned: boolean }[];
  canApprove: boolean;
  pending: { id: string; author: string; plan: UpdatePlan; preview: ImpactPreview } | null;
}

export function startPlan({ pending, source, eligible, active }: Procedure): UpdatePlan {
  return (
    pending?.plan ?? {
      ...(source.lessons && source.lessons.length > 1
        ? { lessons: source.lessons.map(({ pageId, markdown }) => ({ pageId, markdown })) }
        : { markdown: source.markdown }),
      assignees: eligible.filter((m) => m.assigned).map((m) => m.id),
      excludeIds: [],
      ...(active?.onboardViewers && { onboardViewers: true }),
    }
  );
}

export interface SopSuggestion {
  evidence?: SopEvidence;
  id: string; pageId: string; title: string; author: string; reason: string; markdown: string;
  sourceId: string | null; notebookId: string | null; fromAgent: boolean; stale: boolean; createdAt: string;
}

export function applySuggestedWording(plan: UpdatePlan, data: Procedure, item: SopSuggestion) {
  const lesson: DraftLesson | undefined = (data.source.lessons ?? [data.source]).find(l => l.pageId === item.pageId);
  const current = plan.lessons ? plan.lessons.find(l => l.pageId === item.pageId)?.markdown : plan.markdown;
  if (data.pending || !lesson || lesson.native || item.stale || plan.suggestionId || plan.restoreEditionId || current !== lesson.markdown) return;
  return { ...editWording(plan, item.pageId, item.markdown), suggestionId: item.id };
}

export function editWording(plan: UpdatePlan, pageId: string, markdown: string): UpdatePlan {
  const edit = plan.lessons
    ? { lessons: plan.lessons.map((l) => (l.pageId === pageId ? { ...l, markdown } : l)) }
    : { markdown };
  return { ...plan, ...edit, excludeIds: [] };
}

// This explicit action only takes reviewed prompts from the same positions.
// Preserve any questions the editor has already started for the new release.
export function reusePractice(plan: UpdatePlan, { active, source }: Procedure) {
  if (plan.restoreEditionId || !active?.lessons) return;
  let count = 0;
  const steps: NonNullable<UpdatePlan['lessons']> = plan.lessons ?? [
    { pageId: source.pageId, markdown: plan.markdown ?? source.markdown },
  ];
  const lessons = steps.map((step, i) => {
    const old = active.lessons![i];
    if (step.recall || old?.pageId !== step.pageId || !old.recall) return step;
    count++;
    return { ...step, recall: { ...old.recall } };
  });
  if (count) return { count, plan: { ...plan, lessons, markdown: undefined } };
}

export function blankDecision(): DecisionItem {
  return { question: '', options: ['', ''], answerIndex: -1, explanation: '' };
}

export function checkPlan(plan: UpdatePlan, eligible: Procedure['eligible'] = []) {
  const text = plan.lessons?.map((l) => l.markdown) ?? [plan.markdown ?? ''];
  if (!plan.restoreEditionId) {
    const blank = text.findIndex((value) => !value.trim());
    if (blank >= 0)
      return text.length > 1 ? 'Add content to lesson ' + (blank + 1) + '.' : 'Enter the full procedure text.';
    if (text.reduce((n, v) => n + v.length, 0) > 200000)
      return 'Keep all lessons together within 200,000 characters.';
    const unfinished =
      plan.lessons?.findIndex((l) => l.recall && (!l.recall.question.trim() || !l.recall.answer.trim())) ?? -1;
    if (unfinished >= 0) return 'Complete the practice question and answer in lesson ' + (unfinished + 1) + '.';
    if (plan.formats?.includes('quiz') && (plan.lessons?.filter((l) => l.recall).length ?? 0) < 2)
      return 'Add practice questions to at least two lessons to publish a quiz.';
  }
  const prior = new Set(eligible.filter((m) => m.assigned).map((m) => m.id));
  if (plan.assignees.filter((id) => !prior.has(id)).length > 100) return 'Add up to 100 new learners per update.';
  if (!plan.forms) return;
  const seen = new Set<string>();
  const normalize = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
  for (const item of [...plan.forms.immediate, ...plan.forms.delayed]) {
    const question = normalize(item.question);
    if (!question || !item.explanation.trim() || item.options.some((o) => !o.trim())) {
      return 'Complete the question, choices and explanation for each scenario.';
    }
    if (seen.has(question)) return 'Use a different scenario for each question, including day seven.';
    seen.add(question);
    if (new Set(item.options.map(normalize)).size !== item.options.length)
      return 'Give each choice different wording.';
    if (!item.options[item.answerIndex]) return 'Select a correct choice for each scenario.';
  }
}
