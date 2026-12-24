import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowRight, CheckCircle2, RefreshCw } from 'lucide-react';
import { agentSetup, clients, permissionPrompt, type Client } from '../../lib/connectionSetup';
import { useApp } from '../../stores/app';
import { ClientInstructions, useEndpoint } from './AgentSetup';
import type { Connection, useConnections } from './MyAccess';
import Snippet from './Snippet';
import AskAgent from '../AskAgent';

type Target = { id: string; previous?: string };
type Props = { spaceId: string; workspace: string; list: ReturnType<typeof useConnections>; close: () => void };
const steps = ['Choose app', 'Sign in', 'Verify'];
const secondary = 'set-btn-ghost inline-flex min-h-11 items-center gap-1.5 text-sm';
const primary = 'set-btn-primary inline-flex min-h-11 items-center justify-center gap-2';
function scope(agent: Connection) {
  return (agent.mcpScope?.includes('mcp:write') ? 'Read and write' : 'Read only') +
    (agent.mcpScope?.includes('mcp:drafts') ? ' · Includes private drafts and study notes' : '');
}

export default function AgentWizard({ spaceId, workspace, list, close }: Props) {
  const { address, error, retry } = useEndpoint(true);
  const [client, select] = useState<Client>('any');
  const [connecting, setConnecting] = useState(false);
  const [target, setTarget] = useState<Target>();
  const heading = useRef<HTMLHeadingElement>(null);
  const { data, loading, error: listError, reload } = list;
  const paths = useApp(s => s.surfaces.paths);
  const agents = data?.connections?.filter(c => c.mcpScope) ?? [];
  const agent = agents.find(c => c.id === target?.id);
  const unavailable = !!listError || (!loading && !data?.connections);
  const step = target ? 2 : connecting ? 1 : 0;
  const blocked = agent && (agent.policy === 'paused' || !agent.canCheck);
  const check = agent?.permissionCheck;
  const fresh = check && check.at !== target?.previous;
  const verified = !!(fresh && check.ok && !blocked && !unavailable);
  const setup = address && agentSetup(client, address);
  const insecure = address && !address.local && !address.endpoint.startsWith('https:');
  const [watchUntil, watch] = useState(0);

  useEffect(() => { heading.current?.focus(); }, [step]);
  // Only observe the member's own setups while this screen is in use.
  // Sign-in, consent and the permission call must all come from their client.
  useEffect(() => {
    if (!connecting || unavailable || verified || blocked || loading || document.hidden || Date.now() >= watchUntil) return;
    const timer = window.setTimeout(reload, 4000);
    return () => window.clearTimeout(timer);
  }, [connecting, unavailable, verified, blocked, loading, reload, watchUntil, data]);

  function refresh() {
    watch(Date.now() + 120000);
    reload();
  }

  return <section aria-label="Guided agent setup" className="set-card min-w-0 p-4 text-sm leading-relaxed [overflow-wrap:anywhere] sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-x-4">
      <h3 className="text-xl font-semibold">Connect an agent</h3>
      <button type="button" className={secondary} onClick={close}>Exit guide</button>
    </div>
    <ol aria-label="Setup progress" className="mt-4 flex gap-2">
      {steps.map((label, i) => <li key={label} aria-current={i === step ? 'step' : undefined}
        className={`flex-1 border-t-2 pt-2 text-xs font-semibold sm:text-sm ${i <= step ? 'border-set-accent text-set-text' : 'border-set-border text-set-dim'}`}>
        {i + 1}. {label}
      </li>)}
    </ol>
    <h4 ref={heading} tabIndex={-1} className="mt-6 text-lg font-semibold focus:outline-none">
      {step === 0 ? 'Which app will you use?' : step === 1 ? 'Add SET to ' + (client === 'any' ? 'your app' : clients[client])
        : verified ? 'Connection verified' : 'Check the connection'}
    </h4>
    {step === 0 && <>
      <p className="mt-1 text-set-dim">Use an external app with <strong className="text-set-text">{workspace}</strong>. To chat inside SET instead, <Link className="underline" to="?tab=providers">set up Copilot</Link>.</p>
      <label className="mt-4 block font-medium" htmlFor="wizard-client">MCP client</label>
      <select id="wizard-client" value={client} onChange={e => select(e.target.value as Client)}
        className="set-input mt-1 min-h-11 w-full text-base">
        {Object.entries(clients).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
      </select>
      {error ? <p role="alert" className="mt-3 text-set-err">{error} <button type="button" className="min-h-11 underline" onClick={retry}>Check again</button></p>
        : insecure ? <p role="alert" className="mt-3">Open SET with a trusted HTTPS address before connecting over the network.</p>
        : !address ? <p role="status" className="mt-3">Checking SET’s sign-in address…</p>
        : !setup?.code ? <p role="status" className="mt-3">{setup?.hint}</p>
        : <div role="status" className="mt-4 flex items-start gap-2">
          <CheckCircle2 className="mt-1 shrink-0 text-set-ok" size={16} aria-hidden/>
          <div>Sign-in endpoint verified<p className="text-set-dim">{address.origin}{address.local && ' · This computer only'}</p></div>
        </div>}
      <button className={primary + ' mt-5'} type="button" disabled={!setup?.code || !!insecure}
        onClick={() => { setConnecting(true); refresh(); }}>Continue to sign-in <ArrowRight size={16} aria-hidden/></button>
    </>}
    {step === 1 && address && <>
      <ClientInstructions address={address} client={client}/>
      <p className="my-3">Sign in from your app. Confirm its name and return address, choose <strong>{workspace}</strong>, then allow read-only access. Leave private drafts off.</p>
      <h5 className="mt-5 border-t border-set-border pt-4 font-semibold">Which installation did you authorize?</h5>
      {!unavailable && !agents.length && <p className="mt-1 text-set-dim">Waiting for sign-in. If you already signed in, check the account and workspace in your app.</p>}
      {!unavailable && agents.map(a => <button type="button" key={a.id} disabled={loading}
        className="flex min-h-11 w-full items-center justify-between gap-2 border-b border-set-border py-3 text-left hover:text-set-accent"
        onClick={() => { setTarget({ id: a.id, previous: a.permissionCheck?.at }); refresh(); }}>
        <span className="min-w-0"><strong>{a.name}</strong> · {scope(a)}{a.policy === 'paused' && ' · Paused'}
          <span className="mt-1 block font-mono text-xs text-set-dim">{a.id}</span>
        </span><ArrowRight size={16} aria-hidden className="shrink-0"/>
      </button>)}
    </>}
    {target && !unavailable && <>
      {!agent ? <p role="status">{loading ? 'Checking access…' : 'This installation is no longer connected. Go back and sign in again.'}</p>
        : <>
          <p className="mt-1"><strong>{agent.name}</strong> · {scope(agent)} · {workspace}</p>
          <p className="mt-1 select-text font-mono text-xs text-set-dim">{agent.id}</p>
          {blocked ? <p className="mt-4" role="alert">{agent.policy === 'paused' ? 'This agent is paused.' : 'Permission checks are disabled for this agent.'} Ask your workspace owner about access.</p>
          : verified ? <div className="mt-4">
            <p role="status" className="flex items-center gap-2 font-semibold text-set-ok"><CheckCircle2 size={17} aria-hidden/>Permission check passed</p>
            <p className="mt-2">Match the ID above with the ID in your app. You can disconnect it at any time in <Link className="underline" to="?tab=mcp&connect=access">My access</Link>.</p>
            {paths && agent.canSuggest && <div className="mt-3"><AskAgent spaceId={spaceId}/></div>}
          </div> : <>
            <p className="mt-4">Send this prompt in your app now. It asks only for permissions and the installation ID.</p>
            <Snippet label="Copy test prompt" value={permissionPrompt}/>
            <p role="status" className="mt-3 text-set-dim">{fresh ? 'Permission check failed. Review access in your app and send the prompt again.'
              : 'Waiting for a new check from this installation. If your app reports a different ID, go back and select it.'}</p>
          </>}
        </>}
    </>}
    {connecting && <>
      {unavailable && <p className="mt-3 text-set-err" role="alert">Couldn’t confirm your connections. Refresh to try again.</p>}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <button className={secondary} type="button" onClick={() => { if (target) { setTarget(undefined); refresh(); } else setConnecting(false); }}><ArrowLeft size={15} aria-hidden/>Back</button>
        {verified ? <button type="button" className={primary} onClick={close}>Done</button>
          : <button className={secondary} type="button" disabled={loading} onClick={refresh}><RefreshCw size={15} aria-hidden/>Refresh connections</button>}
      </div>
    </>}
  </section>;
}
