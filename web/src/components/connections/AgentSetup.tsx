import { useEffect, useState } from 'react';
import { CheckCircle2, ExternalLink, Loader2, RefreshCw } from 'lucide-react';
import { type Address, type Client, SignInIssue, agentSetup, clients, discoverMcp, firstTasks, permissionPrompt, setupRequest, type FirstTask } from '../../lib/connectionSetup';
import Snippet from './Snippet';
import { AgentDesk } from '../scenery/AgentDesk';

async function checkEndpoint(address: Address, signal: AbortSignal) {
  // Check the public challenge from the current origin without sending a
  // session, following a redirect or submitting a registration or a decision.
  const response = await fetch('/api/mcp', {
    method: 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store', signal,
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'SET setup', version: '1' } } }),
  });
  if (response.status === 404) throw new SignInIssue('Agent sign-in is unavailable. Ask your admin to check MCP.',
    'POST /api/mcp returned HTTP 404. Check that MCP is enabled and the route is available.');
  const challenge = response.headers.get('www-authenticate') ?? '';
  if (response.status !== 401 || !/^Bearer /i.test(challenge) ||
      !challenge.includes('resource_metadata="' + address.origin + '/.well-known/oauth-protected-resource"')) {
    throw new SignInIssue('SET couldn’t verify agent sign-in. Ask your admin to check the connection.',
      'The sign-in challenge was missing or invalid. Check that the proxy forwards /api/mcp and WWW-Authenticate.');
  }
}

export function useEndpoint(testOnMount = false) {
  const [attempt, setAttempt] = useState(testOnMount ? 1 : 0);
  const [address, setAddress] = useState<Address>();
  const [error, setError] = useState<{ message: string; details?: string }>();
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
        if (current) setError(controller.signal.aborted ? { message: 'The sign-in check timed out. Try again.' } :
          e instanceof SignInIssue ? { message: e.guidance, details: e.message }
            : { message: 'Couldn’t reach SET. Check your connection and try again.' });
      } finally { window.clearTimeout(timeout); }
    }
    void load();
    return () => { current = false; controller.abort(); window.clearTimeout(timeout); };
  }, [attempt]);
  return { address, error, verified: attempt > 0 && !!address,
    retry: () => { setAddress(undefined); setError(undefined); setAttempt(n => n + 1); } };
}

export default function AgentSetup({ workspace, spaceId, onCopy, paths = true, canEdit = true, replies, waiting, startAssignment }: {
  workspace?: string; spaceId?: string; onCopy?: () => void; paths?: boolean; canEdit?: boolean;
  replies?: boolean; waiting?: boolean; startAssignment?: boolean;
}) {
  const Heading = workspace ? 'h3' : 'h1';
  const [client, setClient] = useState<Client | 'ask'>('ask');
  const [choice, setTask] = useState<FirstTask>(replies || startAssignment ? 'replies' : 'check');
  const { address, error, retry } = useEndpoint(true);
  const checking = !address && !error;
  const ask = client === 'ask';
  const insecure = address && !address.local && !address.endpoint.startsWith('https:');
  const offerReplies = canEdit && address?.supportsReply;
  const task = choice === 'replies' && !offerReplies ? 'check' : choice;
  const request = address && setupRequest(address, task, spaceId);
  const replyAccess = task === 'replies';
  const manual = address && !ask && agentSetup(client, address, replyAccess);

  return <section className="set-card min-w-0 p-4 text-sm leading-relaxed sm:p-6 [overflow-wrap:anywhere]" aria-labelledby="agent-setup">
    <AgentDesk signal={error || insecure ? 'issue' : checking || waiting ? 'waiting' : 'idle'}>
      <Heading id="agent-setup" className="set-display text-xl sm:text-2xl">Connect an agent</Heading>
      <button type="button" onClick={retry} disabled={checking}
        className="inline-flex min-h-11 items-center gap-2 font-medium text-set-accent hover:underline">
        {checking ? <Loader2 className="motion-safe:animate-spin" size={15} aria-hidden/> : <RefreshCw size={15} aria-hidden/>}
        {checking ? 'Checking address…' : error ? 'Try again' : 'Check address'}
      </button>
    </AgentDesk>
    {error && <>
      <p role="alert" className="mt-2 text-set-err">{error.message}</p>
      {error.details && <details>
        <summary className="min-h-11 cursor-pointer py-3 font-medium text-set-accent">Server details</summary>
        <p className="select-text text-set-dim">{error.details}</p>
      </details>}
    </>}
    {checking && <p role="status" className="mt-2 text-set-dim">Checking SET sign-in…</p>}
    {address && <>
      <div role="status" className="flex items-center gap-2 text-set-dim">
        <CheckCircle2 size={16} className="shrink-0 text-set-ok" aria-hidden/>
        <span>{address.origin}{address.local && ' · This computer only'}<span className="sr-only"> · Sign-in address verified</span></span>
      </div>
      {address.alias && <p className="mt-1 text-set-dim">Use this exact address to sign in.</p>}
      {insecure ? <p role="alert" className="mt-3 text-set-warn">
        Open SET over trusted HTTPS before connecting on a network.
      </p> : <>
        <div className="mt-5 grid gap-4 sm:grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))]">
          <label className="min-w-0 font-medium">Setup method
            <select value={client} onChange={e => setClient(e.target.value as typeof client)}
              className="set-input mt-1 block min-h-11 w-full text-base">
              <option value="ask">Ask my agent</option>
              {Object.entries(clients).map(([id, title]) => <option key={id} value={id}>{title}</option>)}
            </select>
          </label>
          {ask && <label className="min-w-0 font-medium">First task
            <select value={task} onChange={e => setTask(e.target.value as FirstTask)}
              className="set-input mt-1 block min-h-11 w-full text-base">
              {Object.entries(firstTasks).map(([id, title]) => (paths || id !== 'lesson') && (offerReplies || id !== 'replies') &&
                <option key={id} value={id}>{title}</option>)}
            </select>
          </label>}
          {manual && manual.code && offerReplies && <label className="min-w-0 font-medium">Access
            <select value={replyAccess ? 'replies' : 'check'} onChange={e => setTask(e.target.value === 'replies' ? 'replies' : 'check')}
              className="set-input mt-1 block min-h-11 w-full text-base">
              <option value="check">Read only</option>
              <option value="replies">Read and reply</option>
            </select>
          </label>}
        </div>
        {ask && <p className="mt-3 text-set-dim">{task === 'replies'
          ? 'Your agent can answer assignments without editing pages. You may need to sign in again.'
          : (replies || startAssignment) && !offerReplies ? 'This address doesn’t offer reply access. You can still check read access.'
          : 'If your agent can’t add MCP servers, select your app above.'}</p>}
        {manual && <ClientInstructions key={client + task} address={address} client={client as Client}
          setup={manual} existing={!!replies} replyAccess={replyAccess} onCopy={onCopy}/>}
        {(ask || (manual && manual.code)) && <p className="mt-3">
          Confirm the app and return address. Choose {workspace ? <strong>{workspace}</strong> : 'your workspace'} and <strong>{replyAccess ? 'Read and reply' : 'Read only'}</strong>. Leave private drafts off.
        </p>}
        {ask && (request ? <Snippet value={request} label="Copy setup request" preview onCopy={onCopy}/>
          : <p role="alert" className="mt-3">Reopen the workspace or select your app for manual setup.</p>)}
        {manual && manual.code && !workspace && <details className="mt-2">
          <summary className="cursor-pointer py-3 font-medium text-set-accent">Verify access in your app</summary>
          <Snippet value={permissionPrompt} label="Copy test prompt"/>
        </details>}
      </>}
    </>}
  </section>;
}

function ClientInstructions({ address, client, setup, existing, replyAccess, onCopy }: {
  address: Address; client: Client; setup: ReturnType<typeof agentSetup>;
  existing: boolean; replyAccess: boolean; onCopy?: () => void;
}) {
  const loginFirst = existing && !!setup.login;
  const add = <Snippet onCopy={onCopy} value={setup.code} label={setup.code === address.endpoint ? 'Copy MCP address' : 'Copy setup'}/>;
  const login = setup.login && <Snippet onCopy={onCopy} value={setup.login} label="Copy sign-in command"/>;
  return <>
    <p className="mt-2 text-set-dim">{loginFirst
      ? <>Run <code>codex mcp list</code>. Check the address for <code>set</code> before signing in again.</>
      : setup.hint}{' '}
      {(client !== 'any' || window.location.pathname !== '/agents') && <a className="inline-flex items-center gap-1 underline underline-offset-4 hover:text-set-text"
        href={setup.docs} target="_blank" rel="noreferrer">{client === 'any' ? 'MCP guide' : 'App guide'} <ExternalLink size={12} aria-hidden/></a>}
    </p>
    {setup.code && <>
      {loginFirst ? login : add}
      {login && <details>
        <summary className="min-h-11 cursor-pointer py-3 font-medium text-set-accent">
          {loginFirst ? 'Add SET to Codex' : 'Sign in to an existing connection'}
        </summary>
        {!loginFirst && <p className="text-set-dim">Check the address before signing in again.</p>}
        {loginFirst ? add : login}
      </details>}
      {replyAccess && <p className="mt-2 text-set-dim">
        {!login && <>If the app asks for scopes, use <code>mcp:read mcp:reply</code>.{' '}</>}
        Each sign-in creates a separate connection.
      </p>}
      {setup.code !== address.endpoint && <details>
        <summary className="cursor-pointer py-2 text-set-dim">MCP address</summary>
        <Snippet onCopy={onCopy} value={address.endpoint} label="Copy MCP address"/>
      </details>}
    </>}
  </>;
}
