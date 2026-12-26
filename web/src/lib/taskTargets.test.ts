import { expect, it } from 'vitest';
import { taskTargets } from './taskTargets';

const space = '10000000-0000-4000-8000-000000000001';
const root = '/app/space/' + space;
const path = { kind: 'path', id: '10000000-0000-4000-8000-000000000002', title: 'On duty',
  pageId: '10000000-0000-4000-8000-000000000003', lesson: 'Holds', due: '2030-02-28', index: 0 };
const edition = { kind: 'edition', id: '10000000-0000-4000-8000-000000000004', title: path.title,
  pathId: path.id, number: 3, index: 1, lesson: 'Desk', due: null };
const page = { kind: 'page', id: path.pageId, title: 'Check the log', page: 'On duty', due: null, index: 1 };

it('task links preserve the first lesson, frozen edition and original page', () => {
  expect(taskTargets(space, [path, edition, page])?.map(t => t?.to)).toEqual([
    root + '/page/' + path.pageId + '?path=' + path.id + '&step=0',
    root + '/paths?path=' + path.id + '&edition=' + edition.id,
    root + '/page/' + path.pageId,
  ]);
  expect(taskTargets(space, [null, { ...path, pageId: null, index: null }])?.map(t => t?.to))
    .toEqual([undefined, root + '/paths#' + path.id]);
});

it('missing targets and arbitrary addresses never become priority links', () => {
  expect(taskTargets(space, [null, { ...page, id: '../escape' }, { ...edition, url: '/app/space/another' }]))
    .toEqual([null, null, null]);
  expect(taskTargets(space, [{ ...path, due: 'tomorrow' }, { ...path, index: -1 }, { ...path, pageId: 'https://example.test' }]))
    .toEqual([null, null, null]);
  expect(taskTargets(space, [page, page, page, page])).toBeUndefined();
  expect(taskTargets('other/space', [path])).toBeUndefined();
  expect(taskTargets(space, undefined)).toBeUndefined();
});

it('includes only a verified revision and index in a page task link', () => {
  const revision = 'b'.repeat(32);
  expect(taskTargets(space, [{ ...page, revision }])?.[0]?.to).toBe(root + '/page/' + page.id + '#task-1-' + revision);
  expect(taskTargets(space, [{ ...page, revision: revision + '#extra' }])).toEqual([null]);
});
