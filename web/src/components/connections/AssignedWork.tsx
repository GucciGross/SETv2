import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ChevronDown, RefreshCw } from 'lucide-react';
import { api, ApiError } from '../../lib/api';
import { uuid } from '../../lib/utils';
import { useApiResource } from '../../lib/useApiResource';
import { useApp } from '../../stores/app';
import { confirmDialog } from '../Confirm';
import type { Connection } from './MyAccess';
import Snippet from './Snippet';

const states = {
  pending: 'Waiting for agent', accepted: 'Accepted', running: 'In progress',
  completed: 'Completed', declined: 'Declined', cancelled: 'Cancelled',
};
type Work = {
  id: string; requestId: string; summary: string; instructions: string; dueAt: string;
  version: number; state: keyof typeof states; reply: string | null; request: string;
};
const active = (item: Work) => ['pending', 'accepted', 'running'].includes(item.state);
const action = 'inline-flex min-h-11 items-center gap-1.5 font-medium text-set-accent hover:underline';
function tomorrow() {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  date.setMinutes(0, 0, 0);
  return new Date(+date - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export default function AssignedWork({ spaceId, agent, open }: { spaceId: string; agent: Connection; open: boolean }) {
  const userId = useApp(s => s.user?.id);
  const [composing, compose] = useState(!agent.hasAssignments);
  const [offset, page] = useState(0);
  const [expanded, expand] = useState('');
  const [instructions, edit] = useState('');
  const [due, schedule] = useState(tomorrow);
  const [busy, lock] = useState(false);
  const [message, report] = useState('');
  const [error, warn] = useState('');
  const retry = useRef<{ key: string; requestId: string } | undefined>(undefined);
  const root = '/spaces/' + spaceId + '/mcp/mine/' + agent.id + '/handoffs';
  const { data, loading, error: offline, reload } = useApiResource<{ items: Work[]; more: boolean }>(
    open ? root + '?offset=' + offset : null);
  const tool = (name: string, args: object) =>
    api.post<{ result: { id: string; state: string } }>('/v1/spaces/' + spaceId + '/tools/' + name, { arguments: args });
  const [until, watch] = useState(0);
  function refresh() {
    watch(Date.now() + 120_000);
    reload();
  }
  useEffect(() => {
    if (!open) return;
    watch(Date.now() + 120_000);
    window.addEventListener('focus', reload);
    return () => window.removeEventListener('focus', reload);
  }, [open, reload]);
  useEffect(() => {
    if (!open || loading || offline || busy || document.hidden || Date.now() > until || !data?.items.some(active)) return;
    const timer = window.setTimeout(reload, 8000);
    return () => window.clearTimeout(timer);
  }, [open, loading, offline, busy, until, data, reload]);

  function received(id: string) {
    retry.current = undefined;
    compose(false);
    edit('');
    expand(id);
    page(0);
    warn('');
    report('Assignment saved in SET.');
  }
  // A request can commit before the response is lost. Reconcile by request ID
  // on refresh and reuse that ID on an unchanged resubmission.
  useEffect(() => {
    if (busy || offline || !retry.current) return;
    const match = data?.items.find(item => item.requestId === retry.current?.requestId);
    if (match) received(match.id);
  }, [busy, data, offline]);

  async function assign(event: FormEvent) {
    event.preventDefault();
    if (!userId || !agent.canAssign || busy || !instructions.trim()) return;
    const dueAt = new Date(due);
    if (!Number.isFinite(+dueAt) || +dueAt <= Date.now()) {
      warn('Choose a future due date.');
      return;
    }
    const text = instructions.trim();
    const key = JSON.stringify([text, due]);
    if (retry.current?.key !== key) retry.current = { key, requestId: uuid() };
    lock(true);
    warn('');
    report('');
    try {
      const { result } = await tool('create_handoff', {
        requestId: retry.current.requestId, agentId: agent.id, recipientId: userId, requireMcpReply: true,
        summary: text.replace(/\s+/g, ' ').slice(0, 120), instructions: text, dueAt: dueAt.toISOString(),
      });
      received(result.id);
      refresh();
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) warn('Access changed. Refresh connections before assigning work.');
      else warn('Couldn’t confirm the assignment. Refresh the list or retry with the same details.');
    } finally { lock(false); }
  }

  async function cancel(item: Work) {
    if (busy || !await confirmDialog({ title: 'Cancel this assignment?', body: item.summary,
      confirmLabel: 'Cancel assignment', danger: true })) return;
    lock(true);
    warn('');
    report('');
    try {
      await tool('cancel_handoff', { id: item.id, version: item.version, note: 'Cancelled by the sender.' });
      report('Assignment cancelled.');
    } catch {
      warn('Couldn’t confirm cancellation. Review the latest status before trying again.');
    } finally { lock(false); refresh(); }
  }

  if (!open) return null;
  return <section aria-label="Assigned work" className="py-3">
    {agent.canAssign && !composing && <button type="button" className={action}
      onClick={() => { compose(true); report(''); warn(''); }}>New assignment</button>}
    {agent.canAssign && composing && <form onSubmit={assign}>
      <label className="block font-medium">Instructions for {agent.name}
        <textarea className="set-input mt-1 w-full resize-y text-base font-normal" rows={3} maxLength={2000}
          required disabled={busy} value={instructions} placeholder="What should the agent return?"
          onChange={e => { retry.current = undefined; edit(e.target.value); warn(''); report(''); }}/>
      </label>
      <label className="mt-2 block w-fit max-w-full font-medium">Due (your time)
        <input type="datetime-local" className="set-input mt-1 block min-h-11 min-w-0 max-w-full text-base font-normal"
          required disabled={busy} value={due}
          onChange={e => { retry.current = undefined; schedule(e.target.value); warn(''); report(''); }}/>
      </label>
      <p className="my-3 text-set-dim">Your agent must check its SET inbox. Slack also gets a card if you’ve subscribed to handoffs.</p>
      <button type="submit" disabled={busy || !instructions.trim() || !due || !userId} className="set-btn-primary min-h-11">
        {busy ? 'Saving…' : retry.current ? 'Retry assignment' : 'Assign to agent'}
      </button>
    </form>}
    {message && <p role="status" className="sr-only">{message}</p>}
    {error && <p role="alert" className="mt-3 text-set-err">{error}</p>}
    <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3">
      <h4 className="font-semibold">Recent assignments</h4>
      <button type="button" className={action} disabled={busy || loading} onClick={refresh}>
        <RefreshCw size={14} aria-hidden/>Refresh assignments
      </button>
    </div>
    {offline ? <p role="alert">Couldn’t load assignments. Refresh to try again.</p>
      : !data ? <p role="status">Loading assignments…</p>
      : !data.items.length ? <p className="text-set-dim">No assignments yet.</p>
      : <ul className="divide-y divide-set-border">
        {data.items.map(item => <li key={item.id} className="py-2">
          <button type="button" className="flex min-h-11 w-full items-center justify-between gap-3 text-left"
            aria-expanded={expanded === item.id} onClick={() => expand(expanded === item.id ? '' : item.id)}>
            <span className="min-w-0"><span className="block font-medium">{item.summary}</span>
              <span className="text-set-dim" aria-live="polite">{states[item.state]} · Due {new Date(item.dueAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</span>
            </span>
            <ChevronDown size={16} aria-hidden className={'shrink-0 ' + (expanded === item.id ? 'rotate-180' : '')}/>
          </button>
          {expanded === item.id && <>
            {item.instructions !== item.summary && <p className="mt-2 whitespace-pre-wrap">{item.instructions}</p>}
            {item.reply && <div className="mt-2 rounded-lg bg-set-bg p-3">
              <p className="font-medium">Agent reply</p>
              <p className="mt-1 whitespace-pre-wrap">{item.reply}</p>
            </div>}
            {active(item) && <>
              {agent.canAssign && <Snippet preview label="Copy agent prompt" value={item.request}/>}
              <button type="button" className={action} disabled={busy} onClick={() => void cancel(item)}>Cancel assignment</button>
            </>}
          </>}
        </li>)}
      </ul>}
    {(offset > 0 || data?.more) && <div className="flex gap-5">
      {offset > 0 && <button type="button" className={action} onClick={() => page(offset - 10)}>Newer assignments</button>}
      {data?.more && <button type="button" className={action} onClick={() => page(offset + 10)}>Older assignments</button>}
    </div>}
  </section>;
}
