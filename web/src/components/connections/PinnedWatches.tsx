import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { AgentMark, agentLabel } from './AgentMark';
import type { PinnedWatch } from './useAssignments';
import GuideMark from '../onboarding/GuideMark';
import WatchSummary from './WatchSummary';
import TaskBriefMark from './TaskBriefMark';

const goals = { find_passages: 'read', watch_sources: 'notebooks', list_my_tasks: 'tasks', get_next_learning_step: 'study' } as const;

function Tack() {
  return <svg aria-hidden width="23" height="23" viewBox="0 0 22 22" shapeRendering="crispEdges"
    className="absolute -top-1.5 right-2 motion-safe:transition-transform motion-safe:group-hover:-rotate-12">
    <path fill="#362847" d="M11 1h7v2h2v2h1v5h-2v2h-3v4h-2v1h-3v-1H9v-2H7v-2H5V9h1V7h3V5h1V3h1zM7 13h2v3H7v2H5v2H3v1H1v-2h2v-2h2v-2h2z"/>
    <path fill="#90c3df" d="M7 14h1v1H7v2H5v2H3v-1h1v-2h2v-1h1z"/>
    <path fill="#bb374d" d="M11 5h8v6h-4v4h-4v-1H9v-2H7V8h4z"/>
    <path fill="#ff7250" d="M12 3h5v1h2v5h-2v1h-3v2h-3v-1H9V8h2V6h1z"/>
    <path fill="#ffe8b4" d="M12 4h4v1h-2v2h-2zM7 9h2v2H7z"/>
  </svg>;
}

export default function PinnedWatches({ pins, base, artwork, ago }: {
  pins: PinnedWatch[]; base: string; artwork: boolean; ago: (date: string) => string;
}) {
  if (!pins.length) return null;
  const inbox = base + '/inbox?view=agents';
  const rows = (batch: PinnedWatch[]) => <ul className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,16rem),1fr))] gap-3 pt-1">
    {batch.map(pin => <li key={pin.id} className="min-w-0">
      <Link to={inbox + '&requestId=' + encodeURIComponent(pin.requestId) + '&filter=watching'}
        className="group relative flex h-full min-w-0 items-center gap-3 rounded-lg border border-set-border bg-set-panel py-3 pl-3 pr-6 shadow-card hover:border-set-accent">
        {artwork && <>
          <Tack/>
          <AgentMark look={pin.agentLook} fallback={pin.tool === 'prepare_my_tasks' ? <TaskBriefMark/> : <GuideMark goal={goals[pin.tool]}/>}/>
        </>}
        <span className="min-w-0 flex-1 text-sm">
          <span className="block font-semibold leading-snug underline-offset-4 [overflow-wrap:anywhere] group-hover:underline">
            {pin.unread && <span className="mr-1.5 inline-block size-2 rounded-full bg-set-accent align-middle">
              <span className="sr-only">Unread </span>
            </span>}
            {pin.summary}
          </span>
          <WatchSummary changes={pin.changes}/>
          <span className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-set-dim">
            <span className="truncate">{agentLabel(pin.agentName, pin.agentLook)}</span>
            <time dateTime={pin.updatedAt} className="ml-auto">{ago(pin.updatedAt)}</time>
          </span>
        </span>
      </Link>
    </li>)}
  </ul>;
  return <section className="mt-7 min-w-0 first:mt-0" aria-label="Pinned watches">
    <header className="flex flex-wrap items-center justify-between gap-x-2">
      <h2 className="text-lg font-semibold">Pinned watches</h2>
      <Link to={inbox + '&filter=watching'} className="inline-flex min-h-11 items-center gap-1 text-sm text-set-dim hover:underline">
        All watches <ArrowRight size={15} aria-hidden/>
      </Link>
    </header>
    {rows(pins.slice(0, 2))}
    {pins.length > 2 && <details className="mt-1">
      <summary className="cursor-pointer py-3 text-sm font-medium text-set-accent hover:underline">
        {pins.length - 2} more pinned {pins.length === 3 ? 'watch' : 'watches'}
      </summary>
      {rows(pins.slice(2))}
    </details>}
  </section>;
}
