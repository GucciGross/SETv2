export type QuizSettings = {
  shuffle?: boolean; shuffleOptions?: boolean; attemptLimit?: number | null;
  timeLimitSec?: number | null; drawCount?: number | null;
};

export type Question = {
  type: 'mcq' | 'open';
  question: string;
  points: number;
  options?: string[];
  answerIndex?: number;
  explanation?: string;
  answerReference?: string;
};

export type Grade = { index: number; score: number; feedback?: string };
export type Answers = Record<number, string | number>;

export type AttemptSummary = {
  id: string;
  status: 'in_progress' | 'submitted' | 'graded';
  started_at: string;
  deadline?: string | null;
  total_points: number;
  auto_score: number | null;
  final_score: number | null;
  late: boolean;
  user_name?: string;
};

export type Attempt = AttemptSummary & { items: Question[]; answers: Answers; manual?: Grade[] };
export type Session = Pick<Attempt, 'id' | 'deadline' | 'items'> & { answers?: Answers };

export function scoreLabel(a: AttemptSummary) {
  if (a.status === 'in_progress') return 'In progress';
  if (a.final_score == null) return 'Awaiting grading';
  return Number(a.final_score) + ' / ' + Number(a.total_points);
}

export function quizClock(ms: number) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(total / 3600);
  const two = (n: number) => String(n).padStart(2, '0');
  return (hours ? hours + ':' : '') + two(Math.floor(total / 60) % 60) + ':' + two(total % 60);
}

export function answered(a: Answers, index: number) {
  const value = a[index];
  return typeof value === 'number' || !!value?.trim();
}
