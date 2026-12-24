import { afterEach, expect, it, vi } from 'vitest';
import { agentSetup, checkDiscovery, discoverMcp, permissionPrompt } from './connectionSetup';

afterEach(() => { vi.unstubAllGlobals(); });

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
