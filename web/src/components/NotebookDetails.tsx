import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useBlocker, useLocation } from 'react-router-dom';
import { api } from '../lib/api';
import { useNotebookCatalog } from '../lib/notebookCatalog';
import DocumentTitle from './DocumentTitle';
import WorkspaceDialog from './WorkspaceDialog';

type Details = { id: string; space_id: string; title: string; subject_id?: string | null };
type Change = { title?: string; subjectId?: string | null };
export type ChunkDraft = { sourceId: string; saving: boolean };

export default function NotebookDetails({ notebook, canEdit, onSaved, children, cardWarning, chunkDraft }: {
  notebook: Details; canEdit: boolean; onSaved: (data: Details) => void; children: ReactNode; cardWarning: RefObject<string>;
  chunkDraft?: ChunkDraft;
}) {
  const { topics, allNotebooks } = useNotebookCatalog();
  const subjects = topics.data?.subjects ?? [];
  // Background source indexing can reload the notebook during a rename.
  // Keep local edits separate until the server confirms them.
  const [draft, setDraft] = useState<Change>({});
  const [state, setState] = useState<'idle' | 'saving' | 'failed' | 'saved'>('idle');
  const writing = useRef(false);
  const saving = state === 'saving';
  const dirty = canEdit && (draft.title !== undefined || draft.subjectId !== undefined);
  const location = useLocation();
  // Section changes keep the active correction. A link to a different passage
  // can replace the inspector even when the notebook URL path stays the same.
  function losesCorrection(next: { pathname: string; search: string }) {
    if (!chunkDraft) return false;
    const query = new URLSearchParams(next.search);
    return next.pathname !== location.pathname || (query.has('chunk') && query.get('source') !== chunkDraft.sourceId);
  }
  const blocker = useBlocker(({ nextLocation }) => dirty || saving || !!cardWarning.current || losesCorrection(nextLocation));
  const leavingChunk = blocker.state === 'blocked' && losesCorrection(blocker.location);
  const warning = blocker.state === 'blocked' && cardWarning.current;
  useEffect(() => {
    if (blocker.state !== 'blocked' || saving) return;
    if (dirty) blocker.reset();
    else if (!warning && !leavingChunk) blocker.proceed();
  }, [blocker, saving, dirty, warning, leavingChunk]);
  useEffect(() => {
    if (!dirty && !saving && !chunkDraft) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, saving, chunkDraft]);

  function discard() { setDraft({}); setState('idle'); }
  async function save(changes: Change) {
    if (!canEdit || writing.current) return;
    if (changes.title !== undefined && !changes.title.trim()) {
      setState('failed');
      return;
    }
    const patch: Change = {};
    if (changes.title !== undefined && changes.title.trim() !== notebook.title) patch.title = changes.title.trim();
    if (changes.subjectId !== undefined && changes.subjectId !== (notebook.subject_id ?? null)) patch.subjectId = changes.subjectId;
    if (!Object.keys(patch).length) return discard();
    writing.current = true;
    setState('saving');
    try {
      const { notebook: saved } = await api.patch('/notebooks/' + notebook.id, patch);
      if (saved?.id !== notebook.id || saved?.space_id !== notebook.space_id) throw Error();
      onSaved(saved);
      allNotebooks.update(list => ({
        notebooks: list.notebooks.map(row => row.id === saved.id ? { ...row, title: saved.title, subject_id: saved.subject_id } : row),
      }));
      setDraft({});
      setState('saved');
    } catch { setState('failed'); }
    finally { writing.current = false; }
  }
  return <>
    {blocker.state === 'blocked' && !saving && !dirty && (warning || leavingChunk) && !chunkDraft?.saving &&
      <WorkspaceDialog title={leavingChunk ? 'Discard your chunk edit?' : 'Leave this notebook section?'} close={blocker.reset}>
        {warning && <p className="text-sm">{warning}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="set-btn-ghost min-h-11 text-set-err" onClick={blocker.proceed}>Leave</button>
          <button type="button" className="set-btn min-h-11" data-initial-focus onClick={blocker.reset}>Keep editing</button>
        </div>
      </WorkspaceDialog>}
    {canEdit ? <DocumentTitle label="Notebook title"
      className="set-display min-h-11 py-1 !text-[1.625rem] sm:!text-[2rem]"
      readOnly={saving} value={draft.title ?? notebook.title}
      change={title => { setDraft({ ...draft, title }); setState('idle'); }}
      onKeyDown={e => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape' && !saving) discard();
      }}
      onBlur={() => { if (draft.title !== undefined && state !== 'failed') void save(draft); }}
    /> : <h1 className="set-display min-h-11 break-words py-1 text-[1.625rem] sm:text-[2rem]">{notebook.title}</h1>}
    <div className="flex flex-wrap items-center gap-x-3 text-sm text-set-dim">
    {canEdit && subjects.length > 0 && <select
      aria-label="Subject" className="min-h-11 max-w-[min(100%,14rem)] cursor-pointer rounded-md bg-transparent text-sm font-medium text-set-text [&>option]:bg-set-panel"
      value={(draft.subjectId === undefined ? notebook.subject_id : draft.subjectId) ?? ''}
      disabled={saving}
      onChange={e => {
        const next = { ...draft, subjectId: e.target.value || null };
        setDraft(next);
        void save(next);
      }}>
      <option value="">No subject</option>
      {subjects.map(s => <option key={s.id} value={s.id}>{s.title}</option>)}
    </select>}
    {children}
    </div>
    {canEdit && topics.error && <p className="text-sm text-set-err" role="alert">
      Couldn’t load subjects. <button type="button" className="set-btn min-h-11" onClick={topics.reload}>Retry</button>
    </p>}
    {canEdit && state === 'failed' && <div className="flex flex-wrap items-center gap-2 text-sm" role="alert">
      {draft.title !== undefined && !draft.title.trim() ? 'Enter a notebook title.' : <>
        <span>Couldn’t confirm the notebook change.</span>
        <button type="button" className="set-btn min-h-11" onClick={() => void save(draft)}>Retry save</button>
      </>}
      <button type="button" className="set-btn-ghost min-h-11" onClick={discard}>Discard changes</button>
    </div>}
    {canEdit && (saving || state === 'saved') && <span role="status" className="mt-1 block text-xs text-set-dim">
      {saving ? 'Saving notebook…' : 'Notebook saved'}
    </span>}
  </>;
}
