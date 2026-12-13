import type { PracticePrompt } from './extraPractice';
import { practiceUrl } from './learningPaths';

export const ratings = ['again', 'good', 'easy'] as const;
export type Rating = typeof ratings[number];
export interface ScheduledCard extends PracticePrompt {
  version: string;
  intervals: Record<Rating, number>;
  mode?: 'retry' | 'guided' | 'apply';
}
export interface PlanHint extends Pick<PracticePrompt, 'pathId' | 'pageId' | 'index'> {
  ready: boolean;
  lastRating: Rating | null;
}

export const roundLimit = 5;
export function challengeUrl(spaceId: string, pathId?: string) {
  return practiceUrl(spaceId, pathId) + (pathId ? '&' : '?') + 'view=challenge';
}

export function ratedAgain(card: ScheduledCard, hints: PlanHint[] = []) {
  if (card.mode) return card.mode === 'retry' || card.mode === 'guided';
  return hints.some(hint =>
    hint.ready && hint.lastRating === 'again' && hint.pathId === card.pathId &&
    hint.pageId === card.pageId && hint.index === card.index);
}

// Only the due queue can supply prompts and rating versions. The plan is
// optional context for ranking those same positions, never another source.
export function dailyRound(cards: ScheduledCard[], hints: PlanHint[] = [], pathId?: string) {
  const eligible = cards.filter(card => !pathId || card.pathId === pathId);
  // A recurring miss outranks a single miss. Stable ties preserve due order.
  const priority = (card: ScheduledCard) => card.mode === 'guided' ? 2 : Number(ratedAgain(card, hints));
  return eligible.sort((a, b) => priority(b) - priority(a) ||
    a.intervals.good - b.intervals.good).slice(0, roundLimit);
}

export function sameTerm(input: string, term: string) {
  return input.trim().normalize().toLowerCase() === term.normalize().toLowerCase();
}

/** Mask one precise detail, never invent choices or grade a free response.
 * Keep the source line intact and prefer a value or distinctive word. */
export function recallCue({ question, answer }: Pick<PracticePrompt, 'question' | 'answer'>) {
  const words = /[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:['’./:-][\p{L}\p{N}\p{M}]+)*/gu;
  const given = new Set(question.match(words)?.map(word => word.normalize().toLowerCase()));
  let best: { before: string; term: string; after: string } | undefined;
  let score = 0;
  for (const line of answer.split(/\r?\n/)) {
    const matches = Array.from(line.matchAll(words));
    const counts = new Map<string, number>();
    for (const [word] of matches) {
      const key = word.normalize().toLowerCase();
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    for (const { 0: term, index } of matches) {
      const key = term.normalize().toLowerCase();
      if (term.length > 48 || given.has(key) || counts.get(key) !== 1) continue;
      if (index === matches[0].index && /^\d+[.)]\s/.test(line.slice(index))) continue;
      const weight = /\p{N}/u.test(term) ? 50 : term.length;
      if (weight <= score) continue;
      score = weight;
      best = { before: line.slice(0, index), term, after: line.slice(index + term.length) };
    }
  }
  return best;
}

/** Only replay a whole numbered list that has one unambiguous order. */
export function sequenceSteps(answer: string): string[] | undefined {
  const rows = answer.split(/\r?\n/).filter(line => line.trim());
  if (rows.length < 3 || rows.length > 6) return;
  const steps: string[] = [];
  for (const [index, row] of rows.entries()) {
    const match = /^([1-6])[.)]\s+(.+)$/.exec(row);
    const text = match?.[2].trim();
    if (!text || text.length > 120 || Number(match?.[1]) !== index + 1) return;
    steps.push(text);
  }
  const keys = steps.map(text => text.toLowerCase().replace(/[\s\p{P}]/gu, ''));
  if (keys.every(Boolean) && new Set(keys).size === keys.length) return steps;
}
