import { useEffect, useState, type ReactNode, type Ref } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check, LockKeyhole } from 'lucide-react';
import { ApiError } from '../../lib/api';
import { useApiResource } from '../../lib/useApiResource';
import { useInboxRefresh } from '../../lib/useInboxRefresh';
import { PageChecklist } from '../PageChecklist';
import PrivateSteps, { checklistsChanged } from '../PrivateSteps';
import { action, type ReplySteps, type Work } from './useAssignments';

type Summary = { summary: string; total: number; done: number; changed?: boolean } &
  ({ requestId: string } | { pageId: string });
type Props = {
  spaceId: string; item: Work; progress: ReplySteps; refresh: () => void;
  children: ReactNode; details: Ref<HTMLDetailsElement>;
};

export default function ReplyChecklist({ item, ...props }: Props) {
  const endpoint = '/spaces/' + props.spaceId + '/mcp/mine/handoffs/' + item.id + '/checklist';
  return <PrivateSteps {...props} endpoint={endpoint} version={item.version}/>;
}

export function PrivateChecklists({ spaceId }: { spaceId: string }) {
  const [page, open] = useState<string>();
  const [offset, setOffset] = useState(0);
  const { data, loading, reload, error } = useApiResource<{ items: Summary[]; more: boolean }>(
    '/spaces/' + spaceId + '/mytasks/checklists?offset=' + offset);
  useInboxRefresh(true, null, reload);
  useEffect(() => {
    window.addEventListener(checklistsChanged, reload);
    return () => window.removeEventListener(checklistsChanged, reload);
  }, [reload]);
  useEffect(() => {
    if (offset && !error && !loading && data?.items?.length === 0) setOffset(0);
  }, [data, offset, error, loading]);
  if (error instanceof ApiError && [403, 404].includes(error.status)) return null;
  if (!page && !error && !data?.items?.length && !offset) return null;
  return <section className="mb-7" aria-labelledby="private-steps" aria-busy={loading}>
    <h2 className="flex items-center gap-2 border-b border-set-border pb-3 text-lg font-semibold" id="private-steps">
      <LockKeyhole size={16} aria-hidden/>Private checklists
    </h2>
    {error && <p role="alert" className="text-sm">Couldn’t load checklists.{' '}
      <button type="button" className="min-h-11 underline" disabled={loading} onClick={reload}>Retry</button>
    </p>}
    {page && <PageChecklist spaceId={spaceId} pageId={page} close={() => open(undefined)}/>}
    <ul className="divide-y divide-set-border">
      {data?.items?.map(row => {
        const content = <>
          <span className="min-w-0 flex-1 underline-offset-4 group-hover:underline [overflow-wrap:anywhere]">{row.summary || 'Untitled'}</span>
          <span className="inline-flex items-center gap-1.5 text-sm tabular-nums text-set-accent">
            {row.changed ? 'Page changed' : <>{row.done === row.total && <Check aria-hidden size={16}/>}{row.done} of {row.total} done</>}
          </span>
          <ArrowRight size={16} aria-hidden className="shrink-0 text-set-dim"/>
        </>;
        const style = 'group flex min-h-14 w-full items-center gap-3 py-3 text-left text-[0.9375rem] font-medium';
        return 'pageId' in row ? <li key={'page-' + row.pageId}>
          <button type="button" aria-haspopup="dialog" onClick={() => open(row.pageId)} className={style}>{content}</button>
        </li> : <li key={row.requestId}>
          <Link to={'/app/space/' + spaceId + '/inbox?view=agents&requestId=' + encodeURIComponent(row.requestId)}
            className={style}>{content}</Link>
        </li>;
      })}
    </ul>
    {(!!offset || data?.more) && <div className="flex justify-between gap-2 text-sm">
      <button type="button" className={action} disabled={loading || !offset}
        onClick={() => setOffset(offset - 5)}>Previous checklists</button>
      <button type="button" className={action} disabled={loading || !data?.more}
        onClick={() => setOffset(offset + 5)}>More checklists</button>
    </div>}
  </section>;
}
