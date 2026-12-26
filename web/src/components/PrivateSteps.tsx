import { useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { ListChecks, LockKeyhole } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { activeBot } from '../lib/botLooks';
import { useApp } from '../stores/app';
import Mascot from './Mascot';
import { useHomeScene } from './scenery/Landscape';
import './connections/checklist.css';

export const checklistsChanged = 'set:private-checklists';

export type ChecklistState = {
  listed: boolean; steps?: string[]; revision: number; checked: number[]; blocked?: 'access' | 'source';
  before?: string; after?: string; previous?: { done: number; total: number; listed: boolean };
};

type Change = { listed: boolean; restart?: true } | { index: number; checked: boolean };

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

function Context({ value }: { value: string }) {
  return <div className="space-y-1 py-3">
    {value.split('\n').map((line, i) => {
      const heading = /^#{1,6}\s+(.+)$/.exec(line);
      return heading ? <p key={i} className="pt-1 font-semibold">{heading[1]}</p>
        : <p key={i} className="whitespace-pre-wrap">{line}</p>;
    })}
  </div>;
}

type Props = {
  spaceId: string; endpoint: string; version: number | string; progress: ChecklistState; refresh: () => void;
  children?: ReactNode; details?: Ref<HTMLDetailsElement>;
};

export default function PrivateSteps({ spaceId, endpoint, version, progress, refresh, children, details }: Props) {
  const [saved, save] = useState<ChecklistState>();
  const [warning, warn] = useState('');
  const [retry, setRetry] = useState<{ change: Change; revision: number }>();
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const first = useRef<HTMLInputElement>(null);
  const start = useRef<HTMLButtonElement>(null);
  const focus = useRef<'steps' | 'start' | undefined>(undefined);
  const { revision, checked, steps = [], listed, blocked, before, after, previous } =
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
      const next = await api.put<ChecklistState>(endpoint, { version, revision: expected, ...change });
      if (next.listed !== listed) focus.current = next.listed ? 'steps' : 'start';
      save(next);
      window.dispatchEvent(new Event(checklistsChanged));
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
  const remove = <button type="button" className="min-h-11 text-set-dim underline-offset-4 hover:underline"
    aria-disabled={pending} onClick={() => update({ listed: false })}>Remove from My Tasks</button>;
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
      {before && <Context value={before}/>}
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
      {after && <Context value={after}/>}
      <div className="flex flex-wrap items-center justify-between gap-x-3 border-t border-set-border">
        {children && <details ref={details}>
          <summary className="min-h-11 cursor-pointer py-3 text-set-dim">Original reply</summary>
          {children}
        </details>}
        {remove}
      </div>
    </> : <>
      {previous && <p role="status" className="my-3 rounded-lg bg-set-panel2 p-3">
        The page changed. You finished {previous.done} of {previous.total} steps on the previous version.
        {steps.length > 0 && ' Starting over replaces those marks.'}
      </p>}
      {children ?? (steps.length ? <>
        {before && <Context value={before}/>}
        <ol aria-label="Steps" className="list-decimal space-y-1 pl-6 marker:text-set-dim">
          {steps.map((step, i) => <li className="py-1 pl-1" key={i}>{step}</li>)}
        </ol>
        {after && <Context value={after}/>}
      </> : <p role="status" className="pb-2">This page no longer has a supported list.</p>)}
      {!!steps.length && <div className="flex flex-wrap items-center gap-x-3 pt-2">
        <button type="button" className={children ? 'inline-flex min-h-11 items-center gap-1.5 font-medium text-set-accent hover:underline' :
          'set-btn-primary inline-flex min-h-11 items-center gap-2'} ref={start} aria-disabled={pending}
          onClick={() => update({ listed: true, ...(previous && { restart: true }) })}><ListChecks size={18} aria-hidden/>
          {previous ? 'Start over' : revision ? 'Resume checklist' : children ? 'Use as checklist' : 'Start checklist'}
        </button>
        <span className="inline-flex items-center gap-1 text-xs text-set-dim"><LockKeyhole size={12} aria-hidden/>
          {revision && !previous ? checked.length + ' of ' + steps.length + ' saved' : 'Private · My Tasks'}
        </span>
      </div>}
      {previous?.listed && remove}
    </>}
    {pending && <span role="status" className="sr-only">Saving progress…</span>}
    {warning && <p role="alert" className="text-set-err">{warning}{' '}
      {retry && <button type="button" className="min-h-11 underline" onClick={() => update(retry.change, retry.revision)}>Retry</button>}
    </p>}
  </div>;
}
