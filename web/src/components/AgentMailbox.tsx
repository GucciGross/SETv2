import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { ApiError } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';
import { useInboxRefresh } from '../lib/useInboxRefresh';
import { active, type InboxWork } from './connections/useAssignments';
import WorkState from './connections/WorkState';
import mailbox from './scenery/mailbox.png';
import delivered from './scenery/delivered.png';

// Same two summaries as Inbox. Never prefetch instructions, source links or replies.
export function useAgentPreview(spaceId: string | null) {
  const preview = useApiResource<{ items: InboxWork[] }>(spaceId
    ? '/spaces/' + spaceId + '/mcp/mine/handoffs?preview=1' : null);
  const denied = preview.error instanceof ApiError && [401, 403, 404].includes(preview.error.status);
  const items = denied || !Array.isArray(preview.data?.items) ? [] : preview.data.items;
  useInboxRefresh(!!items.length, !preview.error && items.some(active) ? 8000 : null, preview.reload);
  return { items, reload: preview.reload, error: preview.error };
}

export default function AgentMailbox({ preview, base, artwork, ago }: {
  preview: ReturnType<typeof useAgentPreview>; base: string; artwork: boolean; ago: (ts: string) => string;
}) {
  const { items, error, reload } = preview;
  if (!items.length) return null;
  const url = base + '/inbox?view=agents';
  const answered = !error && ['completed', 'declined'].includes(items[0].state);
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
    {error ? <p role="alert" className="border-t border-set-border text-sm">
      Couldn’t refresh agent work.{' '}
      <button className="min-h-11 font-semibold underline" type="button" onClick={reload}>Retry</button>
    </p> : <ul className="divide-y divide-set-border border-y border-set-border" aria-live="polite">
      {items.map(item => <li key={item.id}>
        <Link className="group block min-w-0 py-3 text-sm" to={url + '&requestId=' + encodeURIComponent(item.requestId)}>
          <span className="block truncate font-semibold underline-offset-4 group-hover:underline">{item.summary}</span>
          <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-set-dim">
            <span className="truncate">{item.agentName}</span>
            <WorkState state={item.state}/>
            <time className="ml-auto text-xs" dateTime={item.updatedAt}>{ago(item.updatedAt)}</time>
          </span>
        </Link>
      </li>)}
    </ul>}
  </section>;
}
