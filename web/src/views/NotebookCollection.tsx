import { useEffect, useRef, useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { api } from '../lib/api';
import { useApp } from '../stores/app';
import { isRunNotebook } from '../lib/utils';
import { notebookAccess } from '../lib/notebookAccess';
import { useNotebookCatalog, type NotebookSummary } from '../lib/notebookCatalog';
import { BookOpen, Plus, FolderPlus, Telescope } from 'lucide-react';

export default function NotebookList() {
  const { spaceId } = useParams();
  const space = useApp(s => s.currentSpaceId === spaceId ? s.spaces.find(item => item.id === spaceId) : undefined);
  const access = notebookAccess(space);
  const cloud = !!space?.cloud;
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

  const refresh = () => { allNotebooks.reload(); topics.reload(); };
  const failed = !!(allNotebooks.error || topics.error);

  // deep-research run notebooks live under Deep Research, not here — mixing
  // them in is how the same question used to appear as five near-identical cards
  const runNotebooks = cloud ? [] : notebooks.filter(isRunNotebook);
  const mine = cloud ? notebooks : notebooks.filter((n) => !isRunNotebook(n));

  const newSubject = async () => {
    const t = window.prompt('Subject name (e.g. BIO 201, Thesis, Spanish)');
    if (!t?.trim() || !spaceId) return;
    setProblem('');
    setBusy(true);
    try { await api.post(`/spaces/${spaceId}/subjects`, { title: t.trim() }); }
    catch { setProblem('Couldn’t confirm the new subject. Check the list before trying again.'); }
    finally { setBusy(false); topics.reload(); }
  };

  const bySubject = (sid: string) => mine.filter((n) => n.subject_id === sid);
  const unfiled = mine.filter((n) => !n.subject_id || !subjects.some((s) => s.id === n.subject_id));

  const card = (n: NotebookSummary) => (
    <div key={n.id} className="flex flex-wrap items-center gap-x-6 py-2">
      <button type="button" className="group flex min-h-14 min-w-0 flex-1 basis-64 items-start gap-3 rounded-lg py-3 text-left hover:bg-set-panel2/60 motion-safe:transition-colors sm:px-3"
        onClick={() => navigate(`/app/space/${spaceId}/notebook/${n.id}`)}>
        <BookOpen size={18} aria-hidden className="mt-1 shrink-0 text-set-dim group-hover:text-set-accent" />
        <span className="min-w-0 flex-1 break-words">
          <span className="block font-semibold">{n.title}</span>
          <span className="mt-1 block text-xs tabular-nums text-set-dim">{n.source_count} sources · {n.chunk_count} chunks</span>
          {n.description && <span className="mt-2 block max-w-prose text-sm leading-relaxed text-set-dim">{n.description}</span>}
        </span>
      </button>
      {access.notebooks && subjects.length > 0 && (
        <select
          disabled={busy}
          className="set-input min-h-11 max-w-full max-md:text-base sm:max-w-48"
          aria-label={`Subject for ${n.title}`}
          value={n.subject_id ?? ''}
          onChange={async (e) => {
            const sid = e.target.value || null;
            setProblem('');
            setBusy(true);
            try { await api.patch(`/notebooks/${n.id}`, { subjectId: sid }); }
            catch { setProblem('Couldn’t confirm the change. Check the notebook’s subject and try again.'); }
            finally { setBusy(false); allNotebooks.reload(); }
          }}
        >
          <option value="">No subject</option>
          {subjects.map((s) => (
            <option key={s.id} value={s.id}>{s.title}</option>
          ))}
        </select>
      )}
    </div>
  );

  const subjectSection = (s: any) => {
    const list = bySubject(s.id);
    return (
      <div key={s.id} className="mb-8">
        <div className="mb-3 flex items-center gap-2.5">
          <span className="size-2.5 shrink-0 rounded-full" style={{ background: s.color }} />
          <h2 className="min-w-0 break-words text-lg font-semibold">{s.title}</h2>
          <span className="text-xs text-set-dim">{list.length}</span>
        </div>
        <div className="divide-y divide-set-border border-y border-set-border empty:hidden">{list.map(card)}</div>
      </div>
    );
  };

  return (
    <>
      <h1 className="set-display text-4xl sm:text-[2.625rem]">Notebooks</h1>
      <p className="mb-6 mt-2 max-w-prose text-[0.9375rem] leading-relaxed text-set-dim">
        {access.sources ? 'Collect documents, web pages and recordings by subject.' : 'Open a notebook to read sources and study materials.'}
        {access.chat && ' Ask questions with citations.'}
      </p>
      {failed && <p className="mb-3 text-sm text-set-err" role="alert">
        Couldn’t refresh notebooks and subjects. <button className="set-btn min-h-11" type="button" onClick={refresh}>Retry</button>
      </p>}
      {problem && <p className="mb-3 text-sm text-set-err" role="alert">{problem}</p>}
      {(access.notebooks || access.subjects) && <form
        className="mb-8 flex flex-wrap items-center gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy || !access.notebooks || !title.trim() || !spaceId) return;
          setBusy(true);
          setProblem('');
          try {
            const { notebook } = await api.post(`/spaces/${spaceId}/notebooks`, { title: title.trim(), subjectId: subjectId || undefined });
            allNotebooks.reload();
            if (mounted.current) navigate(`/app/space/${spaceId}/notebook/${notebook.id}`);
          } catch {
            setProblem('Couldn’t confirm notebook creation. Check the list before trying again.');
            allNotebooks.reload();
          } finally { setBusy(false); }
        }}
      >
        {access.notebooks && <>
        <input disabled={busy} className="set-input min-h-11 min-w-0 flex-[1_1_15rem] max-md:text-base" aria-label="New notebook title" placeholder="New notebook title…" value={title} onChange={(e) => setTitle(e.target.value)} />
        {subjects.length > 0 && (
          <select className="set-input min-h-11 max-md:text-base sm:max-w-44" aria-label="New notebook subject" value={subjectId} onChange={(e) => setSubjectId(e.target.value)}>
            <option value="">No subject</option>
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>{s.title}</option>
            ))}
          </select>
        )}
        <button disabled={busy || !title.trim()} className="set-btn-primary flex min-h-11 items-center gap-1.5"><Plus size={14} /> Create</button>
        </>}
        {access.subjects && <button type="button" disabled={busy} className="set-btn flex min-h-11 items-center gap-1.5" onClick={newSubject}>
          <FolderPlus size={14} /> New subject
        </button>}
      </form>}
      {subjects.map(subjectSection)}
      {(subjects.length > 0 && unfiled.length > 0) && (
        <div className="mb-8">
          <h2 className="set-kicker mb-3">UNFILED</h2>
          <div className="divide-y divide-set-border border-y border-set-border empty:hidden">{unfiled.map(card)}</div>
        </div>
      )}
      {subjects.length === 0 && <div className="divide-y divide-set-border border-y border-set-border empty:hidden">{unfiled.map(card)}</div>}
      {allNotebooks.loading && !allNotebooks.data && <p role="status">Loading notebooks…</p>}
      {!failed && allNotebooks.data && mine.length === 0 && <p className="border-y border-set-border py-7 text-set-dim">
        No notebooks yet.{access.notebooks && ' Enter a title above to create your first notebook.'}
      </p>}
      {runNotebooks.length > 0 && (
        <p className="text-xs text-set-dim mt-5 flex items-center gap-1.5">
          <Telescope size={13} className="shrink-0" />
          <span>
            {runNotebooks.length} deep-research notebook{runNotebooks.length > 1 ? 's' : ''} live under{' '}
            <Link to={`/app/space/${spaceId}/research`} className="underline hover:text-set-text">Deep Research</Link>.
          </span>
        </p>
      )}
    </>
  );
}
