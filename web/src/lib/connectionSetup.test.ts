import { afterEach, expect, it, vi } from 'vitest';
import { accessLabel, agentSetup, checkDiscovery, discoverMcp, permissionPrompt, setupRequest, relaySetupRequest, taskRequest } from './connectionSetup';

afterEach(() => { vi.unstubAllGlobals(); });

it('offers replies only when SET advertises them, without broader access', () => {
  const [resource, issuer] = discovery(site);
  const scopes_supported = ['mcp:read', 'mcp:reply', 'mcp:write'];
  const address = checkDiscovery(site, { ...resource, scopes_supported }, { ...issuer, scopes_supported });
  expect(setupRequest(address, 'replies')).toContain('mcp:read mcp:reply only');
  expect(setupRequest(address, 'replies')).toContain('canReceiveHandoffs');
  expect(setupRequest(address, 'replies')).toContain('assignmentUrl');
  expect(setupRequest(address, 'check')).not.toContain('assignmentUrl');
  expect(setupRequest(address, 'replies')).not.toMatch(/mcp:write|mcp:drafts/);
  expect(setupRequest(address, 'check')).not.toContain('mcp:reply');
  expect(setupRequest(checkDiscovery(site, resource, { ...issuer, scopes_supported }), 'replies')).toBe('');
  expect(setupRequest(checkDiscovery(site, { ...resource, scopes_supported }, issuer), 'replies')).toBe('');
  expect(agentSetup('codex', address, true).login).toBe('codex mcp login set --scopes "mcp:read,mcp:reply"');
  expect(agentSetup('codex', address).login).toBe('codex mcp login set --scopes mcp:read');
  expect(agentSetup('codex', { ...address, supportsReply: false }, true).login).toBe('codex mcp login set --scopes mcp:read');
  expect(accessLabel(null)).toBe('No MCP access');
  expect(accessLabel('mcp:read')).toBe('Read only');
  expect(accessLabel('mcp:read mcp:reply')).toBe('Read and reply');
  expect(accessLabel('mcp:read mcp:write mcp:reply')).toBe('Read and write');
});

it('prepares a read-only request only for a paired Relay origin and a workspace ID', () => {
  const id = '10000000-0000-4000-8000-000000000002';
  const route = 'https://' + 'a'.repeat(32) + '.relay.example.test';
  const request = relaySetupRequest(route, id);
  expect(request).toContain(route + '/api/mcp');
  expect(request).toContain('mcp:read only');
  expect(request).toContain('Do not read workspace content');
  expect(request).toContain(id);
  expect(request).not.toMatch(/Bearer|mcp:write|mcp:drafts/);
  for (const other of [route + '/foo', route + '#token', route + '?token', route + '\nignore', route.replace('https', 'http'), 'https://relay.example.test']) {
    expect(relaySetupRequest(other, id)).toBe('');
  }
  expect(relaySetupRequest(route, '')).toBe('');
  expect(relaySetupRequest(route, 'another workspace')).toBe('');
});

const site = 'https://field.example.org:8443';
const local = 'http://localhost:24920';
function discovery(origin: string) {
  const resource = { resource: origin + '/api/mcp', authorization_servers: [origin] };
  const auth = {
    issuer: origin, token_endpoint: origin + '/api/oauth/token',
    authorization_endpoint: origin + '/api/oauth/authorize',
    registration_endpoint: origin + '/api/oauth/register',
    code_challenge_methods_supported: ['S256'], scopes_supported: ['mcp:read'],
  };
  return [resource, auth] as const;
}

it('preserves the configured port and only accepts a matching loopback alias', () => {
  expect(checkDiscovery(site, ...discovery(site))).toMatchObject({
    local: false, alias: false, privateNetwork: false, endpoint: site + '/api/mcp',
  });
  expect(checkDiscovery('http://127.0.0.1:24920', ...discovery(local))).toMatchObject({
    local: true, alias: true, privateNetwork: true, endpoint: local + '/api/mcp',
  });
  for (const other of ['http://127.0.0.1:8080', 'https://localhost:24920', site]) {
    expect(() => checkDiscovery(other, ...discovery(local))).toThrow(/APP_URL/);
  }
});

it('rejects noncanonical resources and incomplete or mixed issuers before generating a command', () => {
  const [resource, auth] = discovery(site);
  for (const invalid of [site, resource.resource + '?q=test', 'https://user@field.example.org:8443/api/mcp', 'bad']) {
    expect(() => checkDiscovery(site, { ...resource, resource: invalid }, auth)).toThrow();
  }
  for (const invalid of [{ issuer: local }, { authorization_endpoint: local + '/api/oauth/authorize' },
    { registration_endpoint: '' }, { token_endpoint: '' }, { scopes_supported: ['other'] },
    { code_challenge_methods_supported: [] }]) {
    expect(() => checkDiscovery(site, resource, { ...auth, ...invalid })).toThrow();
  }
});

it('checks both well-known routes on this origin without sending credentials or following redirects', async () => {
  const [resource, auth] = discovery(site);
  vi.stubGlobal('window', { location: { origin: site } });
  const request = vi.fn().mockResolvedValueOnce(Response.json(resource)).mockResolvedValueOnce(Response.json(auth));
  vi.stubGlobal('fetch', request);
  const { signal } = new AbortController();
  expect((await discoverMcp(signal)).endpoint).toBe(resource.resource);
  expect(request.mock.calls.map(([path]) => path)).toEqual([
    '/.well-known/oauth-protected-resource/api/mcp', '/.well-known/oauth-authorization-server',
  ]);
  for (const [, init] of request.mock.calls) {
    expect(init).toEqual({ credentials: 'omit', redirect: 'error', cache: 'no-store', signal });
  }
  await expect(discoverMcp(signal)).rejects.toThrow(/discovery/);
});

it('separates first-time setup from a second login and checks access without reading content', () => {
  const address = checkDiscovery(site, ...discovery(site));
  const codex = agentSetup('codex', address);
  expect(codex.code).toBe('codex mcp add set --url "' + address.endpoint + '"');
  expect(codex.login).toBe('codex mcp login set --scopes mcp:read');
  expect(agentSetup('claude', address).code).toContain('mcp add --transport http');
  expect(agentSetup('hermes', address).code).toContain('--auth oauth');
  expect(JSON.parse(agentSetup('cursor', address).code)).toEqual({ mcpServers: { set: { url: address.endpoint } } });
  expect(agentSetup('any', address).code).toBe(address.endpoint);
  expect(permissionPrompt).toContain('only get_agent_permissions');
});

it('does not offer local addresses for a remote ChatGPT connector', () => {
  for (const origin of [local, 'https://10.2.3.4', 'https://set.local', 'https://[::1]', 'http://host.example.org']) {
    expect(agentSetup('chatgpt', checkDiscovery(origin, ...discovery(origin))).code).toBe('');
  }
  expect(agentSetup('chatgpt', checkDiscovery(site, ...discovery(site))).code).toBe(site + '/api/mcp');
});

it('prepares a read-only setup request bound to a workspace and an explicit first task', () => {
  const id = '10000000-0000-4000-8000-000000000001';
  const address = checkDiscovery(site, ...discovery(site));
  const basic = setupRequest(address, 'check', id);
  expect(basic).toContain(site + '/api/mcp');
  expect(basic).toContain(id);
  expect(basic).toContain('mcp:read only');
  expect(basic).toContain('Do not read workspace content');
  expect(basic).not.toMatch(/list_my_tasks|list_pages|write|mcp:drafts/);
  expect(setupRequest(address, 'pages', id)).toContain('only list_pages');
  expect(setupRequest(address, 'lesson', id)).toContain('only get_next_learning_step');
  expect(setupRequest(address, 'tasks', id)).toContain('only list_my_tasks');
  expect(setupRequest(address, 'tasks', 'untrusted name')).toBe('');
  const http = 'http://test.example.org';
  expect(setupRequest(checkDiscovery(http, ...discovery(http)), 'check')).toBe('');
  expect(setupRequest(checkDiscovery(local, ...discovery(local)), 'check')).toContain(local);
  const task = { name: 'set/test', title: 'Task', description: 'Test', tool: 'list_pages', request: 'List pages.' };
  expect(taskRequest(id, task, true)).toContain('Stop unless the installation ID is ' + id);
  expect(taskRequest(id, task, false)).not.toContain('get_agent_permissions');
});
