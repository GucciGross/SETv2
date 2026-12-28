import { describe, expect, it } from 'vitest';
import {
  blankDecision,
  applySuggestedWording,
  checkPlan,
  startPlan,
  editWording,
  reusePractice,
  type Procedure,
} from './procedureUpdate';

const data: Procedure = {
  active: null,
  canApprove: true,
  pending: null,
  source: { pageId: 'guide', title: 'Returns', markdown: 'Send to cart B.' },
  eligible: [
    { id: 'new', name: 'New', assigned: false },
    { id: 'prior', name: 'Prior', assigned: true },
  ],
};

describe('Preparing a procedure update', () => {
  it('brings an explicit suggestion into a clean draft without overwriting work or changing the audience', () => {
    const item = { id: 'suggestion', pageId: 'guide', title: 'Returns', reason: 'New location',
      markdown: 'Send to cart A.', author: 'Editor', fromAgent: true, createdAt: '', stale: false, sourceId: null, notebookId: null };
    const initial = startPlan(data);
    const next = applySuggestedWording(initial, data, item)!;
    expect(next).toEqual({ ...initial, markdown: item.markdown, suggestionId: item.id });
    expect(data.source.markdown).toBe('Send to cart B.');
    expect(applySuggestedWording(next, data, item)).toBeUndefined();
    expect(applySuggestedWording({ ...initial, markdown: 'My edits' }, data, item)).toBeUndefined();
    expect(applySuggestedWording(initial, data, { ...item, stale: true })).toBeUndefined();
    expect(applySuggestedWording(initial, data, { ...item, pageId: 'another' })).toBeUndefined();
  });
  it('copies approved questions only on request, keeping changed and unmatched positions intact', () => {
    const first = { ...data.source, recall: { question: 'Which cart?', answer: 'Cart B' } };
    const second = { ...first, pageId: 'second', recall: { question: 'Which tray?', answer: 'Gold' } };
    const course = {
      ...data,
      active: {
        id: 'r',
        editionId: 'e',
        number: 1,
        markdown: '',
        approvedAt: '2026-01-01',
        lessons: [first, second, first],
      },
      source: { ...data.source, lessons: [first, second, { ...first, pageId: 'other' }] },
    };
    const plan = startPlan(course);
    expect(plan.lessons?.[0].recall).toBeUndefined();
    plan.lessons![1].recall = { question: 'New question', answer: 'New answer' };
    const next = reusePractice(plan, course)!;
    expect(next.count).toBe(1);
    expect(next.plan.lessons.map((l) => l.recall)).toEqual([first.recall, plan.lessons![1].recall, undefined]);
    expect(reusePractice(next.plan, course)).toBeUndefined();
    expect(reusePractice({ ...plan, restoreEditionId: 'previous' }, course)).toBeUndefined();
  });
  it('shares edits between repeated positions without copying the practice answers', () => {
    const lessons = [
      data.source,
      { ...data.source, pageId: 'other', title: 'Other', markdown: 'Step B' },
      data.source,
    ];
    const initial = startPlan({ ...data, source: { ...data.source, lessons } });
    expect(initial.markdown).toBeUndefined();
    const recall = { question: 'Where?', answer: 'Cart B' };
    initial.lessons![0].recall = recall;
    const next = editWording(initial, 'guide', 'New wording');
    expect(next.lessons).toEqual([
      { pageId: 'guide', markdown: 'New wording', recall },
      { pageId: 'other', markdown: 'Step B' },
      { pageId: 'guide', markdown: 'New wording' },
    ]);
    expect(checkPlan(editWording(next, 'other', ' '))).toMatch(/lesson 2/);
    expect(checkPlan({ ...next, formats: ['quiz'] })).toMatch(/two lessons/);
    expect(checkPlan({ restoreEditionId: 'past', assignees: [], excludeIds: [] })).toBeUndefined();
    expect(checkPlan(editWording(next, 'guide', 't'.repeat(100000)))).toMatch(/200,000/);
  });
  it('suggests only prior learners, preserves a pending proposal verbatim, and allows publishing alone', () => {
    expect(startPlan(data)).toEqual({ markdown: 'Send to cart B.', assignees: ['prior'], excludeIds: [] });
    const plan = { markdown: 'Keep it.', assignees: [], excludeIds: ['printer'] };
    const preview = { digest: 'd', before: 'Send to cart A.', materials: [], changes: [], truncated: false };
    expect(startPlan({ ...data, pending: { id: 'a', author: 'Editor', plan, preview } })).toEqual(plan);
    expect(checkPlan(plan)).toBeUndefined();
    expect(checkPlan({ ...plan, assignees: Array.from({ length: 101 }, (_, i) => String(i)) })).toMatch(/100/);
  });

  it('keeps learners who joined after approval when the roster grows beyond 100', () => {
    const eligible = Array.from({ length: 120 }, (_, i) => ({
      id: String(i),
      name: 'Learner ' + i,
      assigned: true,
    }));
    const plan = startPlan({ ...data, eligible });
    expect(plan.assignees).toHaveLength(120);
    expect(checkPlan(plan, eligible)).toBeUndefined();
  });

  it('preserves onboarding only when the previous approval opted in', () => {
    const active = { id: 'r', editionId: 'e', number: 1, markdown: 'Original', approvedAt: '2026-01-01' };
    expect(startPlan({ ...data, active }).onboardViewers).toBeUndefined();
    expect(startPlan({ ...data, active: { ...active, onboardViewers: true } }).onboardViewers).toBe(true);
  });

  it('requires deliberate keys, distinct options and a fresh delayed scenario', () => {
    const item = { ...blankDecision(), question: 'On expiry?', options: ['A', 'B'], explanation: 'Use cart B.' };
    const next = { ...item, question: 'On outage?', answerIndex: 0 };
    const validate = (first: typeof item) =>
      checkPlan({ ...startPlan(data), forms: { immediate: [first], delayed: [next] } });
    expect(validate(item)).toMatch(/correct choice/);
    expect(validate({ ...next, question: ' On  OUTAGE?' })).toMatch(/different scenario/);
    expect(validate({ ...item, options: ['A', 'a '] })).toMatch(/different wording/);
    expect(validate({ ...item, answerIndex: 1 })).toBeUndefined();
  });
});
