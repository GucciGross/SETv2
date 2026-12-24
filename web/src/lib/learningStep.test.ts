import { afterEach, expect, it, vi } from 'vitest';
import { parseLearningStep } from './learningStep';
import { checkGrant, readRequest } from './contentSetup';

const space = '10000000-0000-4000-8000-000000000001';
const page = '20000000-0000-4000-8000-000000000002';
const path = '30000000-0000-4000-8000-000000000003';
const base = '/app/space/' + space;
const result = { myTasksUrl: base + '/tasks', step: { kind: 'assigned_path', title: 'Desk', lesson: 'Tour',
  url: base + '/page/' + page + '?path=' + path + '&step=0', dueDate: null, done: 0, total: 3 } };
afterEach(() => vi.unstubAllGlobals());

it('links a single step only within the active workspace, including a frozen edition or practice', () => {
  expect(parseLearningStep(space, result)).toEqual(result);
  expect(parseLearningStep(space, { ...result, step: null })?.step).toBeNull();
  const edition = { ...result.step, kind: 'assigned_edition', editionNumber: 4, url: base + '/paths?path=' + path + '&edition=' + page };
  expect(parseLearningStep(space, { ...result, step: edition })?.step?.url).toBe(edition.url);
  expect(parseLearningStep(space, { ...result, step: { kind: 'practice', due: 4, url: base + '/practice' } })?.step?.kind).toBe('practice');
  expect(parseLearningStep(page, result)).toBeUndefined();
  for (const url of [base + '/page/' + page, base + '/paths', 'https://example.invalid',
    result.step.url.replace(space, page), result.step.url + '&extra=omit']) {
    expect(parseLearningStep(space, { ...result, step: { ...result.step, url } })).toBeUndefined();
  }
});

it('confines a test key to one tool, skips session credentials and rejects an unrelated response', async () => {
  const request = readRequest(space, 'learning');
  expect(request.grant).toEqual({ scopes: ['tools:call'], toolNames: ['get_next_learning_step'] });
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ result })).mockResolvedValueOnce(Response.json({ result: { tasks: [] } }));
  vi.stubGlobal('fetch', fetch);
  const grant = { installationId: 'test', token: 'synthetic', expiresAt: '2099-01-01T00:00:00Z' };
  const preview = vi.fn();
  const check = () => checkGrant(request, grant, new AbortController().signal, preview);
  await expect(check()).resolves.toBe('verified');
  expect(fetch).toHaveBeenCalledWith('/api/v1/spaces/' + space + '/tools/get_next_learning_step',
    expect.objectContaining({ method: 'POST', credentials: 'omit', body: '{"arguments":{}}' }));
  expect(preview).toHaveBeenCalledWith(result);
  await expect(check()).rejects.toThrow();
  expect(preview).toHaveBeenCalledTimes(1);
});
