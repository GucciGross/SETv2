import { mcpEndpoint } from './mcpUrl';

export const clients = {
  any: 'Any MCP client', codex: 'Codex CLI', claude: 'Claude Code', cursor: 'Cursor',
  hermes: 'Hermes', chatgpt: 'ChatGPT',
};
export type Client = keyof typeof clients;
export type Address = { origin: string; endpoint: string; local: boolean; alias: boolean; privateNetwork: boolean };
type Resource = { resource?: string; authorization_servers?: string[] };
type Issuer = { issuer?: string; token_endpoint?: string; authorization_endpoint?: string;
  registration_endpoint?: string; code_challenge_methods_supported?: string[]; scopes_supported?: string[] };

const local = (host: string) => ['localhost', '127.0.0.1', '[::1]'].includes(host);
function privateNetwork(host: string) {
  return local(host) || !host.includes('.') || host.endsWith('.local') ||
    /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|169\.254\.)/.test(host);
}

// Metadata is input, never a list of URLs to fetch. Only accept a different
// origin for the same local server through its configured loopback alias.
export function checkDiscovery(browserOrigin: string, resource: Resource, auth: Issuer): Address {
  const here = new URL(browserOrigin);
  const endpoint = resource?.resource;
  const invalid = 'Check that your server serves SET’s OAuth metadata at /.well-known/ and the API at /api/.';
  if (typeof endpoint !== 'string' || !URL.canParse(endpoint)) throw new Error(invalid);
  const target = new URL(endpoint);
  const origin = target.origin;
  if (!/^https?:\/\/[a-z0-9.:\[\]-]+$/i.test(origin) || endpoint !== mcpEndpoint(origin) ||
    auth?.issuer !== origin || !Array.isArray(resource.authorization_servers) || !resource.authorization_servers.includes(origin) ||
    auth.authorization_endpoint !== origin + '/api/oauth/authorize' || auth.token_endpoint !== origin + '/api/oauth/token' ||
    auth.registration_endpoint !== origin + '/api/oauth/register' ||
    !auth.code_challenge_methods_supported?.includes('S256') || !auth.scopes_supported?.includes('mcp:read')) {
    throw new Error(invalid);
  }
  const alias = origin !== here.origin;
  if (alias && !(local(here.hostname) && local(target.hostname) && here.protocol === target.protocol && here.port === target.port)) {
    throw new Error('SET advertises a different address. Open your trusted SET address or ask the operator to match APP_URL to ' + here.origin + '.');
  }
  return { origin, endpoint, alias, local: local(target.hostname), privateNetwork: privateNetwork(target.hostname) };
}

export async function discoverMcp(signal: AbortSignal) {
  async function read(path: string) {
    const response = await fetch(path, { credentials: 'omit', cache: 'no-store', redirect: 'error', signal });
    if (!response.ok) throw new Error();
    return response.json();
  }
  const [resource, auth] = await Promise.all([
    read('/.well-known/oauth-protected-resource/api/mcp'), read('/.well-known/oauth-authorization-server'),
  ]).catch(() => { throw new Error('Couldn’t load OAuth discovery. Check your connection and the /.well-known/ routes.'); });
  return checkDiscovery(window.location.origin, resource, auth);
}

export function agentSetup(client: Client, address: Address) {
  const { endpoint } = address;
  switch (client) {
    case 'codex': return {
      code: `codex mcp add set --url "${endpoint}"`,
      login: 'codex mcp login set --scopes mcp:read',
      hint: 'Run once in your terminal to add SET and start sign-in. If codex mcp list already shows SET, skip this command.',
      docs: 'https://developers.openai.com/codex/mcp/',
    };
    case 'claude': return {
      code: `claude mcp add --transport http set "${endpoint}"`,
      hint: 'Run in your terminal. In Claude Code, use /mcp to sign in to SET.',
      docs: 'https://code.claude.com/docs/en/mcp',
    };
    case 'cursor': return {
      code: JSON.stringify({ mcpServers: { set: { url: endpoint } } }, null, 2),
      hint: 'Merge the set entry into mcpServers in .cursor/mcp.json. Enable SET in Cursor and sign in.',
      docs: 'https://cursor.com/guides/coding-agent-mcp',
    };
    case 'hermes': return {
      code: `hermes mcp add set --url "${endpoint}" --auth oauth`,
      hint: 'Run on your Hermes gateway. Keep get_agent_permissions enabled when choosing tools.',
      docs: 'https://hermes-agent.nousresearch.com/docs/user-guide/features/mcp/',
    };
    case 'chatgpt': return {
      code: address.privateNetwork || !endpoint.startsWith('https:') ? '' : endpoint,
      hint: address.privateNetwork || !endpoint.startsWith('https:')
        ? 'ChatGPT cannot connect directly to this local address. Use an approved HTTPS endpoint or a secure MCP tunnel, or choose a client running here.'
        : 'Create a custom MCP app with this HTTPS address and OAuth. Check your workspace permissions if that option is unavailable.',
      docs: 'https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt',
    };
    default: return {
      code: endpoint,
      hint: 'Add a remote MCP server in your app. Choose Streamable HTTP and OAuth, then paste this address.',
      docs: '/agents',
    };
  }
}

export const permissionPrompt = 'Call only get_agent_permissions on SET. Report the installation ID, scope and restrictions. Do not read content or change anything.';
