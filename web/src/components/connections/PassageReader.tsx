import { useLayoutEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowRight, ArrowUpRight, BookOpen, FileText, ScanText, X } from 'lucide-react';
import { ApiError } from '../../lib/api';
import { selectionPath } from '../../lib/sourceQuestion';
import { useApiResource } from '../../lib/useApiResource';
import ReadingPreferences from '../ReadingPreferences';
import { PageStepsButton } from '../PageChecklist';
import type { Passage } from './useAssignments';
import './passageReader.css';

export type PassageTarget = { index: number; title: string; path: string };
type Context = Passage & { before: string; focus: string; after: string; pageRevision?: string };

export function HighlightTerms({ text, query }: { text: string; query: string }) {
  const terms = new Set(query.toLowerCase().match(/[\p{L}\p{N}]+/gu));
  return <>{text.split(/([\p{L}\p{N}]+)/u).map((part, i) =>
    terms.has(part.toLowerCase()) ? <mark key={i} className="rounded-sm bg-set-accent/20 text-set-text">{part}</mark> : part)}</>;
}

export default function PassageReader({ spaceId, workId, version, targets, position, query, move, dismiss }: {
  spaceId: string; workId: string; version: number; targets: PassageTarget[]; position: number;
  query: string; move: (index: number) => void; dismiss: (stale: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const focus = useRef<HTMLSpanElement>(null);
  const changed = useRef(false);
  const close = () => dismiss(changed.current);
  const target = targets[position];
  const result = useApiResource<Context>('/spaces/' + spaceId + '/mcp/mine/handoffs/' +
    workId + '/passages/' + target.index + '?version=' + version);
  const data = result.data;
  const valid = data && !data.unavailable && selectionPath(spaceId, data) === target.path;
  const status = result.error instanceof ApiError ? result.error.status : undefined;
  const unavailable = !result.loading && (!result.error && !valid || status === 403 || status === 404 || status === 409);
  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);
  function showMatch() {
    const passage = focus.current;
    (passage?.querySelector('mark') ?? passage)?.scrollIntoView({ block: 'center', behavior: 'instant' });
  }
  useLayoutEffect(() => {
    if (unavailable) changed.current = true;
    if (valid) showMatch();
  }, [valid, data, unavailable]);

  return <dialog ref={dialog} aria-label="Passage in context" onCancel={close}
    onKeyDown={event => event.stopPropagation()} onClick={event => { if (event.target === event.currentTarget) close(); }}
    className="set-context-reader set-card m-auto overflow-hidden text-set-text">
    <div className="flex h-full min-w-0 flex-col [overflow-wrap:anywhere]">
      <header className="flex shrink-0 items-center gap-2 border-b border-set-border px-4 py-2 sm:px-7">
        <div className="min-w-0 flex-1" aria-live="polite" aria-atomic="true">
          <span className="flex items-center gap-2 text-xs font-medium text-set-accent">
            <BookOpen size={15} aria-hidden/>Passage {position + 1} of {targets.length}
          </span>
          <h2 className="line-clamp-2 text-lg font-semibold leading-tight">{unavailable ? 'Passage unavailable' : target.title}</h2>
        </div>
        <button type="button" aria-label="Close passage" className="set-btn-ghost grid size-11 shrink-0 place-items-center p-0" onClick={close}>
          <X size={20} aria-hidden/>
        </button>
      </header>
      <div data-reading-page className="relative flex min-h-0 flex-1 flex-col">
        {result.loading ? <p role="status" className="p-5 text-set-dim">Opening passage…</p>
        : unavailable ? <div role="alert" className="p-5">
          <p>{status === 403 ? 'Check the agent’s access to this source.' : 'This source changed or is unavailable.'}</p>
          <button type="button" className="set-btn mt-3 min-h-11" onClick={close}>Refresh assignment</button>
        </div>
        : result.error || !valid ? <p role="alert" className="p-5">
          Couldn’t load the passage. <button type="button" className="set-btn ml-1 min-h-11" onClick={result.reload}>Retry</button>
        </p> : <>
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-1 border-b border-set-border px-4 text-sm sm:px-7">
            <Link to={target.path} className="inline-flex min-h-11 items-center gap-2 font-medium text-set-accent hover:underline">
              {data.kind === 'page' ? <FileText size={16} aria-hidden/> : <BookOpen size={16} aria-hidden/>}
              {data.kind === 'notebook' ? 'Open original source' : data.edition ? 'Open edition' : 'Open page'}
              <ArrowUpRight size={15} aria-hidden/>
            </Link>
            {data.kind === 'page' && data.pageRevision && !data.unavailable && <PageStepsButton key={data.pageRevision}
              pageId={data.id} spaceId={spaceId} source={data.pageRevision} markdown={data.before + data.focus + data.after}/>}
            <div className="ml-auto flex items-center">
              <button type="button" className="set-btn-ghost inline-flex min-h-11 min-w-11 items-center justify-center gap-2 p-1"
                onClick={showMatch} aria-label="Jump to match" title="Jump to match">
                <ScanText size={18} aria-hidden/><span className="max-sm:sr-only">Jump to match</span>
              </button>
              <ReadingPreferences/>
            </div>
          </div>
          <article tabIndex={0} aria-label="Source text" className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-6 sm:px-12">
            {data.kind === 'notebook' && <p className="mb-4 text-sm text-set-dim">{['Indexed text', data.title, data.locator].filter(Boolean).join(' · ')}</p>}
            <div data-source-text className="select-text whitespace-pre-wrap">{data.before}<span ref={focus} className="set-context-focus"><HighlightTerms text={data.focus} query={query}/></span>{data.after}</div>
          </article>
        </>}
      </div>
      {targets.length > 1 && <nav aria-label="Matching sources" className="flex shrink-0 items-center justify-between gap-2 border-t border-set-border px-4 py-2 sm:px-7">
        <button type="button" className="set-btn flex min-h-11 items-center gap-1" disabled={!position}
          onClick={() => move(position - 1)}><ArrowLeft size={16} aria-hidden/>Previous</button>
        <span aria-hidden className="set-context-tabs">{targets.map((item, n) =>
          <i key={item.index} data-here={position === n}/>)}</span>
        <button type="button" className="set-btn flex min-h-11 items-center gap-1" disabled={position + 1 === targets.length}
          onClick={() => move(position + 1)}>Next<ArrowRight size={16} aria-hidden/></button>
      </nav>}
    </div>
  </dialog>;
}
