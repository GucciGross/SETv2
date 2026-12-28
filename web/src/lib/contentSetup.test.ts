import { afterEach, expect, it, vi } from 'vitest';
import { checkGrant, example, readRequest } from './contentSetup';

const grant = { token: 'synthetic-key', installationId: 'agent', expiresAt: '2099-01-01T00:00:00.000Z' };
const { signal } = new AbortController();

afterEach(() => { vi.unstubAllGlobals(); });

it('keeps setup and handoff keys separate and only checks the installation when testing either key', async () => {
  const setup = readRequest('team', 'setup');
  const handoffs = readRequest('team', 'handoffs');
  expect(setup.grant.toolNames).toEqual(['get_agent_permissions', 'setup_workspace', 'create_page',
    'set_knowledge_tags', 'create_notebook', 'prepare_course_draft']);
  expect(handoffs.grant.toolNames).toEqual(['get_agent_permissions', 'list_workspace_agents', 'get_agent_inbox',
    'get_handoff_history', 'create_handoff', 'accept_handoff', 'decline_handoff', 'update_handoff',
    'complete_handoff', 'cancel_handoff']);
  const request = vi.fn().mockImplementation(async () => new Response(JSON.stringify({ result: { id: grant.installationId } })));
  vi.stubGlobal('fetch', request);
  for (const access of [setup, handoffs]) await expect(checkGrant(access, grant, signal)).resolves.toBe('verified');
  for (const [url, init] of request.mock.calls) {
    expect(url).toBe('/api/v1/spaces/team/tools/get_agent_permissions');
    expect(init.body).toBe('{"arguments":{}}');
  }
  for (const syntax of ['curl', 'PowerShell', 'JavaScript', 'Python'] as const) {
    const start = example('https://set.example.org', setup, syntax, 'sample-request', true);
    expect(start).toContain('/tools/setup_workspace');
    expect(start).toContain('sample-request');
    expect(start).toContain('lessons');
    expect(start).not.toContain('apply');
    expect(example('https://set.example.org', setup, syntax, 'sample-request')).not.toContain('lessons');
    expect(example('https://set.example.org', handoffs, syntax)).toContain('/tools/list_workspace_agents');
  }
});

it('tests memo permissions without uploading a transcript or expanding the basic key', async () => {
  const simple = readRequest('team', 'memos');
  const actions = readRequest('team', 'actions');
  expect(simple.grant.toolNames).toEqual(['get_agent_permissions', 'preview_voice_memo', 'import_voice_memo', 'add_notebook_source', 'create_page']);
  expect(actions.grant.toolNames).toEqual([...simple.grant.toolNames!, 'create_notebook', 'prepare_course_draft', 'list_sops', 'read_page', 'prepare_sop_update']);
  const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ result: { id: grant.installationId } })));
  vi.stubGlobal('fetch', request);
  await expect(checkGrant(actions, grant, signal)).resolves.toBe('verified');
  expect(request).toHaveBeenCalledWith('/api/v1/spaces/team/tools/get_agent_permissions', expect.objectContaining({ body: '{"arguments":{}}' }));
});

it('binds each read to the selected resource or just the permissions tool', () => {
  const page = readRequest('team', 'page', 'one');
  const course = readRequest('team', 'course', 'two');
  const permissions = readRequest('team', 'permissions');
  expect(page.grant).toEqual({ scopes: ['documents:read'], resourceId: 'one' });
  expect(page.path).toBe('/api/v1/spaces/team/documents/one');
  expect(course.grant).toEqual({ scopes: ['courses:read'], resourceId: 'two' });
  expect(course.path).toBe('/api/v1/spaces/team/courses/two/editions');
  expect(permissions.grant).toEqual({ scopes: ['tools:call'], toolNames: ['get_agent_permissions'] });
  expect(permissions.path).toBe('/api/v1/spaces/team/tools/get_agent_permissions');
});

it('sends only the test credential and checks the returned installation ID', async () => {
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json({ result: { id: 'agent' } }))
    .mockResolvedValueOnce(Response.json({ result: { id: 'other' } }));
  vi.stubGlobal('fetch', request);
  const access = readRequest('team', 'permissions');
  await expect(checkGrant(access, grant, signal)).resolves.toBe('verified');
  expect(request).toHaveBeenCalledWith(access.path, {
    method: 'POST', body: '{"arguments":{}}', signal, cache: 'no-store', credentials: 'omit', redirect: 'error',
    headers: { Authorization: 'Bearer synthetic-key', 'Content-Type': 'application/json' },
  });
  await expect(checkGrant(access, grant, signal)).rejects.toThrow();
});

it('keeps GETs read-only, validates responses and permits an empty editions list', async () => {
  const request = vi.fn().mockResolvedValueOnce(Response.json({ id: 'one' }))
    .mockResolvedValueOnce(Response.json({ id: 'other' })).mockResolvedValueOnce(Response.json({ editions: [] }));
  vi.stubGlobal('fetch', request);
  const page = readRequest('team', 'page', 'one');
  await expect(checkGrant(page, grant, signal)).resolves.toBe('verified');
  await expect(checkGrant(page, grant, signal)).rejects.toThrow();
  await expect(checkGrant(readRequest('team', 'course', 'two'), grant, signal)).resolves.toBe('verified');
  for (const [, init] of request.mock.calls) {
    expect(init).toMatchObject({ method: 'GET', credentials: 'omit', redirect: 'error', body: undefined });
  }
});

it('distinguishes revoked keys, denied access and transient failures on retry', async () => {
  const request = vi.fn();
  vi.stubGlobal('fetch', request);
  const access = readRequest('team', 'permissions');
  for (const status of [401, 403, 404, 503]) {
    request.mockResolvedValueOnce(new Response(null, { status }));
    const result = checkGrant(access, grant, signal);
    if (status === 503) await expect(result).rejects.toThrow();
    else await expect(result).resolves.toBe(status === 401 ? 'expired' : 'denied');
  }
});

it('generates matching examples with a private environment variable for all three scopes', () => {
  const root = 'https://set.example.org:8443';
  for (const syntax of ['curl', 'PowerShell', 'JavaScript', 'Python'] as const) {
    for (const kind of ['permissions', 'page', 'course'] as const) {
      const request = readRequest('team', kind, 'one');
      const code = example(root, request, syntax);
      expect(code).toContain(root + request.path);
      expect(code).toContain('SET_API_KEY');
      expect(code).not.toContain(grant.token);
      expect(code.includes('arguments')).toBe(kind === 'permissions');
    }
  }
});
