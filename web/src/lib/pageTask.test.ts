import { expect, it } from 'vitest';
import { mdToDoc } from './markdown';
import { pageTaskUrl } from './learningCalendar';
import { renderedTask, taskFragment } from './pageTask';

const revision = 'a'.repeat(32);
const sample = ['~~~', '- [ ] Sample', '~~~', '', '- [x] Logged', '- [ ] **Load** a cart.',
  '  - [ ] Wrap books', '- [ ] **Load** a cart.'].join('\r\n');

it('links to a saved task without putting titles or instructions in the URL', () => {
  const task = { pageId: 'p', index: 0, revision, text: 'Desk' };
  const url = pageTaskUrl('w', task);
  expect(url).toBe('/app/space/w/page/p#task-0-' + revision);
  expect(taskFragment(url.slice(url.indexOf('#')))).toEqual({ index: 0, revision });
  expect(pageTaskUrl('w', { ...task, revision: undefined })).toBe('/app/space/w/page/p');
  expect(pageTaskUrl('w', { ...task, revision: revision + '?next=here' })).toBe('/app/space/w/page/p');
  for (const hash of ['#task-0', '#task--1-' + revision, '#task-0-' + revision + '/bad', '#heading']) {
    expect(taskFragment(hash)).toBeNull();
  }
});

it('maps raw indexes to the right nested and repeated tasks without changing the saved document', () => {
  const doc = mdToDoc(sample);
  expect([0, 1, 2, 3, 4, 5].map(i => renderedTask(sample, i, doc))).toEqual([undefined, undefined, 1, 2, 3, undefined]);
  expect(doc).toEqual(mdToDoc(sample));
  expect(renderedTask(sample, 2, mdToDoc(sample.replace('Wrap', 'Stamp')))).toBeUndefined();
  expect(renderedTask(sample, 2, mdToDoc(sample.replace('[x]', '[ ]')))).toBeUndefined();
  expect(renderedTask('- [ ] \n- [ ] First', 0, doc)).toBeUndefined();
});
