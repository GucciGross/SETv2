import { describe, expect, it } from 'vitest';
import { blankDecision, checkPlan, startPlan, type Procedure } from './procedureUpdate';

const data: Procedure = {
  active: null, canApprove: true, pending: null,
  source: { pageId: 'guide', title: 'Returns', markdown: 'Send to cart B.' },
  eligible: [{ id: 'new', name: 'New', assigned: false }, { id: 'prior', name: 'Prior', assigned: true }],
};

describe('Preparing a procedure update', () => {
  it('suggests only prior learners, preserves a pending proposal verbatim, and allows publishing alone', () => {
    expect(startPlan(data)).toEqual({ markdown: 'Send to cart B.', assignees: ['prior'], excludeIds: [] });
    const plan = { markdown: 'Keep it.', assignees: [], excludeIds: ['printer'] };
    const preview = { digest: 'd', before: 'Send to cart A.', materials: [], changes: [], truncated: false };
    expect(startPlan({ ...data, pending: { id: 'a', author: 'Editor', plan, preview } })).toEqual(plan);
    expect(checkPlan(plan)).toBeUndefined();
    expect(checkPlan({ ...plan, assignees: Array.from({ length: 101 }, (_, i) => String(i)) })).toMatch(/100/);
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
