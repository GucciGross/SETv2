import { useEffect, useRef, useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { BookOpen, FolderInput, FolderPlus, Plus, Telescope } from 'lucide-react';
import ListFilter from '../components/ListFilter';
import WorkspaceDialog from '../components/WorkspaceDialog';
import { api } from '../lib/api';
import { useApp } from '../stores/app';
import { isRunNotebook } from '../lib/utils';
import { notebookAccess } from '../lib/notebookAccess';
import { useNotebookCatalog, type NotebookSummary } from '../lib/notebookCatalog';

export default function NotebookCollection() {
  const { spaceId } = useParams();
  const space = useApp(s => s.currentSpaceId === spaceId ? s.spaces.find(item => item.id === spaceId) : undefined);
  const access = notebookAccess(space);
  const navigate = useNavigate();
  const { allNotebooks, topics } = useNotebookCatalog();
  const notebooks = allNotebooks.data?.notebooks ?? [];
  const subjects = topics.data?.subjects ?? [];
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [title, setTitle] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [subject, setSubject] = useState('');
  const [filter, setFilter] = useState('');
  const [form, setForm] = useState<'notebook' | 'subject'>();
  const [moving, setMoving] = useState<NotebookSummary>();
  const [destination, setDestination] = useState('');
  const opener = useRef<HTMLButtonElement | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (form) input.current?.focus(); }, [form]);
  const refresh = () => { allNotebooks.reload(); topics.reload(); };
  const failed = !!(allNotebooks.error || topics.error);

  // Deep Research has its own list of runs for a question.
  const mine = space?.cloud ? notebooks : notebooks.filter(n => !isRunNotebook(n));
  const runs = notebooks.length - mine.length;
  const query = filter.trim().toLocaleLowerCase();
  const groups = new Map(subjects.map(s => [s.id, { ...s, books: [] as NotebookSummary[] }]));
  const unfiled: NotebookSummary[] = [];
  let hits = 0;
  for (const book of mine) {
    const group = book.subject_id ? groups.get(book.subject_id) : undefined;
    if (query && ![book.title, book.description, group?.title].some(v => v?.toLocaleLowerCase().includes(query))) continue;
    (group?.books ?? unfiled).push(book);
    hits++;
  }

  function closeForm() {
    setForm(undefined);
    setProblem('');
    opener.current?.focus({ preventScroll: true });
  }

  function toggle(which: typeof form, button: HTMLButtonElement) {
    if (which === form) return closeForm();
    opener.current = button;
    setProblem('');
    setForm(which);
  }

  async function create() {
    if (busy || !spaceId) return;
    setProblem('');
    setBusy(true);
    try {
      if (form === 'subject' && access.subjects && subject.trim()) {
        const result = await api.post('/spaces/' + spaceId + '/subjects', { title: subject.trim() });
        setSubject('');
        setSubjectId(result.subject.id);
        setFilter('');
        closeForm();
      } else if (form === 'notebook' && access.notebooks && title.trim()) {
        const { notebook } = await api.post('/spaces/' + spaceId + '/notebooks', { title: title.trim(), subjectId: subjectId || undefined });
        if (mounted.current) navigate('/app/space/' + spaceId + '/notebook/' + notebook.id);
      }
    } catch {
      setProblem(form === 'notebook' ? 'Couldn’t confirm notebook creation. Check the list before trying again.'
        : 'Couldn’t confirm the new subject. Check the list before trying again.');
    } finally {
      setBusy(false);
      if (form === 'subject') topics.reload();
      else allNotebooks.reload();
    }
  }

  async function move() {
    if (!moving || busy || !access.notebooks) return;
    setProblem('');
    setBusy(true);
    try {
      await api.patch('/notebooks/' + moving.id, { subjectId: destination || null });
      setMoving(undefined);
    } catch {
      setProblem('Couldn’t confirm the change. Check the notebook’s subject before trying again.');
    } finally {
      setBusy(false);
      allNotebooks.reload();
    }
  }

  const options = <>
    <option value="">No subject</option>
    {subjects.map(s => <option key={s.id} value={s.id}>{s.title}</option>)}
  </>;
  const rows = (books: NotebookSummary[]) => (
    <ul className="divide-y divide-set-border border-y border-set-border">
      {books.map(book => (
        <li key={book.id} className="group flex items-center gap-2 hover:bg-set-panel2/60 motion-safe:transition-colors">
          <Link className="flex min-h-16 min-w-0 flex-1 items-center gap-3 py-3 sm:px-3" aria-label={book.title}
            to={'/app/space/' + spaceId + '/notebook/' + book.id}>
            <BookOpen size={18} aria-hidden className="shrink-0 text-set-dim group-hover:text-set-accent" />
            <span className="min-w-0 flex-1 break-words sm:flex sm:flex-wrap sm:items-center sm:gap-x-4">
              <span className="block min-w-0 flex-1 text-[0.9375rem] font-semibold">{book.title}</span>
              <span className="mt-1 block text-xs tabular-nums text-set-dim sm:mt-0">
                {book.source_count} {Number(book.source_count) === 1 ? 'source' : 'sources'}
                {Number(book.chunk_count) > 0 && <> · {book.chunk_count} {Number(book.chunk_count) === 1 ? 'chunk' : 'chunks'}</>}
              </span>
              {book.description && <span className="mt-1 block basis-full text-sm leading-relaxed text-set-dim">{book.description}</span>}
            </span>
          </Link>
          {access.notebooks && subjects.length > 0 && (
            <button type="button" className="set-btn-ghost grid size-11 shrink-0 place-items-center p-0"
              title="Move to subject" aria-label={'Move ' + book.title + ' to subject'} aria-haspopup="dialog"
              disabled={busy} onClick={e => {
                e.currentTarget.focus({ preventScroll: true });
                setProblem('');
                setDestination(book.subject_id ?? '');
                setMoving(book);
              }}>
              <FolderInput size={17} aria-hidden />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
  const newSubject = form === 'subject';
  return (
    <>
      <header className="mb-5 flex flex-wrap items-center gap-2">
        <h1 className="set-display mr-auto text-[2rem] min-[360px]:text-4xl sm:text-[2.625rem]">Notebooks</h1>
        {access.notebooks && <button type="button" className="set-btn-primary flex min-h-11 items-center gap-1.5 max-sm:px-3"
          aria-label="New notebook" aria-expanded={form === 'notebook'} disabled={busy} onClick={e => toggle('notebook', e.currentTarget)}>
          <Plus size={16} aria-hidden /> <span>New<span className="max-sm:sr-only"> notebook</span></span>
        </button>}
      </header>
      <div className="mb-6 flex flex-wrap items-stretch gap-2 empty:hidden">
        {mine.length > 0 && <ListFilter label="Filter notebooks" value={filter} change={setFilter} />}
        {access.subjects && <button type="button" disabled={busy} className="set-btn-ghost inline-flex min-h-11 items-center gap-2 px-2"
          aria-expanded={newSubject} onClick={e => toggle('subject', e.currentTarget)}>
          <FolderPlus size={16} aria-hidden /> New subject
        </button>}
      </div>
      {form && (newSubject ? access.subjects : access.notebooks) && (
        <form className="mb-6 flex flex-wrap items-center gap-2 border-y border-set-border py-4"
          aria-label={newSubject ? 'New subject' : 'New notebook'} onSubmit={e => { e.preventDefault(); void create(); }}
          onKeyDown={e => { if (e.key === 'Escape' && !busy && !e.nativeEvent.isComposing) closeForm(); }}>
          <input ref={input} disabled={busy} className="set-input min-h-11 min-w-0 flex-[1_1_14rem] max-md:text-base"
            aria-label={newSubject ? 'Subject name' : 'New notebook title'} placeholder={newSubject ? 'Subject name' : 'Notebook title'}
            maxLength={newSubject ? 120 : undefined} value={newSubject ? subject : title}
            onChange={e => (newSubject ? setSubject : setTitle)(e.target.value)} />
          {!newSubject && subjects.length > 0 && (
            <select className="set-input min-h-11 max-md:text-base sm:max-w-44" aria-label="New notebook subject" disabled={busy}
              value={subjectId} onChange={e => setSubjectId(e.target.value)}>{options}</select>
          )}
          <button type="submit" disabled={busy || !(newSubject ? subject : title).trim()}
            className="set-btn-primary min-h-11">{busy ? 'Creating…' : 'Create'}</button>
          <button type="button" disabled={busy} className="set-btn-ghost min-h-11" onClick={closeForm}>Cancel</button>
        </form>
      )}
      {failed && <p className="mb-3 text-sm text-set-err" role="alert">
        Couldn’t refresh notebooks and subjects. <button className="set-btn min-h-11" type="button" onClick={refresh}>Retry</button>
      </p>}
      {problem && !moving && <p className="mb-3 text-sm text-set-err" role="alert">{problem}</p>}
      {allNotebooks.loading && !allNotebooks.data && <p role="status">Loading notebooks…</p>}
      {query && <p role="status" className={hits ? 'sr-only' : 'border-t border-set-border py-7 text-set-dim'}>
        {hits ? hits + (hits === 1 ? ' notebook' : ' notebooks') : 'No matching notebooks.'}
      </p>}
      {Array.from(groups.values()).map(s => query && !s.books.length ? null : (
        <section key={s.id} className="mb-6">
          <div className="mb-2 flex items-center gap-2.5">
            <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ background: s.color }} />
            <h2 className="min-w-0 break-words text-base font-semibold">{s.title}</h2>
            <span className="text-xs tabular-nums text-set-dim">{s.books.length}</span>
          </div>
          {s.books.length > 0 && rows(s.books)}
        </section>
      ))}
      {unfiled.length > 0 && <>
        {groups.size > 0 && <h2 className="mb-2 text-base font-semibold">No subject</h2>}
        {rows(unfiled)}
      </>}
      {!failed && allNotebooks.data && mine.length === 0 && !form && <p className="border-t border-set-border py-7 text-set-dim">
        {access.notebooks && access.sources ? 'Keep files, notes and recordings together in a notebook.' : 'No notebooks yet.'}
      </p>}
      {runs > 0 && <p className="mt-5 flex items-center gap-2 text-sm text-set-dim">
        <Telescope size={15} aria-hidden />
        <Link to={'/app/space/' + spaceId + '/research'} className="underline hover:text-set-text">
          {runs} {runs === 1 ? 'notebook' : 'notebooks'} in Deep Research
        </Link>
      </p>}
      {moving && access.notebooks && <WorkspaceDialog title={'Move “' + moving.title + '”'} busy={busy}
        close={() => { setMoving(undefined); setProblem(''); }}>
        <form onSubmit={e => { e.preventDefault(); void move(); }}>
          <label className="text-sm font-medium">Subject
            <select className="set-input mt-1 min-h-11" value={destination} data-initial-focus disabled={busy}
              onChange={e => setDestination(e.target.value)}>{options}</select>
          </label>
          {problem && <p role="alert" className="mt-2 text-sm text-set-err">{problem}</p>}
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" className="set-btn-ghost min-h-11" disabled={busy}
              onClick={() => { setMoving(undefined); setProblem(''); }}>Cancel</button>
            <button type="submit" className="set-btn-primary min-h-11" disabled={busy || destination === (moving.subject_id ?? '')}>
              {busy ? 'Moving…' : 'Move'}
            </button>
          </div>
        </form>
      </WorkspaceDialog>}
    </>
  );
}
