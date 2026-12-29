import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { useOperation, useRefresh } from '../../lib/operation';
import type { Frame, Item, Resource, Snapshot } from './model';

type Pin = { revision: string; releaseId: string | null };
type Ref = {
  objectId: string;
  slot: 'link' | 'card' | 'frame';
  kind: Resource['kind'];
  sourceId: string;
};
export type Confirmation = Ref & Pin;
type Source = Ref & {
  status: 'unrecorded' | 'unavailable' | 'current' | 'changed';
  recorded:
    | (Pin & { version: number; userId: string | null; agentId: string | null; createdAt: string })
    | null;
  latest: (Pin & { title: string; url: string }) | null;
};
type Response = { sources: Source[] };
type Context = {
  values: Map<string, Source>;
  confirm?: (ref: Confirmation) => void;
  failed: boolean;
  retry: () => void;
};
const Sources = createContext<Context | null>(null);
const key = (ref: Ref) => ref.objectId + ':' + ref.slot + ':' + ref.kind + ':' + ref.sourceId;

export function CanvasSources({
  space,
  saved,
  confirm,
  children,
}: {
  space: string;
  saved: Snapshot;
  confirm?: Context['confirm'];
  children: ReactNode;
}) {
  const kinds = useMemo(() => {
    const result = new Set<string>();
    for (const o of saved.board.objects) {
      if (o.kind === 'page') result.add('page');
      if (o.resource) result.add(o.resource.kind);
    }
    if (saved.board.frames.some((f) => f.activityId)) result.add('activity');
    return result;
  }, [saved.board]);
  const { version } = saved;
  const operation = (kind: string) => (kinds.has(kind) ? 'list_canvas_sources' : null);
  const pages = useOperation<Response>(space, operation('page'), { version, kind: 'page' });
  const activities = useOperation<Response>(space, operation('activity'), { version, kind: 'activity' });
  const issues = useOperation<Response>(space, operation('issue'), { version, kind: 'issue' });
  useRefresh(['set:training-changed', 'set:remote-page-update'], pages.reload);
  useRefresh(['set:training-changed'], activities.reload);
  useRefresh(['set:issue-updated'], issues.reload);
  const values = useMemo(() => {
    const result = new Map<string, Source>();
    for (const list of [pages.data, activities.data, issues.data])
      for (const ref of list?.sources ?? []) result.set(key(ref), ref);
    return result;
  }, [pages.data, activities.data, issues.data]);
  const failed = !!(pages.error || activities.error || issues.error);
  const retry = () => {
    pages.reload();
    activities.reload();
    issues.reload();
  };
  return <Sources.Provider value={{ values, confirm, failed, retry }}>{children}</Sources.Provider>;
}

export function useLinkedTarget(objectId: string, resource: Resource) {
  const context = useContext(Sources);
  return context?.values.get(key({ objectId, slot: 'link', kind: resource.kind, sourceId: resource.id }));
}

function describe(kind: Resource['kind'], ref: Pin) {
  if (kind === 'issue') return 'Issue v' + ref.revision;
  return ref.releaseId ? 'Release ' + ref.releaseId.slice(0, 8) : 'Revision ' + ref.revision.slice(0, 8);
}

export function SourceTrail({ item }: { item: Item | Frame }) {
  const context = useContext(Sources);
  if (!context) return null;
  const refs: Ref[] = [];
  if ('kind' in item) {
    if (item.kind === 'page')
      refs.push({ objectId: item.id, slot: 'card', kind: 'page', sourceId: item.pageId });
    if (item.resource)
      refs.push({ objectId: item.id, slot: 'link', kind: item.resource.kind, sourceId: item.resource.id });
  } else if (item.activityId)
    refs.push({ objectId: item.id, slot: 'frame', kind: 'activity', sourceId: item.activityId });
  if (!refs.length) return null;
  if (context.failed)
    return (
      <p role="alert">
        Couldn’t check links.{' '}
        <button className="underline" onClick={context.retry}>
          Retry
        </button>
      </p>
    );
  return (
    <>
      {refs.map((ref) => {
        const source = context.values.get(key(ref));
        if (!source) return null;
        const { latest, recorded, status } = source;
        const changed = status === 'changed';
        const name =
          ref.kind === 'page' && (latest?.releaseId || recorded?.releaseId)
            ? 'Release'
            : ref.kind === 'issue'
              ? 'Issue'
              : ref.kind === 'activity'
                ? 'Activity'
                : 'Page';
        return (
          <details className="canvas-source" key={ref.slot}>
            <summary className={status === 'current' ? 'text-set-dim' : 'text-set-text font-semibold'}>
              {changed
                ? name + ' changed'
                : status === 'unavailable'
                  ? name + ' unavailable'
                  : recorded
                    ? describe(ref.kind, recorded) + ' · Current'
                    : 'No recorded revision'}
            </summary>
            {recorded && (
              <p>
                Linked by{' '}
                {recorded.agentId ? 'agent ' + recorded.agentId.slice(0, 8) : 'a member'} in canvas v
                {recorded.version} · {new Date(recorded.createdAt).toLocaleDateString()}
              </p>
            )}
            {latest && (changed || !recorded) && (
              <>
                <a href={latest.url} className="text-set-accent underline" target="_blank" rel="noreferrer">
                  {latest.title} · {describe(ref.kind, latest)}{' '}
                  <ArrowUpRight size={14} className="inline" aria-label="Opens in another tab" />
                </a>
                {context.confirm && (
                  <button
                    className="set-btn"
                    onClick={() =>
                      context.confirm!({ ...ref, revision: latest.revision, releaseId: latest.releaseId })
                    }
                  >
                    Use this revision
                  </button>
                )}
              </>
            )}
            {recorded && (
              <dl className="space-y-1 pb-2">
                {recorded.releaseId && (
                  <div>
                    <dt className="text-set-dim">Linked release</dt>
                    <dd className="select-text font-mono text-xs">{recorded.releaseId}</dd>
                  </div>
                )}
                <div>
                  <dt className="text-set-dim">Linked revision</dt>
                  <dd className="select-text font-mono text-xs">{recorded.revision}</dd>
                </div>
              </dl>
            )}
          </details>
        );
      })}
    </>
  );
}
