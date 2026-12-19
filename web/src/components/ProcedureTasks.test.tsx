import { renderToStaticMarkup } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom/server';
import { expect, it, vi } from 'vitest';
import ProcedureTasks, { ProcedureReport } from './ProcedureTasks';

const fixture = vi.hoisted(() => ({ data: {} as Record<string, unknown> }));
vi.mock('../lib/useApiResource', () => ({ useApiResource: () => fixture }));
const current = {
  releaseId: 'new', editionId: 'edition', pathId: 'course', active: true,
  assignedAt: '2026-04-01T00:00:00Z', title: 'North holds', checks: [],
};
const previous = { ...current, releaseId: 'old', active: false, editionId: 'previous' };
const render = (id: string) => renderToStaticMarkup(
  <StaticRouter location={'/tasks?release=' + id}><ProcedureTasks spaceId="space" /></StaticRouter>
);

it('opens the requested assignment, pins the edition link and keeps old assignments historical', () => {
  fixture.data = { tasks: [current, previous], task: { ...current, markdown: 'Use cart B.' } };
  expect(render('new')).toContain('Acknowledge this update');
  expect(render('new')).toContain('/paths?path=course&amp;edition=edition');
  expect(render('old')).toContain('History · North holds');
  expect(render('old')).not.toContain('Acknowledge this update');
});

it('does not show the procedure while a decision form is open', () => {
  const form = { stage: 'delayed', items: [{ question: 'Which cart?', options: ['A', 'B'] }] };
  fixture.data = { tasks: [current], task: { ...current, acknowledgedAt: current.assignedAt, markdown: 'Use cart B.', form } };
  const html = render('new');
  expect(html).toContain('Day seven check');
  expect(html).toContain('Which cart?');
  expect(html).toContain('Submit decisions');
  expect(html).not.toContain('Use cart B.');
});

it('reports first decisions separately from missing and acknowledgement counts', () => {
  fixture.data = { report: { assigned: 4, acknowledged: 3, checks: [
    { stage: 'delayed', completed: 2, missing: 2, correct: 3, total: 4, misses: [0, 1] },
  ] } };
  const html = renderToStaticMarkup(<ProcedureReport spaceId="space" releaseId="new" />);
  expect(html).toContain('3 of 4 acknowledged');
  expect(html).toContain('2 of 4 submitted · 2 missed');
  expect(html).toContain('3 of 4 first decisions correct');
  expect(html).toContain('question 2');
});
