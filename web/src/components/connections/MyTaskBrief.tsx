import { useLayoutEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { requestsBrief } from '../../lib/workspaceLink';
import { ArrowRight, X } from 'lucide-react';
import { useApiResource } from '../../lib/useApiResource';
import { parseTaskBrief } from '../../lib/taskBrief';
import SourcePractice from '../SourcePractice';
import { toast } from '../Toast';
import StarterTaskLink from '../onboarding/StarterTaskLink';
import { AgentDesk } from '../scenery/AgentDesk';
import { setupApp } from './AppForTask';
import { useConnections } from './MyAccess';
import { action, agentWatches } from './useAssignments';
import QuestionAssignment from './QuestionAssignment';
import { ConnectForTask } from './SearchSelection';
import { BriefPriorities } from './TaskBriefPreview';
import TaskBriefMark from './TaskBriefMark';

type Props = { spaceId: string; canWatch: boolean; refreshPractice: () => void };

export default function MyTaskBrief(props: Props) {
  const { button, dialog } = useTaskBrief(props, true);
  return <>{button}{dialog}</>;
}

// Keep the dialog outside the Home recommendation. The next task can
// change during a refresh while someone is practicing or watching the brief.
export function useTaskBrief(props: Props & { refreshWatches?: () => void }, allowLink = false) {
  const [params, setParams] = useSearchParams();
  const linked = allowLink && requestsBrief(params);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  function close() {
    setOpen(false);
    if (linked) {
      const next = new URLSearchParams(params);
      next.delete('brief');
      setParams(next, { replace: true, preventScrollReset: true });
      requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
    }
  }
  return {
    button: <button ref={trigger} type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}
      className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium hover:underline [&_.set-task-folio]:w-7">
      <TaskBriefMark/>Task brief
    </button>,
    dialog: (linked || open) && <Brief {...props} close={close}/>,
  };
}

function Brief({ spaceId, canWatch, refreshPractice, refreshWatches, close: dismiss }: Props & {
  close: () => void; refreshWatches?: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [tracking, track] = useState(false);
  function close() {
    if (tracking) refreshWatches?.();
    dismiss();
  }
  // The member previews their own tasks. A connection is only needed for updates.
  const preview = useApiResource<{ result: unknown }>(`/v1/spaces/${spaceId}/tools/prepare_my_tasks`, { arguments: {} });
  const data = parseTaskBrief(spaceId, preview.data?.result);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    el.querySelector('h2')?.focus({ preventScroll: true });
    return () => el.close();
  }, []);

  return <dialog ref={dialog} aria-labelledby="brief-title" onKeyDown={e => e.stopPropagation()} onCancel={close}
    className="set-onboarding set-card m-auto max-h-[calc(100dvh-1.5rem)] w-[min(34rem,calc(100%-1.5rem))] max-w-none overflow-y-auto overscroll-contain p-0 text-left text-set-text backdrop:bg-black/60"
    onClick={e => { if (e.target === e.currentTarget) close(); }}>
    <div className="min-w-0 p-4 text-sm leading-relaxed [overflow-wrap:anywhere] sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <h2 id="brief-title" tabIndex={-1} className="set-display text-2xl focus:outline-none">
          {tracking ? 'Agent work' : 'Task brief'}
        </h2>
        <button type="button" className="set-btn-ghost -mr-2 -mt-2 grid size-11 shrink-0 place-items-center p-0"
          aria-label="Close task brief" onClick={close}><X size={18} aria-hidden/></button>
      </div>
      {!tracking && (preview.loading ? <p className="py-4" role="status">Finding your next tasks…</p>
        : !data || preview.error ? <div className="py-3" role="alert">Couldn’t load your task brief.{' '}
          <button type="button" className={action} onClick={preview.reload}>Retry brief</button></div>
        : <>
          <BriefPriorities data={data}/>
          {data.practiceKey && <SourcePractice passages brief spaceId={spaceId} cards={data.practice}
            from={{ brief: true }} roundKey={data.practiceKey} sources={data.priorities.flatMap(p => p.reference ? [p.reference] : [])}
            onSaved={() => { refreshPractice(); close(); toast('Practice saved in My Tasks.', 'ok'); }}/>}
          {!data.priorities.length && <StarterTaskLink spaceId={spaceId} onPreview={close}/>}
          <p className="text-[13px] text-set-dim">Procedure updates and recurring training stay in My Tasks.</p>
        </>)}
      {data && !preview.error && canWatch && <WatchOptions spaceId={spaceId} tracking={tracking} track={track}/>}
    </div>
  </dialog>;
}

function WatchOptions({ spaceId, tracking, track }: {
  spaceId: string; tracking: boolean; track: (active: boolean) => void;
}) {
  const { data: list, loading, error, reload } = useConnections(spaceId);
  const connections = list?.mcpEnabled ? list.connections : [];
  const eligible = connections.filter(c => c.canAssign && c.canBrief && c.canPickUp && c.pickup?.mode === 'set');
  const live = eligible.filter(c => c.briefWatch);
  const current = eligible.filter(c => !c.pickup?.review);
  const agents = current.filter(c => !c.usage || c.usage.queued + c.usage.watching < c.usage.limit)
    .map(c => ({ id: c.id, name: c.name, native: c.native, canBrief: true, nickname: c.portrait?.look?.name,
      pickup: c.pickup! }));
  const first = !connections.some(c => c.native);

  // Keep a submitted request mounted even while access refreshes. Its
  // receipt and retry belong to that installation and request ID.
  if (tracking || (!error && !live.length && agents.length > 0)) return <QuestionAssignment priority watchBrief
    spaceId={spaceId} agents={agents} preferred={agents.find(a => a.native)?.id}
    onTracking={track} loading={loading} reload={reload}>
    <WatchNote/>
  </QuestionAssignment>;
  if (error) return <div className="mt-3" role="alert">Couldn’t check agent access.{' '}
    <button type="button" className={action} onClick={reload}>Retry connections</button></div>;
  if (!list && loading) return <p className="mt-3" role="status">Checking connections…</p>;
  if (!list?.mcpEnabled) return null;
  if (live.length) return <div className="mt-3">
    <AgentDesk signal="watching" look={live[0].portrait?.look}>
      <h3 className="font-semibold">Watching this brief</h3>
      {live.map(c => <Link key={c.id} className={action} to={`/app/space/${spaceId}/inbox?view=agents&requestId=${c.briefWatch}`}>
        {live.length === 1 ? 'Open latest reply' : (c.portrait?.look?.name || c.name) + ' · ' + c.id.slice(0, 8)}
        <ArrowRight size={15} aria-hidden/>
      </Link>)}
    </AgentDesk>
  </div>;
  if (current.length) return <p className="mt-3">No watch slots available.{' '}
    <Link className={action} to={agentWatches(spaceId)}>Manage watches</Link></p>;
  const setup = connections.filter(c => c.setup?.brief).map(setupApp);
  if (first || setup.length) return <ConnectForTask spaceId={spaceId} task={{ tool: 'prepare_my_tasks', watch: true }}
    setup={setup} canConnect={first}
    loading={loading} reload={reload}><WatchNote/></ConnectForTask>;
  return <Link className={action} to={`/app/space/${spaceId}/settings?tab=mcp&connect=agents`}>
    Check agent access <ArrowRight size={16} aria-hidden/>
  </Link>;
}

function WatchNote() {
  return <div className="mt-3"><AgentDesk signal="idle" preview="tasks">
    <h3 className="font-semibold">Get updates in Inbox</h3>
    <p className="mt-1 text-[13px]">SET checks for changes about once a minute. No AI needed.</p>
  </AgentDesk></div>;
}
