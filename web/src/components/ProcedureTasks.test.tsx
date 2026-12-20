import { renderToStaticMarkup } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom/server';
import { expect, it, vi } from 'vitest';
import ProcedureTasks, { ProcedureReport, taskWindowKey } from './ProcedureTasks';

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

it('resumes a rich lesson without a remote request or an earlier response',()=>{
  const lessons = [{title:'Start',markdown:'First lesson text'},
    {title:'Weigh',markdown:'Instructions',content:{type:'doc',content:[
      {type:'paragraph',content:[{type:'text',text:'Check scale',marks:[{type:'underline'}]}]},
      {type:'image',attrs:{src:'https://example.invalid/photo.png',alt:'Photo'}},
      {type:'audio',attrs:{src:'/api/files/10000000-0000-4000-b000-000000000000'}},
      {type:'video',attrs:{src:'javascript:alert(1)'}},
    ]}}];
  const task={...current,markdown:'Both lessons',lessons,lessonsDone:1,lessonCount:2};
  fixture.data={tasks:[task],task};
  const html=render('new');
  expect(html).toContain('Acknowledge lesson 2');
  expect(html).toContain('<u>Check scale</u>');
  expect(html).toContain('href="https://example.invalid/photo.png"');
  expect(html).toContain('<audio');
  expect(html).toContain('preload="none"');
  expect(html).not.toMatch(/<img|<iframe|javascript:|First lesson text|Both lessons/);
});

it('refreshes an expanded task when a later check opens and keeps choices in the same window', () => {
  const first = { stage: 'immediate', state: 'done' } as const;
  const practice = { stage: 'practice', state: 'open' } as const;
  const feedback = taskWindowKey([first, { ...practice, state: 'upcoming' }]);
  const dayTwo = taskWindowKey([first, practice]);
  expect(dayTwo).not.toBe(feedback);
  expect(taskWindowKey([{ ...first }, { ...practice }])).toBe(dayTwo);
  const daySeven = taskWindowKey([first, { ...practice, state: 'done' }, { stage: 'delayed', state: 'open' }]);
  expect(daySeven).not.toBe(dayTwo);
  expect(daySeven).not.toBe(feedback);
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

it('offers extra rehearsal only for decisions missed twice', () => {
  const task = { ...current, acknowledgedAt: current.assignedAt };
  const item = { question: 'Which cart?', options: ['A', 'B'] };
  fixture.data = { tasks: [current], task: { ...task, form: { stage: 'practice', focused: true, items: [item] } } };
  expect(render('new')).toContain('Revisit the decisions you missed');
  const feedback = { stage: 'practice', items: [
    { question: 'When?', correct: true, action: 'Now', explanation: 'At expiry' },
    { question: item.question, correct: false, action: 'B', explanation: 'Use cart B', retryOptions: item.options },
  ] };
  fixture.data = { tasks: [current], task: { ...task, feedback } };
  const html = render('new');
  expect(html.match(/Practice this decision again/g)).toHaveLength(1);
  expect(html).not.toContain('Submit decisions');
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
