import { createHmac } from 'node:crypto';
import { config } from '../config.js';
import { ensureBootstrapProvider, getProvider, MANAGED, providerPresets } from './router.js';

// Confirm a server-selected destination without returning its key, custom
// name, private URL path or query. Changing the model or endpoint invalidates
// consent. Never consult a personal Copilot sign-in for these requests.
export async function workspaceDestination(spaceId: string, purpose: 'draft' | 'assignment') {
  await ensureBootstrapProvider(spaceId);
  const provider = await getProvider(spaceId);
  if (!provider || provider.space_id !== spaceId) return null;
  const endpoint = new URL(provider.base_url);
  if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password) return null;
  const preset = providerPresets().find(p => p.baseUrl === provider.base_url.replace(/\/+$/, ''));
  const label = provider.name === MANAGED ? MANAGED : preset?.name ?? endpoint.host;
  const id = createHmac('sha256', config.jwtSecret).update(JSON.stringify([
    purpose === 'draft' ? 'page-draft-provider-v1' : 'agent-assignment-provider-v1', spaceId, provider.id, provider.name, label, provider.base_url,
    provider.chat_model, provider.api_key, provider.operator_managed,
  ])).digest('hex');
  return { provider, info: { id, label } };
}
