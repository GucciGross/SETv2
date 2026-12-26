import { afterEach, expect, it, vi } from 'vitest';
import { checkGrant, example, readRequest } from './contentSetup';
import { parseTaskBrief } from './taskBrief';

const space = '10000000-0000-4000-9000-000000000001';
const page = '20000000-0000-4000-9000-000000000002';
const path = '30000000-0000-4000-9000-000000000003';
const root = '/app/space/' + space;
const grant = { installationId: 'client', token: 'fixture-only', expiresAt: '2099-01-01T00:00:00Z' };
const source = { kind: 'notebook', title: 'Desk', source: 'Books', id: page, sourceId: path, chunkId: space,
  url: root + '/notebook/' + page + '?source=' + path + '&chunk=' + space, excerpt: 'Use the blue tray.' };
const task = { kind: 'page', page: 'Checks', title: 'Check the tray', reference: source, due: null,
  url: root + '/page/' + page + '#task-1-' + '1'.repeat(32) };
const course = { kind: 'path', title: 'Week one', lesson: 'Desk', due: '2030-01-15',
  url: root + '/page/' + page + '?path=' + path + '&step=0',
  reference: { kind: 'page', id: page, title: 'Desk', url: root + '/page/' + page, excerpt: 'Welcome.' } };
const edition = { kind: 'edition', title: 'Tour', lesson: 'Review', due: null, reference: null,
  url: root + '/paths?path=' + path + '&edition=' + page };
const result = { myTasksUrl: root + '/tasks', priorities: [course, task, edition] };
const partial = (item: unknown) => ({ ...result, priorities: [item] });
afterEach(() => vi.unstubAllGlobals());

it('accepts only the current workspace, canonical task destinations and exact notebook chunk', () => {
  expect(parseTaskBrief(space, result)).toEqual(result);
  expect(parseTaskBrief(space, { ...result, priorities: [] })?.priorities).toEqual([]);
  expect(parseTaskBrief(space, partial({ ...course, reference: null, url: root + '/paths#' + path }))).toBeDefined();
  expect(parseTaskBrief(path, result)).toBeUndefined();
  for (const bad of [null, { ...result, priorities: [task, task, task, task] }, partial({ ...task, reference: undefined }),
    partial({ ...edition, reference: source }), partial({ ...task, url: course.url }),
    partial({ ...task, url: task.url.replace(space, path) }), partial({ ...course, url: root + '/settings' }),
    partial({ ...course, url: course.url.replace(page, space) }), partial({ ...task, url: 'https://example.invalid' }),
    partial({ ...task, reference: { ...source, chunkId: path } }), partial({ ...task, reference: { ...source, id: space } }),
    partial({ ...task, reference: { ...source, url: source.url + '&write=1' } })])
    expect(parseTaskBrief(space, bad)).toBeUndefined();
});

it('limits the brief preset to five reads, tests only the brief with its own key and never embeds it', async () => {
  const request = readRequest(space, 'brief');
  expect(request.grant).toEqual({ scopes: ['tools:call'],
    toolNames: ['prepare_my_tasks', 'list_my_tasks', 'search_workspace', 'read_page', 'search_knowledge'] });
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ result })).mockResolvedValueOnce(Response.json({ result: {} }));
  vi.stubGlobal('fetch', fetch);
  const preview = vi.fn();
  const test = () => checkGrant(request, grant, new AbortController().signal, preview);
  await expect(test()).resolves.toBe('verified');
  expect(fetch).toHaveBeenCalledWith('/api/v1/spaces/' + space + '/tools/prepare_my_tasks',
    expect.objectContaining({ credentials: 'omit', redirect: 'error', cache: 'no-store', method: 'POST',
      headers: expect.objectContaining({ Authorization: 'Bearer ' + grant.token }), body: '{"arguments":{}}' }));
  expect(preview).toHaveBeenCalledWith(result);
  await expect(test()).rejects.toThrow();
  expect(preview).toHaveBeenCalledTimes(1);
  for (const language of ['PowerShell', 'curl', 'JavaScript', 'Python'] as const) {
    const command = example('https://example.invalid', request, language);
    expect(command).toContain(request.path);
    expect(command).toContain('SET_API_KEY');
    expect(command).not.toContain(grant.token);
    expect(command).not.toContain('search_knowledge');
  }
});
