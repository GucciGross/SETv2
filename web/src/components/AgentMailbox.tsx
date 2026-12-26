import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { ApiError } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';
import { useInboxRefresh } from '../lib/useInboxRefresh';
import { active, type WorkList } from './connections/useAssignments';
import WorkState from './connections/WorkState';
import { AgentMark, agentLabel } from './connections/AgentMark';
import mailbox from './scenery/mailbox.png';
import delivered from './scenery/delivered.png';

// The two recent summaries and any pinned watches share one read. No private reply text.
export function useAgentPreview(spaceId: string | null) {
  const preview = useApiResource<WorkList>(spaceId
    ? '/spaces/' + spaceId + '/mcp/mine/handoffs?preview=1&home=1' : null);
  const denied = preview.error instanceof ApiError && [401, 403, 404].includes(preview.error.status);
  const items = denied || !Array.isArray(preview.data?.items) ? [] : preview.data.items;
  const pins = !preview.error && Array.isArray(preview.data?.pins) ? preview.data.pins : [];
  const counts = preview.error ? undefined : preview.data?.counts;
  const awaiting = counts?.active ?? items.some(active);
  useInboxRefresh(!!spaceId && !denied, awaiting ? 8000 : 30000, preview.reload);
  return { items, pins, counts, reload: preview.reload, error: preview.error };
}

export default function AgentMailbox({ preview, base, artwork, ago }: {
  preview: ReturnType<typeof useAgentPreview>; base: string; artwork: boolean; ago: (ts: string) => string;
}) {
  const { items, pins, counts, error, reload } = preview;
  const recent = items.filter(item => !pins.some(pin => pin.id === item.id));
  if (!items.length) return null;
  const url = base + '/inbox?view=agents';
  const answered = !error && (counts ? !!counts.unread : ['completed', 'declined'].includes(items[0].state));
  return <section className="mt-7 min-w-0 first:mt-0" aria-label="Agent work">
    <header className="flex items-end justify-between gap-2">
      <h2 className="text-lg font-semibold">
        <Link className="inline-flex min-h-11 items-center gap-2 underline-offset-4 hover:underline" to={url}>
          Agent work <ArrowRight size={17} aria-hidden/>
        </Link>
      </h2>
      {artwork && <img alt="" className="h-auto w-20 shrink-0 [image-rendering:pixelated]"
        src={answered ? delivered : mailbox} width={80} height={52}/>}
    </header>
    {counts && (!!counts.unread || !!counts.attention || !!counts.watching) && <div className="flex flex-wrap gap-x-4 text-sm font-medium">
      {!!counts.unread && <Link to={url + '&filter=unread'} className="inline-flex min-h-11 items-center text-set-accent hover:underline">
        {counts.unread} unread
      </Link>}
      {!!counts.watching && <Link to={url + '&filter=watching'} className="inline-flex min-h-11 items-center text-set-accent hover:underline">
        Watching {counts.watching}
      </Link>}
      {!!counts.attention && <Link to={url + '&filter=attention'} className="inline-flex min-h-11 items-center text-set-warn hover:underline">
        {counts.attention} {counts.attention === 1 ? 'needs' : 'need'} attention
      </Link>}
    </div>}
    {error ? <p role="alert" className="border-t border-set-border text-sm">
      Couldn’t refresh agent work.{' '}
      <button className="min-h-11 font-semibold underline" type="button" onClick={reload}>Retry</button>
    </p> : !!recent.length && <ul className="divide-y divide-set-border border-y border-set-border" aria-live="polite">
      {recent.map(item => <li key={item.id}>
        <Link className="group block min-w-0 py-3 text-sm" to={url + '&requestId=' + encodeURIComponent(item.requestId)}>
          <span className="block truncate font-semibold underline-offset-4 group-hover:underline">
            {item.unread && <span className="mr-2 inline-block size-2 rounded-full bg-set-accent align-middle"><span className="sr-only">Unread </span></span>}
            {item.summary}
          </span>
          <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-set-dim">
            <AgentMark look={item.agentLook} compact/>
            <span className="truncate">{agentLabel(item.agentName, item.agentLook)}</span>
            <WorkState state={item.state} backgroundRun={item.backgroundRun} overdue={item.overdue} watching={item.watching} watchStopped={item.watchStopped} watchUpdate={item.watchUpdate}/>
            <time className="ml-auto text-xs" dateTime={item.updatedAt}>{ago(item.updatedAt)}</time>
          </span>
        </Link>
      </li>)}
    </ul>}
  </section>;
}
