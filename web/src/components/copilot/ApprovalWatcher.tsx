import { createContext, useContext, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { ShieldQuestion, Check, X, Loader2 } from 'lucide-react';
import { CopilotChatToolCallsView, type CopilotChatToolCallsViewProps, useAgent } from '@copilotkit/react-core/v2';
import CardApproval from './CardApproval';
import { api, ApiError } from '../../lib/api';
import { receiptText, type ActionReceipt } from '../../lib/inbox';
import { GUIDE_AGENT } from '../../lib/copilot';
import { useApp } from '../../stores/app';
import { approvalKey, approvalReducer, isApprovalStatus, readApproval, executionText, settled, type Approval, type ApprovalDecision, type ApprovalStatus } from '../../lib/approvals';

type Receipt = ActionReceipt;
const receiptFor = (a: Approval) => api.get<Receipt>(`/agent/runs/${a.runId}/approvals/${encodeURIComponent(a.callId)}`);

type Decide = (approval: Approval, decision: ApprovalDecision) => Promise<void>;

const ApprovalContext = createContext<{
  approvals: Approval[];
  decide: Decide;
} | null>(null);

/** Non-visual event bridge. Lives OUTSIDE the popup's open/close lifecycle,
 * but every card is rendered INSIDE its matching chat tool call. */
export function ApprovalProvider({ children }: { children: React.ReactNode }) {
  const { agent } = useAgent({ agentId: GUIDE_AGENT });
  const spaceId = useApp((s) => s.currentSpaceId);
  const userId = useApp(s => s.user?.id);
  const [approvals, dispatch] = useReducer((list: Approval[], event: Parameters<typeof approvalReducer>[1] | null) =>
    event ? approvalReducer(list, event) : [], []);
  // Keep the shell and voice controls mounted. Only the personal approval
  // queue resets when the account changes.
  useLayoutEffect(() => { dispatch(null); }, [userId]);
  const inFlight = useRef(new Set<string>());
  const current = useRef(approvals);
  current.current = approvals;

  useEffect(() => {
    if (!agent) return;
    const subscription = agent.subscribe({
      onCustomEvent: ({ event }) => {
        if (event.name === 'approval_request') {
          const approval = readApproval(event.value, spaceId);
          if (approval) dispatch({ type: 'request', approval });
        } else if (event.name === 'approval_resolved') {
          const value = event.value as Partial<Approval> | undefined;
          if (!value || value.spaceId !== spaceId || !value.runId || !value.callId || !value.threadId || !isApprovalStatus(value.status)) return;
          dispatch({ type: 'update', key: approvalKey(value as Approval), patch: { status: value.status } });
        }
      },
      onRunFinishedEvent: ({ event }) => dispatch({ type: 'end', threadId: event.threadId }),
      onRunErrorEvent: () => dispatch({ type: 'end', threadId: agent.threadId }),
      onRunFinalized: () => dispatch({ type: 'end', threadId: agent.threadId }),
    });
    return () => subscription.unsubscribe();
  }, [agent, spaceId, userId]);

  // Read receipts even if the original event stream died. Never replay a write.
  useEffect(() => {
    const reading = new Set<string>();
    let closed = false;
    const refresh = () => current.current.forEach(async (a) => {
      if (a.spaceId !== spaceId || a.submitting || a.status !== 'approved' || settled(a.execution)) return;
      const key = approvalKey(a);
      if (reading.has(key)) return;
      reading.add(key);
      try {
        const receipt = await receiptFor(a);
        if (!closed && receipt.callId === a.callId && receipt.status === 'approved' && receipt.execution) {
          dispatch({type:'update',key,patch:{status:'approved',execution:receipt.execution}});
        }
      } catch { /* The next read can recover without another decision. */ }
      finally { reading.delete(key); }
    });
    const timer = window.setInterval(refresh, 2000);
    window.addEventListener('focus', refresh);
    return () => { closed = true; window.clearInterval(timer); window.removeEventListener('focus', refresh); };
  }, [spaceId]);

  // Timers pause on mobile background tabs; compare absolute deadlines on resume.
  useEffect(() => {
    const expire = () => current.current.forEach((a) => {
      if (a.status === 'pending' && !a.submitting && a.expiresAt <= Date.now()) {
        dispatch({ type: 'update', key: approvalKey(a), patch: { status: 'expired' } });
      }
    });
    const timer = window.setInterval(expire, 1000);
    window.addEventListener('focus', expire);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', expire); };
  }, []);

  const decide: Decide = async (a, decision) => {
    const key = approvalKey(a);
    const live = current.current.find((v) => approvalKey(v) === key);
    if (!live || live.status !== 'pending' || live.spaceId !== spaceId || live.threadId !== agent.threadId || inFlight.current.has(key)) return;
    if (live.expiresAt <= Date.now()) { dispatch({ type: 'update', key, patch: { status: 'expired' } }); return; }
    inFlight.current.add(key);
    dispatch({ type: 'submit', key, decision });
    try {
      const response = await api.post<Receipt>(`/agent/runs/${a.runId}/approve`, { callId: a.callId, decision });
      if (response.callId !== a.callId || !isApprovalStatus(response.status) || response.status === 'pending') throw new Error('Approval was not acknowledged. Retry to check this action.');
      dispatch({ type: 'update', key, patch: { status: response.status, execution:response.execution } });
    } catch (error) {
      // Do not optimistically say "Approved". A retry is safe and scoped to the same call.
      let status: ApprovalStatus = live.status;
      let message = error instanceof Error ? error.message : 'Could not send your decision. Please retry.';
      if (error instanceof ApiError && [403, 404, 409].includes(error.status)) status = 'unavailable';
      try {
        // The server may have accepted a decision whose HTTP acknowledgement was lost.
        const receipt = await receiptFor(a);
        if (receipt.callId === a.callId && isApprovalStatus(receipt.status) && receipt.status !== 'pending') {
          dispatch({ type:'update', key, patch:{status:receipt.status, execution:receipt.execution} });
          return;
        }
      } catch { /* Keep the visible error and a safe retry of this exact call. */ }
      dispatch({ type: 'update', key, patch: { status, error: message || undefined } });
    } finally { inFlight.current.delete(key); }
  };
  return <ApprovalContext.Provider value={{ approvals, decide }}>{children}</ApprovalContext.Provider>;
}

/** Keep vendor tool renderers, but place each approval at its exact chronological call. */
export function SetToolCallsView({ message, messages }: CopilotChatToolCallsViewProps) {
  const context = useContext(ApprovalContext);
  const { agent } = useAgent({ agentId: GUIDE_AGENT });
  if (!message.toolCalls?.length) return null;
  return <div className="min-w-0 space-y-2" data-set-tool-calls>
    {message.toolCalls.map((call) => {
      const approval = context?.approvals.find((a) => a.callId === call.id && a.threadId === agent.threadId);
      return <div key={call.id} className="min-w-0">
        {approval && <ApprovalCard approval={approval} onDecision={context!.decide} />}
        {(!approval || (approval.status === 'approved' && approval.execution !== 'uncertain' && approval.execution !== 'stopped')) && <CopilotChatToolCallsView message={{ ...message, toolCalls: [call] }} messages={messages} />}
      </div>;
    })}
  </div>;
}

/** Required decisions stay in the voice body even though the transcript is absent.
 * No new approval endpoint, optimistic decision, or second tool executor. */
export function VoiceApprovals() {
  const context = useContext(ApprovalContext);
  const { agent } = useAgent({ agentId: GUIDE_AGENT });
  const spaceId = useApp(s => s.currentSpaceId);
  const pending = context?.approvals.filter(a => a.threadId === agent.threadId && a.spaceId === spaceId && a.status === 'pending') ?? [];
  if (!pending.length) return null;
  return <div className="set-voice-approvals" role="region" aria-label="Voice action approvals">
    {pending.map(a => <ApprovalCard key={approvalKey(a)} approval={a} onDecision={context!.decide} />)}
  </div>;
}

// Only link to a live card for this exact request. The inbox never gets
// raw tool arguments or a second decision handler.
export function useLiveApproval(spaceId: string) {
  const context = useContext(ApprovalContext);
  const { agent } = useAgent({ agentId: GUIDE_AGENT });
  return (r: Pick<Receipt, 'runId' | 'callId'>) => !!context?.approvals.some(a => a.spaceId === spaceId
    && a.threadId === agent.threadId && a.runId === r.runId && a.callId === r.callId && a.status === 'pending');
}

export const labels: Record<string, string> = {
  h5p_create_from_training: 'Attach an unpublished practice game to the learning path',
  h5p_create_from_source: 'Save recall cards as a draft for workspace authors',
  h5p_create_draft: 'Create an H5P draft', h5p_save_draft: 'Save the H5P draft',
  h5p_publish_activity: 'Publish this learning activity', h5p_attach_activity: 'Attach this learning activity',
  generate_study_material: 'Generate study material', create_page: 'Create a page',
  update_page: 'Update this page', create_notebook: 'Create a notebook', screen_act: 'Operate your computer',
};

const choices = [
  { decision: 'approve', label: 'Approve', Icon: Check, feedback: 'Sending approval…' },
  { decision: 'reject', label: 'Deny', Icon: X, feedback: 'Sending denial…' },
] as const;

/** A fresh chat can inspect earlier attempts, but cannot decide them. */
export function RecentActions() {
  const space = useApp(s => s.currentSpaceId);
  const user = useApp(s => s.user?.id);
  return space && user ? <ReceiptList key={user + space} space={space} /> : null;
}

function ReceiptList({space}: {space:string}) {
  const [open,setOpen] = useState(false);
  const [items,setItems] = useState<Receipt[]>();
  const [error,setError] = useState(false);
  useEffect(() => {
    if (!open) return;
    let closed = false, timer: number | undefined;
    const load = async () => {
      try {
        const {receipts} = await api.get<{receipts:Receipt[]}>(`/spaces/${space}/agent/receipts`);
        if (closed) return;
        setItems(receipts);
        setError(false);
        if (receipts.some(r => !settled(r.execution))) timer = window.setTimeout(load, 3000);
      } catch { if (!closed) setError(true); }
    };
    void load();
    return () => {closed = true; window.clearTimeout(timer);};
  },[space,open]);
  return <div className="w-full max-w-[320px] shrink-0 text-xs">
    <button type="button" className="min-h-[44px] text-set-dim underline underline-offset-4"
      aria-expanded={open} onClick={() => {setOpen(!open);setError(false);setItems(undefined);}}>Recent actions</button>
    {open && <div role="region" aria-label="Recent Copilot actions" className="max-h-52 overflow-auto rounded-lg border border-set-border text-left">
      {error ? <p role="alert" className="p-3">Could not check recent actions. Reopen to retry.</p>
        : !items ? <p className="p-3">Checking actions…</p>
        : !items.length ? <p className="p-3">No recent approval requests here.</p>
        : items.map(r => <div className="border-b border-set-border p-3 last:border-0" key={r.runId+r.callId}>
          <div className="font-medium">{labels[r.tool] ?? r.tool.replace(/_/g,' ')}</div>
          <div className="my-1 text-set-dim">{new Date(r.requestedAt).toLocaleString()} · {r.callId.slice(-8)}</div>
          <p className={r.execution === 'uncertain' ? 'text-set-warn' : ''}>{receiptText(r)}</p>
        </div>)}
    </div>}
  </div>;
}

export function ApprovalCard({ approval: a, onDecision }: { approval: Approval; onDecision: Decide }) {
  const ref = useRef<HTMLElement>(null);
  const [details, setDetails] = useState(false);
  useEffect(() => {
    if (a.status === 'pending') ref.current?.scrollIntoView({ block: 'nearest', behavior: 'auto' });
  }, [a.status]);
  const args = a.args && typeof a.args === 'object' ? a.args as Record<string, unknown> : {};
  const summary = [args.title, args.topic].find((v) => typeof v === 'string') as string | undefined;
  const statusText = {
    pending: choices.find(choice => choice.decision === a.submitting)?.feedback ?? 'Review before Copilot makes this change.',
    approved: executionText[a.execution && a.execution !== 'waiting' ? a.execution : 'ready'],
    rejected: 'Rejected. This action was not run.', expired: 'Expired without a decision. Ask Copilot again to continue.',
    cancelled: 'This request ended before a decision. Ask Copilot again to continue.',
    unavailable: 'This approval is unavailable. Check recent actions before trying again.',
  }[a.status];
  return <section ref={ref} data-set-approval data-status={a.status}
    aria-label={labels[a.tool] ?? a.tool.replace(/_/g, ' ')}
    className="my-2 min-w-0 max-w-full rounded-lg border border-set-warn/50 bg-set-panel p-3 text-set-text">
    <div className="flex items-center gap-2 text-sm font-medium">
      <ShieldQuestion size={16} className="shrink-0 text-set-warn" aria-hidden />
      {a.status === 'pending' ? 'Approve this action?' : 'Approval decision'}
    </div>
    <p className="mt-2 text-sm font-medium break-words">{labels[a.tool] ?? a.tool.replace(/_/g, ' ')}</p>
    {summary && <p className="mt-1 text-xs break-words">{summary}</p>}
    {a.tool === 'h5p_create_from_source' && a.status === 'pending' && <CardApproval spaceId={a.spaceId} args={args}/>}
    <p className="mt-1 text-xs text-set-dim" role="status">{statusText}</p>
    <button type="button" className="mt-1 min-h-[44px] text-xs text-set-dim underline underline-offset-2"
      aria-expanded={details} onClick={() => setDetails(!details)}>Action details</button>
    {details && <div className="min-w-0 text-xs">
      <p className="font-mono break-all">{a.tool}</p>
      <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-all text-[11px] text-set-dim">{JSON.stringify(a.args, null, 2)}</pre>
    </div>}
    {a.error && <p role="alert" className="mt-1 text-xs text-set-err break-words">{a.error}</p>}
    {a.status === 'pending' && <div className="mt-2 flex flex-wrap gap-2">
      {choices.map(({ decision, label, Icon }) => {
        const sending = a.submitting === decision;
        const primary = a.submitting ? sending : decision === 'approve';
        return <button key={decision} type="button" disabled={!!a.submitting} aria-busy={sending}
          className={`inline-flex min-h-[44px] items-center gap-2 rounded-lg border px-3 py-1.5 text-sm font-medium disabled:cursor-wait ${primary
            ? 'border-set-accent bg-set-accent text-set-on-accent enabled:hover:brightness-110'
            : 'border-set-border bg-set-panel2 text-set-text enabled:hover:border-set-accent'}`}
          onClick={() => void onDecision(a, decision)}>
          {sending ? <Loader2 size={16} className="motion-safe:animate-spin" aria-hidden /> : <Icon size={16} aria-hidden />}
          {label}
        </button>;
      })}
    </div>}
  </section>;
}
