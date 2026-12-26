import { useId, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowDown, ArrowRight, ArrowUp, ChevronDown, History } from 'lucide-react';
import { ApiError } from '../../lib/api';
import { useApiResource } from '../../lib/useApiResource';
import { inboxAgent } from '../../lib/workspaceLink';
import { watchSummary, type WatchCounts } from '../../lib/watchSummary';
import { action, type Work } from './useAssignments';

type Delivery = {
  requestId: string; deliveredAt: string; unread: boolean; initial: boolean; changes?: WatchCounts;
};
type Page = { items: Delivery[]; next?: string };
const stamp = (date: string) => new Date(date).toLocaleString(undefined, {
  month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
});

function Timeline({ spaceId, item }: { spaceId: string; item: Work }) {
  const [params] = useSearchParams();
  const agent = inboxAgent(params);
  const scope = agent && agent === item.agentId ? '&forAgent=' + agent : '';
  const [pages, setPages] = useState<string[]>([]);
  const list = useRef<HTMLDivElement>(null);
  const url = '/spaces/' + spaceId + '/mcp/mine/handoffs/' + item.id + '/watch';
  const from = pages.at(-1);
  const { data, error, loading, reload } = useApiResource<Page>(url + (from ? '?from=' + encodeURIComponent(from) : ''));
  const denied = error instanceof ApiError && [403, 404].includes(error.status);
  function show(next: string[]) {
    setPages(next);
    list.current?.focus();
  }
  return <div ref={list} tabIndex={-1} role="region" aria-label="Watch history" aria-busy={loading}
    className="my-1 w-full min-w-0 border-t border-set-border focus:outline-none">
    {loading ? <p role="status" className="py-3 text-set-dim">Loading watch history…</p>
      : error || !data ? <div role="alert" className="py-1">
        {denied ? 'Watch history unavailable. Check agent access.' : 'Couldn’t load watch history.'}{' '}
        <button type="button" className={action} onClick={reload}>Retry history</button>
      </div> : <>
        <ol className="my-1">
          {data.items.map(entry => {
            const current = entry.requestId === item.requestId;
            const unread = !current && entry.unread;
            const label = entry.initial ? 'First reply' : (entry.changes && watchSummary(entry.changes)) || 'Watch update';
            const body = <>
              <span className="min-w-0 flex-1">
                <span className={'block text-sm ' + (unread || current ? 'font-semibold' : 'font-medium')}>{label}</span>
                <span className="flex flex-wrap items-center gap-x-2 text-xs text-set-dim">
                  <time dateTime={entry.deliveredAt}>{stamp(entry.deliveredAt)}</time>
                  {current ? <span>Viewing</span> : unread && <span className="font-semibold text-set-accent">Unread</span>}
                </span>
              </span>
              {!current && <ArrowRight size={15} className="shrink-0 text-set-accent" aria-hidden/>}
            </>;
            const row = 'flex min-h-12 items-center gap-2 rounded-md px-2 py-1.5';
            return <li key={entry.requestId} className="relative pl-5">
              <span aria-hidden className="absolute bottom-0 left-1 top-0 border-l-2 border-set-border"/>
              <span aria-hidden className={'absolute left-0 top-1/2 size-2.5 -translate-y-1/2 border-2 ring-2 ring-set-panel ' +
                (current ? 'rotate-45 border-set-accent bg-set-panel' : unread ? 'border-set-accent bg-set-accent' : 'border-set-dim bg-set-panel')}/>
              {current ? <div className={row + ' bg-set-panel2'} aria-current="page">{body}</div> :
                <Link className={row + ' hover:bg-set-panel2 hover:underline'}
                  to={'/app/space/' + spaceId + '/inbox?view=agents&requestId=' + encodeURIComponent(entry.requestId) + scope}>
                  {body}
                </Link>}
            </li>;
          })}
        </ol>
        {(data.next || from) && <div className="flex gap-4 border-t border-set-border">
          {from && <button type="button" className={action} onClick={() => show(pages.slice(0, -1))}>
            <ArrowUp size={14} aria-hidden/>Newer replies</button>}
          {data.next && <button type="button" className={action + ' ml-auto'} onClick={() => show([...pages, data.next!])}>
            Older replies<ArrowDown size={14} aria-hidden/></button>}
        </div>}
      </>}
  </div>;
}

export default function WatchHistory({ spaceId, item }: { spaceId: string; item: Work }) {
  const [open, toggle] = useState(false);
  const id = useId();
  return <>
    <button type="button" className={action} aria-expanded={open} aria-controls={id} onClick={() => toggle(!open)}>
      <History size={15} aria-hidden/>Watch history
      <ChevronDown size={14} aria-hidden className={open ? 'rotate-180' : ''}/>
    </button>
    <div hidden={!open} className="w-full" id={id}>
      {open && <Timeline key={[item.id, item.watch?.generation, item.watch?.latestRequest,
        item.watch?.earlierUnread].join('/')} item={item} spaceId={spaceId}/>}
    </div>
  </>;
}
