import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useBlocker } from 'react-router-dom';
import { api } from '../lib/api';
import { useNotebookCatalog } from '../lib/notebookCatalog';

type Details = { id: string; space_id: string; title: string; subject_id?: string | null };
type Change = { title?: string; subjectId?: string | null };

export default function NotebookDetails({ notebook, canEdit, onSaved, children, cardWarning }: {
  notebook: Details; canEdit: boolean; onSaved: (data: Details) => void; children: ReactNode; cardWarning: RefObject<string>;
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
  const blocker = useBlocker(() => dirty || saving || !!cardWarning.current);
  useEffect(() => {
    if (blocker.state !== 'blocked' || saving) return;
    if (dirty || (cardWarning.current && !confirm(cardWarning.current))) blocker.reset();
    else blocker.proceed();
  }, [blocker, saving, dirty, cardWarning]);
  useEffect(() => {
    if (!dirty && !saving) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, saving]);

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
    {canEdit ? <input aria-label="Notebook title"
      className="min-h-11 w-full rounded-md bg-transparent py-1 text-2xl font-semibold tracking-tight text-set-text"
      readOnly={saving} value={draft.title ?? notebook.title}
      onChange={e => { setDraft({ ...draft, title: e.target.value }); setState('idle'); }}
      onKeyDown={e => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape' && !saving) discard();
      }}
      onBlur={() => { if (draft.title !== undefined && state !== 'failed') void save(draft); }}
    /> : <h1 className="break-words py-1 text-2xl font-semibold tracking-tight">{notebook.title}</h1>}
    {children}
    {canEdit && subjects.length > 0 && <select
      aria-label="Subject" className="set-input mt-1.5 min-h-11 max-w-full text-sm sm:!w-52"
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
