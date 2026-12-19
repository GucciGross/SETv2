export interface DecisionItem {
  question: string;
  options: string[];
  answerIndex: number;
  explanation: string;
}

export interface UpdatePlan {
  markdown: string;
  assignees: string[];
  excludeIds: string[];
  forms?: { immediate: DecisionItem[]; delayed: DecisionItem[] };
}

export interface ImpactPreview {
  digest: string;
  before: string;
  liveMarkdown?: string;
  changes: string[];
  truncated: boolean;
  materials: {
    kind: 'page' | 'path' | 'activity' | 'quiz' | 'rule';
    id: string;
    title: string;
    reason: string;
    required: boolean;
  }[];
}

export interface Procedure {
  source: { pageId: string; title: string; markdown: string };
  active: { id: string; editionId: string; number: number; markdown: string; approvedAt: string } | null;
  eligible: { id: string; name: string; assigned: boolean }[];
  canApprove: boolean;
  pending: { id: string; author: string; plan: UpdatePlan; preview: ImpactPreview } | null;
}

export function startPlan({ pending, source, eligible }: Procedure): UpdatePlan {
  return pending?.plan ?? {
    markdown: source.markdown,
    assignees: eligible.filter(m => m.assigned).map(m => m.id),
    excludeIds: [],
  };
}

export function blankDecision(): DecisionItem {
  return { question: '', options: ['', ''], answerIndex: -1, explanation: '' };
}

export function checkPlan(plan: UpdatePlan) {
  if (!plan.markdown.trim()) return 'Enter the full procedure text.';
  if (plan.assignees.length > 100) return 'Select up to 100 learners.';
  if (!plan.forms) return;
  const seen = new Set<string>();
  const normalize = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
  for (const item of [...plan.forms.immediate, ...plan.forms.delayed]) {
    const question = normalize(item.question);
    if (!question || !item.explanation.trim() || item.options.some(o => !o.trim())) {
      return 'Complete the question, choices and explanation for each scenario.';
    }
    if (seen.has(question)) return 'Use a different scenario for each question, including day seven.';
    seen.add(question);
    if (new Set(item.options.map(normalize)).size !== item.options.length) return 'Give each choice different wording.';
    if (!item.options[item.answerIndex]) return 'Select a correct choice for each scenario.';
  }
}
