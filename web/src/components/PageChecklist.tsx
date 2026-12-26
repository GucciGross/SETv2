import { useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, ListChecks, X } from 'lucide-react';
import { ApiError } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';
import { useInboxRefresh } from '../lib/useInboxRefresh';
import PrivateSteps, { type ChecklistState } from './PrivateSteps';

type PageState = ChecklistState & { version: string; source: string; title: string };
type Target = { spaceId: string; pageId: string };

function url({ spaceId, pageId }: Target) {
  return '/spaces/' + spaceId + '/mytasks/checklists/' + encodeURIComponent(pageId);
}

// Only ask about plausible saved lists. The server decides if the entire
// page can be represented, including its warnings, and binds the revision.
export function PageStepsButton({ markdown, history, source, ...target }: Target & {
  markdown: string; history?: string; source?: string;
}) {
  const [open, show] = useState(false);
  const candidate = (source || history) && markdown.length <= 3000 &&
    (markdown.match(/^(?:\d+[.)]|[-*•])[ \t]+(?!\[[ xX]\])/gm)?.length ?? 0) >= 2;
  const { data, reload } = useApiResource<PageState>(candidate ? url(target) : null);
  const eligible = data?.steps?.length && (source ? data.source === source : data.version === history);
  if (!eligible && !open) return null;
  return <>
    <button type="button" aria-haspopup="dialog" aria-label="Private checklist" onClick={() => show(true)}
      className="set-btn-ghost inline-flex min-h-11 items-center gap-1.5">
      <ListChecks size={16} aria-hidden/><span className="sm:hidden">Checklist</span>
      <span className="hidden sm:inline">Private checklist</span>
    </button>
    {open && <PageChecklist {...target} expected={data?.version} close={() => { show(false); reload(); }}/>}
  </>;
}

export function PageChecklist({ close, expected, ...target }: Target & { close: () => void; expected?: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { spaceId, pageId } = target;
  const endpoint = url(target);
  const { data, error, loading, reload } = useApiResource<PageState>(endpoint);
  useInboxRefresh(true, null, reload);
  const denied = error instanceof ApiError && [403, 404].includes(error.status);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    el.querySelector('h2')?.focus({ preventScroll: true });
    return () => el.close();
  }, []);
  return <dialog ref={dialog} aria-label="Page checklist" onKeyDown={e => e.stopPropagation()}
    onCancel={e => { e.preventDefault(); e.stopPropagation(); close(); }}
    onClick={e => { if (e.target === e.currentTarget) close(); }}
    className="set-onboarding set-card m-auto max-h-[calc(100dvh-1.5rem)] w-[min(33rem,calc(100%-1.5rem))] max-w-none overflow-y-auto overscroll-contain p-0 text-left text-set-text backdrop:bg-black/60">
    <section className="min-w-0 p-4 text-sm leading-relaxed [overflow-wrap:anywhere] sm:p-6">
      <div className="mb-1 flex items-start justify-between gap-3">
        <h2 tabIndex={-1} className="set-display text-2xl focus:outline-none">{denied || !data ? 'Page checklist' : data.title || 'Untitled'}</h2>
        <button type="button" aria-label="Close checklist" onClick={close}
          className="set-btn-ghost -mr-2 -mt-2 grid size-11 shrink-0 place-items-center p-0"><X size={18}/></button>
      </div>
      {denied ? <p role="alert">This page is unavailable.</p>
        : error ? <p role="alert">Couldn’t load the checklist.{' '}
          <button type="button" disabled={loading} onClick={reload} className="min-h-11 underline">Retry</button>
        </p> : !data ? <p role="status">Opening checklist…</p> : <>
          {expected && expected !== data.version && !data.previous && <p role="status" className="py-2">
            The page changed. These are the latest steps.
          </p>}
          <PrivateSteps key={data.version} spaceId={spaceId} endpoint={endpoint} version={data.version} progress={data} refresh={reload}/>
          {!expected && <Link onClick={close} to={'/app/space/' + spaceId + '/page/' + pageId}
            className="mt-1 inline-flex min-h-11 items-center gap-1.5 font-medium text-set-accent hover:underline">
            Open page <ArrowUpRight size={15} aria-hidden/>
          </Link>}
        </>}
    </section>
  </dialog>;
}
