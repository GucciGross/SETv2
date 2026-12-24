import type { MasteryState } from '../components/graph/GraphCanvas';

export const MASTERY_LEGEND: { state: MasteryState; label: string }[] = [
  { state: 'mastered', label: 'Mastered' },
  { state: 'learning', label: 'Learning' },
  { state: 'decaying', label: 'Needs review' },
  { state: 'untested', label: 'Untested' },
];

export interface PageMastery {
  state: MasteryState;
  source?: keyof PageMastery['signals'];
  history?: {
    lessons: number; cards: number; checkpoints: number; quizzes: number; bestRatio: number;
    releases: number; acknowledged: number; mastered: number;
  };
  signals: {
    procedure?: {
      releaseId: string; number: number; assigned: boolean; assessed: boolean; acknowledged: boolean;
      immediate: { correct: number; total: number } | null; delayed: { correct: number; total: number } | null;
    };
    paths: { done: number };
    practice: { total: number; rated: number; again: number; due: number; retained: number };
    quizzes: { graded: number; bestRatio: number; pending: number; late: number };
    reviews: { cards: number; retained: number; again: number; overdue: number };
    checkpoints: { passed: number; total: number };
  };
}

export function masteryReason(entry: PageMastery | undefined) {
  if (!entry) return 'No study activity recorded for this page yet.';
  if (!entry.source) return null;
  const { paths, practice, quizzes, reviews, checkpoints } = entry.signals;
  switch (entry.source) {
    case 'procedure': {
      const p = entry.signals.procedure;
      if (!p?.assigned) return 'The current procedure hasn’t been assigned to you.';
      if (!p.acknowledged) return 'Read and acknowledge the current release to get started.';
      if (!p.assessed) return 'Acknowledged. This release has no retention check.';
      if (p.delayed) return `Day seven · ${p.delayed.correct} of ${p.delayed.total} correct. Mastery starts at 80%.`;
      const first = p.immediate ? `First decisions · ${p.immediate.correct} of ${p.immediate.total} correct. ` : '';
      return first + 'Mastery requires 80% on this release’s day-seven check.';
    }
    case 'paths':
      return paths.done ? 'Lesson complete. Practice or an assessment can show what you remember.'
        : 'This lesson is assigned to you. Open the page to get started.';
    case 'practice':
      if (practice.again) return `You chose Again on ${practice.again === 1 ? 'one question' : practice.again + ' questions'}.`;
      if (practice.due) return `${practice.due === 1 ? 'One question is' : practice.due + ' questions are'} due for another review.`;
      if (!practice.rated) return 'Lesson complete. Try recalling the answer before you reveal it.';
      if (entry.state === 'mastered') return 'You rated every question Good or Easy on a longer review interval.';
      if (practice.rated < practice.total) return `You’ve tried ${practice.rated} of ${practice.total} questions. Finish the rest in practice.`;
      return 'Keep practicing when each question is due. A longer interval shows you remembered it over time.';
    case 'quizzes':
      if (!quizzes.graded) {
        if (quizzes.pending) return 'Your quiz is waiting for a grade.';
        if (quizzes.late) return 'Only quizzes submitted on time count toward mastery.';
        return 'No graded score is available yet.';
      }
      return `Your best on-time quiz score is ${Math.floor(quizzes.bestRatio * 1000) / 10}%. Mastery starts at 80%.`;
    case 'reviews':
      if (reviews.again) return 'You marked a flashcard Again. Try it once more when it’s due.';
      if (reviews.overdue) return `${reviews.overdue} of ${reviews.cards} flashcards due for review.`;
      return `${reviews.retained} of ${reviews.cards} flashcards reviewed at least twice and last rated Good or Easy.`;
    case 'checkpoints':
      return `${checkpoints.passed} of ${checkpoints.total} checkpoints passed since the last page edit.`;
  }
}
