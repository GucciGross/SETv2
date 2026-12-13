import { useLayoutEffect, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, LockKeyhole, Search, X } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { lessonUrl } from '../lib/learningPaths';
import { useApiResource } from '../lib/useApiResource';
import { confirmDialog } from './Confirm';

interface Note { text: string; version: string; updatedAt: string }
interface NoteResult { note: Note | null; emptyVersion?: string }
interface Step { pathId: string; index: number; pageId: string; pathTitle: string; pageTitle?: string }
export type NoteGuard = MutableRefObject<(() => Promise<boolean>) | null>;
interface EditorProps extends Step { spaceId: string; guard: NoteGuard; disabled: boolean }

const endpoint = (spaceId: string) => '/spaces/' + spaceId + '/study-notes';

function Trigger({ label, disabled, children }: {
  label: string; disabled?: boolean; children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" aria-haspopup="dialog" disabled={disabled}
      className="set-btn-ghost inline-flex min-h-11 items-center gap-2 !px-2 disabled:opacity-50"
      onClick={event => { event.currentTarget.focus({ preventScroll: true }); setOpen(true); }}>
      <LockKeyhole size={15} aria-hidden />{label}
    </button>
    {open && children(() => setOpen(false))}
  </>;
}

function Panel({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return <dialog ref={dialog} aria-label={title} onKeyDown={event => event.stopPropagation()}
    onCancel={event => { event.preventDefault(); close(); }}
    className="set-card fixed inset-x-0 bottom-auto mx-auto my-0 w-[calc(100%-1.5rem)] max-w-xl -translate-y-1/2 overflow-hidden p-0 text-sm text-set-text shadow-pop open:flex flex-col backdrop:bg-black/60"
    style={{ top: 'calc(var(--set-viewport-top, 0px) + var(--set-viewport-height, 100dvh) / 2)',
      maxHeight: 'calc(var(--set-viewport-height, 100dvh) - var(--set-safe-bottom) - var(--set-safe-top) - 24px)' }}>
    <header className="flex shrink-0 items-center gap-2.5 border-b border-set-border py-1 pl-4 pr-1 sm:py-2 sm:pl-6 sm:pr-3">
      <LockKeyhole size={17} aria-hidden className="text-set-dim" />
      <h2 className="mr-auto text-base font-semibold">{title}</h2>
      <button type="button" aria-label="Close" className="set-btn-ghost grid size-11 place-items-center"
        onClick={close}><X size={18} aria-hidden /></button>
    </header>
    <div className="min-h-0 overflow-y-auto overscroll-contain p-4 [overflow-wrap:anywhere] sm:p-6">{children}</div>
  </dialog>;
}

function ReadError({ reload }: { reload: () => void }) {
  return <p role="alert">Could not load your study notes.
    <button type="button" className="ml-2 min-h-11 underline" onClick={reload}>Retry</button>
  </p>;
}

export function StudyNotes({ spaceId }: { spaceId: string }) {
  return <Trigger label="Study notes">{close => <RecentNotes spaceId={spaceId} close={close} />}</Trigger>;
}

function RecentNotes({ spaceId, close }: { spaceId: string; close: () => void }) {
  const { data, loading, error, reload } = useApiResource<{ notes: (Note & Step)[] }>(endpoint(spaceId));
  const [filter, setFilter] = useState('');
  const term = filter.trim().toLowerCase();
  const notes = data?.notes ?? [];
  const matches = notes.filter(note =>
    [note.pageTitle, note.pathTitle, note.text].some(value => value?.toLowerCase().includes(term)));
  return <Panel title="Private study notes" close={close}>
    {loading ? <p role="status">Loading notes…</p> : error ? <ReadError reload={reload} />
      : !notes.length ? <p className="py-3 leading-relaxed text-set-dim">Open a lesson and choose <strong className="font-medium text-set-text">Study note</strong> to write your first note.</p> : <>
        <div className="relative">
          <Search aria-hidden size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-set-dim" />
          <input type="search" className="set-input block min-h-11 !pl-10 max-md:text-base" aria-label="Filter study notes"
            placeholder="Filter by lesson, path or text" value={filter} onChange={event => setFilter(event.target.value)} />
        </div>
        {notes.length === 100 && <p className="mt-2 text-set-dim">Showing your 100 most recent notes.</p>}
        {!matches.length && <p role="status" className="mt-3 text-set-dim">No matching notes.</p>}
        <ul className="mt-2 divide-y divide-set-border">
          {matches.map(note => <li key={note.pathId + ':' + note.index} className="py-4 last:pb-0">
            <div className="flex flex-wrap justify-between gap-x-3 text-xs text-set-dim">
              <span>{note.pathTitle} · Step {note.index + 1}</span>
              <time dateTime={note.updatedAt}>{new Date(note.updatedAt).toLocaleDateString()}</time>
            </div>
            <Link to={lessonUrl(spaceId, note.pathId, note.pageId, note.index)}
              className="inline-flex min-h-11 max-w-full items-center gap-2 text-base font-semibold underline-offset-4 hover:underline">
              {note.pageTitle || 'Untitled'}<ArrowRight size={15} className="shrink-0" aria-hidden />
              <span className="sr-only">Open {note.pathTitle} step {note.index + 1}</span>
            </Link>
            <p className="whitespace-pre-wrap leading-relaxed">{note.text}</p>
          </li>)}
        </ul>
      </>}
  </Panel>;
}

export function StudyNote(props: EditorProps) {
  return <Trigger label="Study note" disabled={props.disabled}>
    {close => <NoteEditor {...props} close={close} />}
  </Trigger>;
}

function NoteEditor({ spaceId, pathId, index, pageId, pathTitle, pageTitle, guard, close }: EditorProps & { close: () => void }) {
  const url = endpoint(spaceId);
  const query = new URLSearchParams({ path: pathId, index: String(index), page: pageId });
  const { data, error, loading, reload, update } = useApiResource<NoteResult>(url + '?' + query);
  const [draft, setDraft] = useState<string>();
  const [writing, setWriting] = useState<'save' | 'delete'>();
  const [result, setResult] = useState<'saved' | 'deleted' | 'failed' | 'delete-failed'>();
  const [conflict, setConflict] = useState(false);
  const saved = data?.note?.text ?? '';
  const text = draft ?? saved;
  const dirty = text !== saved;
  const failed = result === 'failed' || result === 'delete-failed';
  const protect = dirty || !!writing || conflict || failed;
  const blocked = !!writing || !!error || loading;
  const textarea = useRef<HTMLTextAreaElement>(null);

  async function requestClose() {
    if (writing) return false;
    if (protect && !await confirmDialog({ title: 'Discard study note changes?',
      body: 'You will lose your unsaved text.', confirmLabel: 'Discard changes', cancelLabel: 'Keep writing', danger: true })) return false;
    close();
    return true;
  }

  useLayoutEffect(() => {
    guard.current = protect ? requestClose : null;
    return () => { guard.current = null; };
  });

  async function acceptLatest() {
    if (dirty && !await confirmDialog({ title: 'Use the latest version?',
      body: 'This discards your unsaved text.', confirmLabel: 'Use latest', cancelLabel: 'Keep writing', danger: true })) return;
    setDraft(undefined);
    setResult(undefined);
    setConflict(false);
    textarea.current?.focus();
  }

  async function write(remove: boolean) {
    if (blocked || !data || (!remove && (!text.trim() || !dirty))) return;
    if (remove && !await confirmDialog({
      title: 'Delete study note?', body: 'This removes your note for this step, including unsaved edits.',
      confirmLabel: 'Delete note', cancelLabel: 'Keep note', danger: true,
    })) return;
    if (!textarea.current?.isConnected) return;
    setWriting(remove ? 'delete' : 'save');
    setResult(undefined);
    try {
      const response = await api.put<NoteResult>(url, {
        pathId, index, pageId, text: remove ? '' : text,
        // Deletion can leave a version. A stale tab must not resurrect it.
        version: data.note?.version ?? data.emptyVersion ?? null,
      });
      update(() => response);
      setDraft(current => remove || current === text ? undefined : current);
      setConflict(false);
      setResult(remove ? 'deleted' : 'saved');
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 409) {
        // Preserve the local copy, including a pending deletion. Re-read for
        // comparison only. A replacement always requires a new user action.
        setDraft(current => current ?? text);
        setConflict(true);
        reload();
      } else setResult(remove ? 'delete-failed' : 'failed');
    } finally { setWriting(undefined); }
  }

  return <Panel title="Private study note" close={() => void requestClose()}>
    <p className="mb-4 leading-relaxed text-set-dim">{pathTitle} · Step {index + 1}{pageTitle && ' · ' + pageTitle}</p>
    {loading ? <p role="status">Loading note…</p> : error && <ReadError reload={reload} />}
    {data && <>
      <textarea ref={textarea} aria-label="Study note" className="set-input block resize-y px-4 py-3 text-base leading-relaxed" placeholder="What do you want to remember?"
        autoFocus rows={6} autoComplete="off" maxLength={4000} value={text} readOnly={writing === 'delete'}
        onChange={event => { setDraft(event.target.value); setResult(undefined); }} />
      <div className="mt-2 flex items-baseline justify-between gap-2 text-xs text-set-dim">
        <span role="status">{writing ? (writing === 'save' ? 'Saving…' : 'Deleting…')
          : dirty ? 'Unsaved changes' : result === 'saved' ? 'Note saved' : result === 'deleted' ? 'Note deleted' : ''}</span>
        <span className="tabular-nums">{text.length}/4000</span>
      </div>
      {failed && <p role="alert" className="mt-3">
        {result === 'delete-failed' ? 'Could not confirm deletion.' : 'Could not confirm the save.'} Your text is still here.
      </p>}
      {conflict && !loading && !error && <div className="mt-3 border-l-2 border-set-warn pl-3">
        <p role="alert">{data.note ? 'This note changed elsewhere. Compare your text with the latest saved note.'
          : 'This note was deleted elsewhere. Saving your version will restore it.'}</p>
        {data.note && <p className="mt-2 whitespace-pre-wrap text-set-dim">{saved}</p>}
      </div>}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
        {conflict ? <button type="button" className="set-btn-ghost min-h-11 disabled:opacity-50"
          disabled={blocked} onClick={() => void acceptLatest()}>Use latest</button>
          : data.note && <button type="button" className="set-btn-ghost min-h-11 hover:!text-set-err disabled:opacity-50"
          disabled={blocked} onClick={() => void write(true)}>{result === 'delete-failed' ? 'Retry delete' : 'Delete note'}</button>}
        <button type="button" className="set-btn-primary ml-auto min-h-11" disabled={blocked || !dirty || !text.trim()}
          onClick={() => void write(false)}>
          {conflict ? 'Save my version' : result === 'failed' ? 'Retry save' : 'Save note'}
        </button>
      </div>
    </>}
  </Panel>;
}
