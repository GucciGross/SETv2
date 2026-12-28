import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, X } from 'lucide-react';
import { useApiResource } from '../lib/useApiResource';
import { readingSections } from '../lib/sourceReading';
import { SourceText } from './NotebookCitations';
import ReadingPreferences from './ReadingPreferences';
import KnowledgeTags from './KnowledgeTags';

type Source = { id: string; notebook_id: string; name: string; kind: string; text_content: string | null };

// Search excerpts overlap, and edited chunks need not match the imported copy.
// Show only the original extracted text for this notebook's selected source.
export default function NotebookReader({ notebookId, source, close, spaceId, editTags, saved }: {
  notebookId: string; source: { id: string; name: string; tags?: string[] }; close: () => void;
  spaceId: string; editTags: boolean; saved: (tags: string[]) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const [plainOverride, setPlain] = useState<boolean>();
  const [section, setSection] = useState(0);
  const result = useApiResource<{ source: Source }>('/sources/' + source.id);
  const row = result.data?.source;
  const plain = plainOverride ?? (row?.kind === 'transcript');
  const valid = row?.id === source.id && row.notebook_id === notebookId;
  const text = valid && typeof row.text_content === 'string' ? row.text_content : '';
  const parts = useMemo(() => text.trim() ? readingSections(text) : [], [text]);

  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    modal.querySelector('h1')?.focus({ preventScroll: true });
    return () => modal.close();
  }, []);
  useLayoutEffect(() => {
    if (page.current) page.current.scrollTop = 0;
  }, [section]);

  return <dialog ref={dialog} aria-labelledby="source-title" onCancel={close}
    onKeyDown={event => event.stopPropagation()}
    onClick={event => { if (event.target === event.currentTarget) close(); }}
    className="set-card set-onboarding m-auto h-[min(52rem,calc(100dvh-2rem))] max-h-none w-[min(48rem,calc(100%-2rem))] max-w-none overflow-hidden p-0 text-set-text backdrop:bg-black/60 max-sm:h-dvh max-sm:w-full max-sm:rounded-none">
    <div className="relative flex h-full min-w-0 flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
      <header className="flex shrink-0 items-center gap-3 border-b border-set-border px-4 py-2 sm:px-7">
        <div className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 text-xs font-medium text-set-accent"><BookOpen size={14} aria-hidden/>Original source</span>
          <h1 id="source-title" className="line-clamp-2 text-lg font-semibold leading-tight outline-none [overflow-wrap:anywhere]">{source.name}</h1>
        </div>
        <button type="button" aria-label="Close reader" className="set-btn-ghost grid size-11 shrink-0 place-items-center p-0" onClick={close}>
          <X size={19} aria-hidden/>
        </button>
      </header>
      <div data-reading-page ref={page} tabIndex={0} aria-label="Source text" role="region"
        className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-5 pb-12 pt-2 sm:px-12">
        {valid && <KnowledgeTags kind="source" id={source.id} spaceId={spaceId} canEdit={editTags}
          tags={source.tags ?? []} saved={saved} beforeSearch={close} />}
        {result.loading && <p role="status" className="mt-5">Opening source…</p>}
        {!result.loading && (result.error || !valid ? <p className="mt-5" role="alert">
          Couldn’t load this source. <button type="button" className="set-btn min-h-11" onClick={result.reload}>Retry</button>
        </p> : !parts.length ? <p className="mt-5 text-set-dim">This source has no extracted text.</p>
          : <>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-x-3 border-b border-set-border pb-1 text-sm">
              <button type="button" aria-pressed={plain} className="min-h-11 text-set-accent hover:underline" onClick={() => setPlain(!plain)}>
                {plain ? 'Show formatting' : 'Show plain text'}
              </button>
              <ReadingPreferences />
            </div>
            <article data-source-text className="prose-set select-text">
              {plain ? <div className="whitespace-pre-wrap">{parts[section]}</div> : <SourceText text={parts[section]}/>}
            </article>
          </>)}
      </div>
      {parts.length > 1 && <nav aria-label="Source sections" className="flex shrink-0 items-center justify-between gap-3 border-t border-set-border px-4 py-2">
        <button type="button" className="set-btn grid size-11 place-items-center p-0" aria-label="Previous section" disabled={!section} onClick={() => setSection(section - 1)}>
          <ArrowLeft size={16} aria-hidden/>
        </button>
        <span aria-live="polite" className="text-sm tabular-nums">Section {section + 1} of {parts.length}</span>
        <button type="button" className="set-btn grid size-11 place-items-center p-0" aria-label="Next section" disabled={section + 1 >= parts.length} onClick={() => setSection(section + 1)}>
          <ArrowRight size={16} aria-hidden/>
        </button>
      </nav>}
    </div>
  </dialog>;
}
