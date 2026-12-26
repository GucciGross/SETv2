import { useState, type FormEvent } from 'react';
import { Copy } from 'lucide-react';
import { api } from '../../lib/api';
import { useApiResource } from '../../lib/useApiResource';
import { toolNames, toolRestrictions, type CatalogTool, type Policy } from '../../lib/toolPolicy';
import { confirmDialog } from '../Confirm';
import ToolPicker from './ToolPicker';

type Agent = {
  id: string; native?: boolean; label: string | null; client_name: string; sponsor: string; usesMcp?: boolean;
  revoked_at: string | null; installed_at: string; synced_at?: string | null; conflicts: number;
  allowed_tools?: string[] | null; review_tools?: string[]; grants: string; policy: Policy;
};
type Options = {
  tools: string[]; backgroundTools?: string[]; reviewable: string[]; catalog?: CatalogTool[]; assignmentTools?: string[]; sourceTools?: string[];
};
type Rights = { edit: boolean; revoke: boolean };
const policies = {
  granted: 'As authorized', observe: 'Read only', pages: 'Read, edit pages and propose merges', paused: 'Paused',
};
type Feedback = { text: string; failed?: boolean };

export default function AgentControls({ spaceId, edit, revoke, refresh }: Rights & {
  spaceId: string; refresh: () => void;
}) {
  const url = `/spaces/${spaceId}/mcp/agents`;
  const { data, error, loading, reload, update } = useApiResource<Options & { agents: Agent[] }>(url);
  const [notice, setNotice] = useState('');
  const current = data?.agents?.filter(a => !a.revoked_at) ?? [];
  const past = data?.agents?.filter(a => a.revoked_at) ?? [];
  function retired(agent: Agent) {
    update(result => ({ ...result, agents: result.agents.map(a =>
      a.id === agent.id ? { ...agent, revoked_at: new Date().toISOString() } : a) }));
    setNotice('Revoked ' + (agent.label || agent.client_name) + '.');
    refresh();
  }
  return <section className="set-card mb-4 min-w-0 p-4 text-sm" aria-labelledby="workspace-agents">
    <h3 id="workspace-agents" className="mb-2 text-base font-semibold">Workspace agents</h3>
    {error && <p role="alert" className="flex flex-wrap items-center gap-3">Couldn’t load agents.
      <button className="set-btn min-h-11" type="button" onClick={reload}>Try again</button>
    </p>}
    {loading && <p role="status">Loading agents…</p>}
    {notice && <p role="status" className="py-2">{notice}</p>}
    {data && !current.length && <p className="text-set-dim">No active installations.</p>}
    {data && current.map(agent => <Installation key={agent.id} agent={agent}
      url={url + '/' + agent.id} edit={edit} revoke={revoke} options={data} retired={retired} />)}
    {!!past.length && <details className="mt-3 border-t border-set-border">
      <summary className="cursor-pointer py-3">Revoked installations ({past.length})</summary>
      {past.map(a => <p className="my-2 break-words text-set-dim" key={a.id}>
        {a.label || a.client_name} · {a.sponsor} · {a.id.slice(0, 8)} · {new Date(a.revoked_at!).toLocaleString()}
      </p>)}
    </details>}
  </section>;
}

function Installation({ agent, url, edit, revoke, options, retired }: Rights & {
  agent: Agent; url: string; options: Options; retired: (agent: Agent) => void;
}) {
  const [saved, setSaved] = useState(agent);
  const [name, setName] = useState(agent.label ?? '');
  const [policy, setPolicy] = useState(agent.policy);
  const [restrict, setRestrict] = useState(agent.allowed_tools != null);
  const [raw, setRaw] = useState(agent.allowed_tools?.join(', ') ?? '');
  const [review, setReview] = useState(agent.review_tools ?? []);
  const [showTools, setShowTools] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>();
  const title = saved.label || saved.client_name;
  const id = agent.id.slice(0, 8);
  const tools = agent.native ? options.backgroundTools ?? [] : options.tools;
  const catalog = options.catalog?.filter(t => tools.includes(t.name)) ?? tools.map(name => ({ name }));
  const levels = agent.native ? { granted: 'Read and reply', paused: 'Paused' } : policies;
  const { allowed, unknown, missing } = toolRestrictions(restrict, raw, review, tools);
  const assignments = agent.usesMcp ? options.assignmentTools ?? [] : [];
  const questions = agent.usesMcp ? options.sourceTools ?? [] : [];
  const invalid = !!(unknown.length || missing.length);
  const dirty = name.trim() !== (saved.label ?? '') || saved.policy !== policy ||
    JSON.stringify(allowed) !== JSON.stringify(saved.allowed_tools ?? null) ||
    JSON.stringify(review) !== JSON.stringify(saved.review_tools ?? []);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!edit || busy || !dirty || invalid) return;
    setBusy(true);
    setFeedback(undefined);
    try {
      const label = name.trim();
      await api.patch(url, { label, policy, allowedTools: allowed, reviewTools: review });
      setSaved({ ...saved, label, policy, allowed_tools: allowed, review_tools: review });
      setName(label);
      setFeedback({ text: 'Saved access for ' + (label || agent.client_name) + '.' });
    } catch {
      setFeedback({ text: 'Couldn’t save permissions. Try again.', failed: true });
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    if (!revoke || busy || !await confirmDialog({
      title: 'Revoke ' + title + '?',
      body: agent.native ? 'This stops pickup and removes this agent’s assignments from the member’s Inbox. Activity history stays in SET.' :
        'Installation ' + id + ' will permanently lose OAuth, API and collection access. Its activity history stays in SET.',
      confirmLabel: 'Revoke installation', danger: true,
    })) return;
    setBusy(true);
    try {
      await api.post(url + '/revoke', {});
      retired(saved);
    } catch {
      setFeedback({ text: 'Couldn’t confirm revocation. Reload the page to check access.', failed: true });
    } finally {
      setBusy(false);
    }
  }

  async function copyId() {
    try {
      await navigator.clipboard.writeText(agent.id);
      setFeedback({ text: 'Installation ID copied.' });
    } catch {
      setFeedback({ text: 'Copy this installation ID manually. ' + agent.id });
    }
  }

  return <form aria-label={title + ' · ' + id} className="min-w-0 border-t border-set-border py-2 [overflow-wrap:anywhere]"
    onSubmit={save} onChange={() => setFeedback(undefined)}>
    <div className="flex min-h-11 flex-wrap items-center gap-x-3 text-xs text-set-dim">
      <strong className="text-sm text-set-text">{agent.client_name}</strong>
      <span>{agent.sponsor} · {agent.grants} {Number(agent.grants) === 1 ? 'grant' : 'grants'}</span>
      <button type="button" title="Copy installation ID" aria-label={'Copy installation ID ' + id}
        className="inline-flex min-h-11 items-center gap-1 font-mono hover:underline" onClick={copyId}>
        {id} <Copy size={12} aria-hidden />
      </button>
      {agent.installed_at && <span>Added {new Date(agent.installed_at).toLocaleString()}</span>}
      {revoke && <button className="min-h-11 text-set-err hover:underline sm:ml-auto" type="button"
        disabled={busy} onClick={disconnect}>Revoke installation</button>}
    </div>
    {!agent.native && <p className="mb-2 text-xs text-set-dim">
      {agent.synced_at ? 'Last sync ' + new Date(agent.synced_at).toLocaleString() : 'No sync confirmed'}
      {!!agent.conflicts && <span className="font-semibold text-set-text"> · {agent.conflicts} {agent.conflicts === 1 ? 'conflict' : 'conflicts'}</span>}
    </p>}
    {edit ? <fieldset className="min-w-0" disabled={busy}>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <label>Display name<input className="set-input mt-1 min-h-11 w-full" maxLength={80} value={name}
          placeholder={agent.client_name} onChange={e => setName(e.target.value)} /></label>
        <label>Access<select className="set-input mt-1 min-h-11 w-full" value={policy}
          onChange={e => setPolicy(e.target.value as Policy)}>
          {Object.entries(levels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
      </div>
      {policy === 'paused' && <p className="mt-2 text-set-dim">{agent.native
        ? 'Pausing turns off pickup. After you restore access, the member can turn it back on.'
        : 'Pausing stops this agent’s tools and subscriptions until you restore access.'}</p>}
      <details onToggle={e => setShowTools(e.currentTarget.open)}>
        <summary className="cursor-pointer py-3 font-medium">{agent.native ? 'Tool permissions' : 'Tool permissions and approvals'}</summary>
        <p className="text-set-dim">These limits apply within the member’s existing access.</p>
        <label className="flex min-h-11 cursor-pointer items-center gap-2">
          <input type="checkbox" checked={restrict} onChange={e => setRestrict(e.target.checked)} />
          Allow only these tools
        </label>
        {restrict && showTools && <ToolPicker raw={raw} update={value => { setRaw(value); setFeedback(undefined); }}
          policy={policy} assignments={assignments} questions={questions} catalog={catalog} />}
        {!agent.native && !!options.reviewable.length && <fieldset className="mt-2">
          <legend className="font-medium">Require approval from {agent.sponsor}</legend>
          <p className="mt-1 text-set-dim">Approval covers only the selected tools. Block other ways to edit the same content if needed.</p>
          <div className="mt-1 grid gap-x-3 sm:grid-cols-2">
            {options.reviewable.map(n => <label className="flex min-h-11 cursor-pointer items-center gap-2" key={n}>
              <input type="checkbox" checked={review.includes(n)}
                onChange={e => setReview(e.target.checked ? [...review, n] : review.filter(v => v !== n))} />
              <span className="first-letter:uppercase">{n.replaceAll('_', ' ')}</span>
            </label>)}
          </div>
        </fieldset>}
      </details>
      {allowed?.length === 0 && <p className="mb-2 font-medium">No tools selected. This blocks every tool.</p>}
      {!restrict && saved.allowed_tools != null && <p className="mb-2 font-medium">Saving removes the tool list. The access level and member’s grant still apply.</p>}
      {!!unknown.length && <p role="alert" className="mb-2 text-set-err">Remove unknown tools under Paste tool names. {unknown.join(', ')}</p>}
      {!!missing.length && <div className="mb-2">
        <p role="alert">Approval requires {missing.join(', ')}.</p>
        <button type="button" className="set-btn my-1 min-h-11" onClick={() => {
          setRaw([...toolNames(raw), ...missing].join(', '));
          setFeedback(undefined);
        }}>Add required tools</button>
      </div>}
      {review.length > 0 && (policy === 'observe' || policy === 'pages') &&
        <p className="mb-2 text-set-dim">This access level blocks approval requests.</p>}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <button type="submit" className="set-btn min-h-11" disabled={invalid || !dirty || busy}>Save</button>
        <span className="text-set-dim" role="status">{busy ? 'Saving…' :
          (allowed === null ? 'Within original grant' : allowed.length === 1 ? '1 tool selected' : allowed.length + ' tools selected') +
          (review.length ? ' · ' + review.length + (review.length === 1 ? ' requires approval' : ' require approval') : '')}</span>
      </div>
    </fieldset> : <p>{title} · {agent.native && policy === 'granted' ? 'Read and reply' : policies[policy]}</p>}
    {feedback && <p role={feedback.failed ? 'alert' : 'status'} className="mt-2 select-text">{feedback.text}</p>}
  </form>;
}
