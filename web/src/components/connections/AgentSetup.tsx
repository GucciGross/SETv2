import { useEffect, useState } from 'react';
import { CheckCircle2, ExternalLink, Loader2, RefreshCw } from 'lucide-react';
import { Link } from 'react-router-dom';
import { type Address, type Client, agentSetup, clients, discoverMcp, permissionPrompt } from '../../lib/connectionSetup';
import Snippet from './Snippet';

async function checkEndpoint(address: Address, signal: AbortSignal) {
  // Check the public challenge from the current origin without sending a
  // session, following a redirect or submitting a registration or a decision.
  const response = await fetch('/api/mcp', {
    method: 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store', signal,
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'SET setup', version: '1' } } }),
  });
  if (response.status === 404) throw new Error('MCP is disabled or the /api/mcp route is missing. Check with the server operator.');
  const challenge = response.headers.get('www-authenticate') ?? '';
  if (response.status !== 401 || !/^Bearer /i.test(challenge) ||
      !challenge.includes('resource_metadata="' + address.origin + '/.well-known/oauth-protected-resource"')) {
    throw new Error('SET’s sign-in challenge was missing. Check that the proxy forwards /api/mcp and WWW-Authenticate.');
  }
}

function useEndpoint() {
  const [attempt, setAttempt] = useState(0);
  const [address, setAddress] = useState<Address>();
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 10000);
    let current = true;
    async function load() {
      try {
        const value = await discoverMcp(controller.signal);
        if (attempt > 0) await checkEndpoint(value, controller.signal);
        if (current) setAddress(value);
      } catch (e) {
        if (current) setError(controller.signal.aborted ? 'The endpoint check timed out. Check your connection.' :
          e instanceof Error && !(e instanceof TypeError) ? e.message : 'Couldn’t reach SET. Check your network or proxy.');
      } finally { window.clearTimeout(timeout); }
    }
    void load();
    return () => { current = false; controller.abort(); window.clearTimeout(timeout); };
  }, [attempt]);
  return { address, error, verified: attempt > 0 && !!address,
    retry: () => { setAddress(undefined); setError(''); setAttempt(n => n + 1); } };
}

export default function AgentSetup({ workspace, installations }: { workspace?: string; installations?: number }) {
  const [client, setClient] = useState<Client>('any');
  const { address, error, verified, retry } = useEndpoint();
  const setup = address && agentSetup(client, address);
  const checking = !address && !error;
  return <section className="set-card min-w-0 p-4 text-sm leading-relaxed sm:p-6 [overflow-wrap:anywhere]" aria-labelledby="agent-setup">
    <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <h3 id="agent-setup" className="text-xl font-semibold">Connect an agent</h3>
      <button type="button" onClick={retry} disabled={checking}
        className="inline-flex min-h-11 items-center gap-2 font-medium text-set-accent hover:underline">
        {checking ? <Loader2 className="motion-safe:animate-spin" size={15} aria-hidden/> : <RefreshCw size={15} aria-hidden/>}
        {checking ? 'Checking address…' : error ? 'Try again' : 'Check endpoint'}
      </button>
    </header>
    {error && <p role="alert" className="mt-2 text-set-err">{error}</p>}
    {address && setup && <>
      <div role="status" className="flex items-center gap-2 text-set-dim">
        <CheckCircle2 size={16} className="shrink-0 text-set-ok" aria-hidden/>
        {verified ? 'Discovery and sign-in challenge verified' : 'OAuth discovery ready'}
        {address.local && ' · This computer only'}
      </div>
      {address.alias && <p className="mt-1 text-set-dim">SET uses {address.origin} for sign-in. Use that exact address in your client.</p>}
      {!address.local && !address.endpoint.startsWith('https:') && <p role="alert" className="mt-2 text-set-warn">
        Use a trusted HTTPS address before signing in over a network.
      </p>}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <label htmlFor="set-agent-client" className="font-semibold">1. Choose your app</label>
        <select id="set-agent-client" value={client} onChange={e => setClient(e.target.value as Client)}
          className="set-input min-h-11 w-full sm:!w-56">
          {Object.entries(clients).map(([id, title]) => <option key={id} value={id}>{title}</option>)}
        </select>
      </div>
      <p className="mt-2 text-set-dim">{setup.hint}{' '}
        <a className="inline-flex items-center gap-1 underline underline-offset-4 hover:text-set-text"
          href={setup.docs} target="_blank" rel="noreferrer">{client === 'any' ? 'MCP guide' : 'App guide'} <ExternalLink size={12} aria-hidden/></a>
      </p>
      {setup.code && <>
        <Snippet key={setup.code} value={setup.code} label={setup.code === address.endpoint ? 'Copy MCP address' : 'Copy setup'}/>
        {setup.login && <details>
          <summary className="cursor-pointer py-2 font-medium text-set-accent">Already added SET or sign-in didn’t start?</summary>
          <p className="text-set-dim">If the address matches, run this only when you need to sign in again. Skip it if you’re connected.</p>
          <Snippet value={setup.login} label="Copy sign-in command"/>
        </details>}
        {setup.code !== address.endpoint && <details>
          <summary className="cursor-pointer py-2 text-set-dim">MCP address</summary>
          <Snippet value={address.endpoint} label="Copy MCP address"/>
        </details>}
        <h4 className="mt-5 font-semibold">2. Sign in to SET</h4>
        <p className="mt-1 text-set-dim">Check the app name and return address. Choose {workspace ? <strong className="text-set-text">{workspace}</strong> : 'your workspace'} and start with read-only access. Leave private drafts off.</p>
        <h4 className="mt-5 font-semibold">3. Check access in your agent</h4>
        <p className="mt-1 text-set-dim">Send this prompt to your agent to check its permissions without opening a page.</p>
        <Snippet value={permissionPrompt} label="Copy test prompt"/>
        {workspace && <p role="status" className="mt-3 text-set-dim">
          {installations !== undefined && (installations
            ? `${installations} MCP ${installations === 1 ? 'installation' : 'installations'} authorized. `
            : 'No MCP installations yet. ')}
          Compare the installation ID in{' '}
          <Link className="font-semibold text-set-accent hover:underline" to="?tab=mcp&connect=access">My access</Link>.
        </p>}
      </>}
    </>}
  </section>;
}
