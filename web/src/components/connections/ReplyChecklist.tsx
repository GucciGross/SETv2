import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check, ListChecks, LockKeyhole } from 'lucide-react';
import { api, ApiError } from '../../lib/api';
import { activeBot } from '../../lib/botLooks';
import { useApiResource } from '../../lib/useApiResource';
import { useInboxRefresh } from '../../lib/useInboxRefresh';
import { useApp } from '../../stores/app';
import Mascot from '../Mascot';
import { useHomeScene } from '../scenery/Landscape';
import { action, type ReplySteps, type Work } from './useAssignments';
import './checklist.css';

const changed = 'set:private-checklists';
type Change = { listed: boolean } | { index: number; checked: boolean };
type Summary = { requestId: string; summary: string; total: number; done: number };

function Trail({ spaceId, done, total }: { spaceId: string; done: number; total: number }) {
  const bot = useApp(activeBot);
  const userId = useApp(s => s.user?.id);
  const { scene } = useHomeScene(userId ?? '', spaceId);
  if (scene === 'off') return null;
  const finished = done === total;
  const celebrate = finished && bot.milestones !== false;
  return <div className="set-step-trail" aria-hidden data-scene={scene} data-motion={bot.animate !== false}>
    <svg viewBox="0 0 20 25" width="40" height="50" shapeRendering="crispEdges">
      <path fill="#31203e" d="M2 0h4v1h12v1h2v12h-2v1H6v9h3v1H0v-1h2z"/>
      <path fill="#ffefbd" d="M3 1h2v22H3z"/>
      <path fill={finished ? '#54efd4' : '#ff8265'} d="M6 3h12v10H6z"/>
      {finished ? <path fill="#193459" d="M8 7h2v2h2V7h2V5h2v3h-2v2h-2v2h-2v-2H8z"/>
        : <path fill="#fff2dc" d="M11 4h2v2h2v2h2v1h-2v2h-2v1h-2v-2H9V9H7V7h2V6h2z"/>}
    </svg>
    <div className="set-step-track">
      <div style={{ width: done / total * 100 + '%' }}>
        {bot.enabled !== false && <span>
          <Mascot config={bot} mood={celebrate ? 'celebrating' : 'idle'} size={54} still/>
        </span>}
      </div>
    </div>
  </div>;
}

type Props = {
  spaceId: string; item: Work; progress: ReplySteps; refresh: () => void;
  children: ReactNode; details: Ref<HTMLDetailsElement>;
};

export default function ReplyChecklist({ spaceId, item, progress, refresh, children, details }: Props) {
  const [saved, save] = useState<ReplySteps>();
  const [warning, warn] = useState('');
  const [retry, setRetry] = useState<{ change: Change; revision: number }>();
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const first = useRef<HTMLInputElement>(null);
  const start = useRef<HTMLButtonElement>(null);
  const focus = useRef<'steps' | 'start' | undefined>(undefined);
  const { revision, checked, steps, listed, blocked } =
    saved && saved.revision > progress.revision && !progress.blocked ? saved : progress;
  useLayoutEffect(() => {
    if (focus.current === 'steps') first.current?.focus();
    if (focus.current === 'start') start.current?.focus();
    focus.current = undefined;
  }, [listed]);
  const complete = checked.length === steps.length;
  async function update(change: Change, expected = revision) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setRetry(undefined);
    warn('');
    try {
      const next = await api.put<ReplySteps>('/spaces/' + spaceId + '/mcp/mine/handoffs/' + item.id + '/checklist',
        { version: item.version, revision: expected, ...change });
      if (next.listed !== listed) focus.current = next.listed ? 'steps' : 'start';
      save(next);
      window.dispatchEvent(new Event(changed));
      refresh();
    } catch (e) {
      if (e instanceof ApiError && [400, 403, 404, 409].includes(e.status)) {
        warn(e.status === 409 ? 'The checklist changed. Check the latest steps.' : 'This checklist is unavailable.');
        refresh();
      } else {
        warn('Couldn’t confirm the save.');
        setRetry({ change, revision: expected });
      }
    } finally {
      setPending(false);
      busy.current = false;
    }
  }
  return <div aria-busy={pending}>
    {listed ? <>
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-2 font-semibold">
        <h3 className="flex items-center gap-2"><LockKeyhole size={15} aria-hidden/>Private checklist</h3>
        <span role="status" className="tabular-nums text-set-accent">
          {complete ? 'All steps done' : checked.length + ' of ' + steps.length + ' done'}
        </span>
      </div>
      {!blocked && <Trail spaceId={spaceId} done={checked.length} total={steps.length}/>}
      {blocked && <p role="alert" className="mb-2">{blocked === 'source'
        ? 'A source changed or is unavailable. Review the source before starting a new list.'
        : 'Agent access changed. You can still remove this checklist.'}</p>}
      <ol aria-label="Private checklist" className="divide-y divide-set-border">
        {steps.map((step, index) => <li key={index}>
          <label className={'flex min-h-12 items-start gap-3 py-3 ' + (blocked ? 'cursor-default' : 'cursor-pointer')}>
            <input ref={index === 0 ? first : null} type="checkbox" checked={checked.includes(index)}
              className="mt-0.5 size-5 shrink-0 accent-set-accent" disabled={!!blocked} aria-disabled={pending || !!blocked}
              onChange={e => update({ index, checked: e.target.checked })}/>
            <span className={checked.includes(index) ? 'text-set-dim line-through' : ''}>{step}</span>
          </label>
        </li>)}
      </ol>
      <div className="flex flex-wrap items-center justify-between gap-x-3 border-t border-set-border">
        <details ref={details}>
          <summary className="min-h-11 cursor-pointer py-3 text-set-dim">Original reply</summary>
          {children}
        </details>
        <button type="button" className="min-h-11 text-set-dim underline-offset-4 hover:underline"
          aria-disabled={pending} onClick={() => update({ listed: false })}>Remove from My Tasks</button>
      </div>
    </> : <>
      {children}
      <button type="button" className={action + ' mt-2'} ref={start} aria-disabled={pending}
        onClick={() => update({ listed: true })}><ListChecks size={18} aria-hidden/>
        {revision ? 'Resume checklist' : 'Use as checklist'}
      </button>
      <span className="ml-3 inline-flex items-center gap-1 text-xs text-set-dim"><LockKeyhole size={12} aria-hidden/>
        {revision ? checked.length + ' of ' + steps.length + ' saved' : 'Private · My Tasks'}
      </span>
    </>}
    {pending && <span role="status" className="sr-only">Saving progress…</span>}
    {warning && <p role="alert" className="text-set-err">{warning}{' '}
      {retry && <button type="button" className="min-h-11 underline" onClick={() => update(retry.change, retry.revision)}>Retry</button>}
    </p>}
  </div>;
}

export function PrivateChecklists({ spaceId }: { spaceId: string }) {
  const [offset, setOffset] = useState(0);
  const { data, loading, reload, error } = useApiResource<{ items: Summary[]; more: boolean }>(
    '/spaces/' + spaceId + '/mcp/mine/checklists?offset=' + offset);
  useInboxRefresh(true, null, reload);
  useEffect(() => {
    window.addEventListener(changed, reload);
    return () => window.removeEventListener(changed, reload);
  }, [reload]);
  useEffect(() => {
    if (offset && !error && !loading && data?.items?.length === 0) setOffset(0);
  }, [data, offset, error, loading]);
  if (error instanceof ApiError && [403, 404].includes(error.status)) return null;
  if (!error && !data?.items?.length && !offset) return null;
  return <section className="mb-7" aria-labelledby="private-steps" aria-busy={loading}>
    <h2 className="flex items-center gap-2 border-b border-set-border pb-3 text-lg font-semibold" id="private-steps">
      <LockKeyhole size={16} aria-hidden/>Private checklists
    </h2>
    {error && <p role="alert" className="text-sm">Couldn’t load checklists.{' '}
      <button type="button" className="min-h-11 underline" disabled={loading} onClick={reload}>Retry</button>
    </p>}
    <ul className="divide-y divide-set-border">
      {data?.items?.map(row => <li key={row.requestId}>
        <Link to={'/app/space/' + spaceId + '/inbox?view=agents&requestId=' + encodeURIComponent(row.requestId)}
          className="group flex min-h-14 items-center gap-3 py-3 text-[0.9375rem] font-medium">
          <span className="min-w-0 flex-1 underline-offset-4 group-hover:underline [overflow-wrap:anywhere]">{row.summary}</span>
          <span className="inline-flex items-center gap-1.5 text-sm tabular-nums text-set-accent">
            {row.done === row.total && <Check aria-hidden size={16}/>}{row.done} of {row.total} done
          </span>
          <ArrowRight size={16} aria-hidden className="shrink-0 text-set-dim"/>
        </Link>
      </li>)}
    </ul>
    {(!!offset || data?.more) && <div className="flex justify-between gap-2 text-sm">
      <button type="button" className={action} disabled={loading || !offset}
        onClick={() => setOffset(offset - 5)}>Previous checklists</button>
      <button type="button" className={action} disabled={loading || !data?.more}
        onClick={() => setOffset(offset + 5)}>More checklists</button>
    </div>}
  </section>;
}
