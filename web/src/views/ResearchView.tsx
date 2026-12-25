import { useEffect, useMemo, useState } from 'react';
import { useParams, useNavigate, Link, useSearchParams } from 'react-router-dom';
import { api, ApiError, getToken } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';
import { durationLabel, reportOptions, type ResearchPreferences } from '../lib/reportOptions';
import { useApp } from '../stores/app';
import { isRunNotebook } from '../lib/utils';
import { ResearchEvidence, SaveResearch, sourceUrl, useResearchRun } from '../components/ResearchEvidence';
import {
  BookOpen, FileText, Loader2, Search, Telescope, XCircle, CheckCircle2, AlertTriangle, Sparkles, Package, Link2,
} from 'lucide-react';

/** Deep research (PLAN.md Phase 1): launch CrewAI research runs, watch progress,
 *  open the resulting notebook + cited report. */
const STATUS_STYLE: Record<string, string> = {
  pending: 'text-set-dim', planning: 'text-blue-300', researching: 'text-set-accent',
  synthesizing: 'text-amber-300', synthesized: 'text-amber-300', ingesting: 'text-cyan-300',
  finished: 'text-green-400', error: 'text-red-400', cancelled: 'text-set-dim',
};
const ACTIVE = new Set(['pending', 'planning', 'researching', 'synthesizing', 'synthesized', 'ingesting']);

function ResearchForm({ spaceId, preferences }: { spaceId: string; preferences: ResearchPreferences }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const options = reportOptions(preferences, params);
  const [question, setQuestion] = useState(() => params.get('q') ?? '');
  const [notebookId, setNotebookId] = useState('');
  const [style, setStyle] = useState(options.style);
  const [minutes, setMinutes] = useState(options.minutes);
  const [crawlUrl, setCrawlUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [launchError, setLaunchError] = useState('');
  const [copy, setCopy] = useState<{ url: string; manual: boolean }>();
  const notebooks = useApiResource<{ notebooks: { id: string; title: string; description?: string }[] }>(`/spaces/${spaceId}/notebooks`);
  const { reload } = notebooks;
  const { data } = useApiResource<{ hosts: string[] }>(`/spaces/${spaceId}/research/crawl-hosts`);
  const hosts = data?.hosts ?? [];
  const destinations = (notebooks.data?.notebooks ?? []).filter(n => !isRunNotebook(n));
  const unavailable = !!notebookId && notebookId !== 'new' && !destinations.some(n => n.id === notebookId);
  useEffect(() => {
    window.addEventListener('set:space-meta-changed', reload);
    return () => window.removeEventListener('set:space-meta-changed', reload);
  }, [reload]);
  const size = question.trim().length;
  const valid = size >= 8 && size <= 2000;

  const launch = async () => {
    if (!valid || busy || unavailable) return;
    setLaunchError('');
    setBusy(true);
    try {
      const { run } = await api.post(`/spaces/${spaceId}/research`, {
        question: question.trim(),
        ...(crawlUrl.trim() ? { crawlUrl: crawlUrl.trim() } : {}),
        maxMinutes: minutes, style, saveToNotebook: !!notebookId,
        ...(notebookId && notebookId !== 'new' ? { notebookId } : {}),
      });
      navigate(`/app/space/${spaceId}/research/${run.id}`);
    } catch (error) {
      setLaunchError(error instanceof ApiError && error.status < 500 ? error.message
        : 'Couldn’t confirm the start. Check recent research before trying again.');
    } finally {
      setBusy(false);
    }
  };

  // Setup links carry only the question, style and duration. A notebook choice
  // never travels in the URL. The recipient starts privately by default.
  const url = new URL(window.location.pathname, window.location.origin);
  url.search = new URLSearchParams({ q: question, style, minutes: String(minutes) }).toString();
  const shareLink = async () => {
    try {
      await navigator.clipboard.writeText(url.href);
      setCopy({ url: url.href, manual: false });
    } catch {
      setCopy({ url: url.href, manual: true });
    }
  };

  return <form className="set-card mb-6 p-4" onSubmit={e => { e.preventDefault(); void launch(); }}>
    <fieldset className="min-w-0 space-y-3 text-sm" disabled={busy}>
      <label className="block font-medium">Research question
        <textarea className="set-input mt-1 min-h-20 resize-y font-normal" placeholder="What would you like to find out?"
          value={question} onChange={e => setQuestion(e.target.value)} aria-describedby="question-length" />
      </label>
      <p id="question-length" role="status" className="text-set-dim empty:hidden">
        {size > 0 && size < 8 ? 'Use at least 8 characters.' : size > 2000 ? 'Shorten the question to 2,000 characters.' : ''}
      </p>
      {hosts.length > 0 && <label className="block">Starting page (optional)
        <input className="set-input mt-1" type="url" value={crawlUrl} onChange={e => setCrawlUrl(e.target.value)}
          placeholder={'https://' + hosts[0] + '/'} />
        <span className="mt-1 block text-set-dim [overflow-wrap:anywhere]">Use {hosts.join(', ')}. SET can follow up to four direct links and search other sites.</span>
      </label>}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="min-w-0">Report style
          <select className="set-input mt-1 min-h-11" value={style} onChange={e => setStyle(e.target.value)}>
            {options.styles.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        <label className="min-w-0">Time limit
          <select className="set-input mt-1 min-h-11" value={minutes} onChange={e => setMinutes(Number(e.target.value))}>
            {options.durations.map(value => <option key={value} value={value}>{durationLabel(value)}</option>)}
          </select>
        </label>
      </div>
      <label className="block">Research destination
        <select className="set-input mt-1 min-h-11" value={notebookId}
          onChange={e => setNotebookId(e.target.value)}>
          <option value="">Review privately</option>
          <option value="new">New workspace notebook</option>
          {unavailable && <option value={notebookId} disabled>Notebook unavailable</option>}
          {destinations.map(n => <option key={n.id} value={n.id}>{n.title}</option>)}
        </select>
      </label>
      {unavailable ? <p role="alert">Choose a different destination.</p> :
        notebookId && <p role="status">Workspace members with notebook access can read the report and sources.</p>}
      {notebooks.error && <p role="alert">Couldn’t load notebooks.{' '}
        <button type="button" className="min-h-11 underline" onClick={reload}>Try again</button></p>}
      {launchError && <p role="alert" className="text-set-err">{launchError}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button className="set-btn-primary flex min-h-11 items-center gap-1.5" disabled={!valid || unavailable}>
          {busy ? <Loader2 size={15} aria-hidden className="animate-spin" /> : <Search size={15} aria-hidden />}
          {busy ? 'Starting…' : 'Start research'}
        </button>
        <button type="button" className="set-btn flex min-h-11 items-center gap-1.5" disabled={!valid} aria-describedby={valid ? 'research-link-contents' : undefined} onClick={shareLink}>
          <Link2 size={14} aria-hidden /> Copy setup link
        </button>
      </div>
      {valid && <p id="research-link-contents" className="text-set-dim">The link includes your question, style and time limit.</p>}
      {copy?.url === url.href && (copy.manual ? <label className="block">
        <span role="status">Select and copy the link.</span>
        <input aria-label="Setup link" className="set-input mt-1 min-h-11" readOnly value={copy.url} onFocus={e => e.target.select()} />
      </label> : <p role="status" className="text-set-ok">Setup link copied.</p>)}
    </fieldset>
  </form>;
}

export function ResearchList() {
  const { spaceId } = useParams();
  const space = useApp(s => s.spaces.find(candidate => candidate.id === spaceId));
  const author = space?.role === 'owner' || space?.role === 'editor' || space?.permissions?.includes('research');
  const prefs = useApiResource<{ settings: { research?: ResearchPreferences } }>(author ? `/spaces/${spaceId}/settings` : null);
  const { data, error, reload, loading } = useApiResource<{ runs: {
    id: string; question: string; created_at: string; status: string; source_count: number;
  }[] }>(spaceId ? `/spaces/${spaceId}/research` : null);
  const runs = data?.runs ?? [];
  useEffect(() => {
    if (loading || error) return;
    const timer = setTimeout(reload, 4000);
    return () => clearTimeout(timer);
  }, [loading, error, reload]);

  return (
    <div className="set-view !max-w-[60rem] pb-24">
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <Telescope size={20} className="text-set-accent" aria-hidden />
        <h1 className="set-display text-4xl sm:text-[2.625rem]">Deep research</h1>
        {space?.role === 'owner' && !space.cloud && <Link className="ml-auto inline-flex min-h-11 items-center text-sm text-set-accent underline"
          to={`/app/space/${spaceId}/settings?tab=research`}>Research settings</Link>}
      </div>
      {author && spaceId && (prefs.error ? <p role="alert" className="mb-6 text-sm">
        Couldn’t load report settings. <button className="set-btn min-h-11" onClick={prefs.reload}>Try again</button>
      </p> : prefs.data ? <ResearchForm key={spaceId} spaceId={spaceId} preferences={prefs.data.settings?.research ?? {}} />
        : <p className="mb-6 text-sm" role="status">Loading report settings…</p>)}

      <h2 className="mb-3 text-lg font-semibold">Recent research</h2>
      {error ? <p className="mb-3 text-sm" role="alert">
        {data ? 'Couldn’t refresh research. Showing the last results.' : 'Couldn’t load recent research.'}{' '}
        <button className="set-btn min-h-11" onClick={reload}>Try again</button>
      </p> : !data ? <p role="status" className="text-sm text-set-dim">Loading recent research…</p>
        : !runs.length && <p className="text-sm text-set-dim">{author ? 'No research yet.' : 'No shared research yet.'}</p>}
      <div className="space-y-2">
        {runs.map((r) => (
          <Link
            key={r.id}
            to={`/app/space/${spaceId}/research/${r.id}`}
            className="set-card p-3 flex items-center gap-3 hover:border-set-accent/40 transition-colors"
          >
            {ACTIVE.has(r.status) ? <Loader2 size={16} className="animate-spin text-set-accent shrink-0" /> :
              r.status === 'finished' ? <CheckCircle2 size={16} className="text-green-400 shrink-0" /> :
              r.status === 'error' ? <AlertTriangle size={16} className="text-red-400 shrink-0" /> :
              <XCircle size={16} className="text-set-dim shrink-0" />}
            <span className="flex-1 min-w-0">
              <span className="block text-sm text-set-text truncate">{r.question}</span>
              <span className="block text-[11px] text-set-dim">
                {new Date(r.created_at).toLocaleString()} · {r.source_count ?? 0} {r.source_count === 1 ? 'source' : 'sources'}
              </span>
            </span>
            <span className={`text-[11px] uppercase tracking-wide shrink-0 ${STATUS_STYLE[r.status] ?? ''}`}>{r.status}</span>
          </Link>
        ))}
      </div>
    </div>
  );
}

export function ResearchRun() {
  const { spaceId, runId } = useParams();
  const navigate = useNavigate();
  const {run,setRun,error}=useResearchRun(runId);
  const [working, setWorking] = useState<'flashcards' | 'quiz' | 'simplify' | 'export'>();
  const [reportError, setReportError] = useState('');
  const [changing, setChanging] = useState(false);
  const [actionError, setActionError] = useState('');
  async function changeRun(action: 'resume' | 'cancel') {
    setChanging(true);
    setActionError('');
    try {
      await api.post('/research/' + runId + '/' + action);
      const result = await api.get('/research/' + runId);
      setRun(result.run);
    } catch (error: any) {
      setActionError(error.message || 'Refresh to check the current status before trying again.');
    } finally { setChanging(false); }
  }
  const active = ACTIVE.has(run?.status ?? 'pending');
  const reportAction = async (action: 'flashcards' | 'quiz' | 'simplify' | 'export') => {
    if (working) return;
    setWorking(action);
    setReportError('');
    try {
      if (action === 'export') {
        const deckId = run?.progress?.auto_deck_id;
        if (!deckId) return;
        const res = await fetch(`/api/decks/${deckId}/h5p`, { headers: { authorization: `Bearer ${getToken()}` } });
        if (!res.ok) throw new Error();
        const a = document.createElement('a');
        a.href = URL.createObjectURL(await res.blob());
        a.download = 'set-deck.h5p';
        a.click();
        URL.revokeObjectURL(a.href);
      } else if (action === 'simplify') {
        await api.post(`/research/${runId}/simplify`);
        setRun((await api.get(`/research/${runId}`)).run);
      } else {
        const { deckId, notebookId } = await api.post(`/research/${runId}/deck`, { kind: action });
        navigate(`/app/space/${spaceId}/notebook/${notebookId}/deck/${deckId}`);
      }
    } catch (error) {
      const messages = {
        export: 'Couldn’t download the H5P file. Check your connection and retry.',
        simplify: 'Couldn’t confirm the rewrite. Check the report before trying again.',
        quiz: 'Couldn’t confirm quiz creation. Check the notebook before trying again.',
        flashcards: 'Couldn’t confirm deck creation. Check the notebook before trying again.',
      };
      setReportError(error instanceof ApiError && error.status < 500 ? error.message : messages[action]);
    } finally {
      setWorking(undefined);
    }
  };

  const outline = useMemo(() => (run?.outline ?? []) as any[], [run?.outline]);
  const log = useMemo(() => (run?.log ?? []) as any[], [run?.log]);
  const sources = useMemo(() => (run?.sources ?? []) as any[], [run?.sources]);
  const progress = run?.progress ?? {};

  if (error) return <div role="alert" className="p-8 text-set-dim">{error}</div>;
  if (!run) return <div role="status" className="p-8 text-set-dim">Loading research…</div>;
  if (run.changed) return <div role="alert" className="p-8 text-set-dim">A source changed or was removed. Run the research again before using the report.</div>;

  return (
    <div className="set-view !max-w-[60rem] pb-24">
      <div className="flex items-start gap-3 mb-4">
        <div className="flex-1">
          <h1 className="set-display text-3xl sm:text-4xl break-words">{run.question}</h1>
          <div className="text-xs text-set-dim mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className={STATUS_STYLE[run.status] ?? ''}>● {run.status}</span>
            {progress.pages_budget ? <span>{progress.pages_visited ?? 0}/{progress.pages_budget} pages</span> : null}
            {run.notebook_id && (
              <Link className="underline underline-offset-2 flex items-center gap-1" to={`/app/space/${spaceId}/notebook/${run.notebook_id}`}>
                <BookOpen size={11} /> {run.notebook_title ?? 'notebook'}
              </Link>
            )}
            {run.report_page_id && (
              <Link className="underline underline-offset-2 flex items-center gap-1" to={`/app/space/${spaceId}/page/${run.report_page_id}`}>
                <FileText size={11} /> report
              </Link>
            )}
          </div>
        </div>
        {active && run.canManage && (
          <button
            className="set-btn-ghost text-xs flex items-center gap-1 shrink-0"
            disabled={changing} onClick={() => changeRun('cancel')}
          >
            <XCircle size={13} /> Cancel
          </button>
        )}
      </div>

      {run.status === 'error' && <p className="mb-3 text-sm text-set-err">{run.error}</p>}
      {run.status === 'cancelled' && <p role="status" className="mb-4 text-sm text-set-dim">Cancelled. This run will not publish a report or create a deck.</p>}
      {run.resumable && run.canManage && <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-l-2 border-set-accent pl-3 text-sm">
        <span className="flex-1 min-w-48">Resuming keeps your sources and original limits.</span>
        <button className="set-btn min-h-11" disabled={changing} onClick={() => changeRun('resume')}>Resume research</button>
      </div>}
      {actionError && <p role="alert" className="mb-3 text-sm text-set-err">{actionError}</p>}

      <div className="grid md:grid-cols-2 gap-4">
        {/* outline — min-w-0: long source URLs elsewhere on mobile must not inflate the column */}
        <div className="set-card p-4 min-w-0">
          <h3 className="set-mono set-mono-dim mb-2">Research outline</h3>
          {outline.length === 0 && <p className="text-xs text-set-dim">{active ? 'Planning…' : 'No saved outline.'}</p>}
          <div className="space-y-1.5">
            {outline.map((sq: any) => (
              <div key={sq.id} className="flex items-start gap-2 text-sm min-w-0">
                {sq.status === 'covered'
                  ? <CheckCircle2 size={14} className="text-green-400 mt-0.5 shrink-0" />
                  : <div className="w-3.5 h-3.5 rounded-full border border-set-dim/60 mt-1 shrink-0" />}
                <span className={`min-w-0 ${sq.status === 'covered' ? 'text-set-text' : 'text-set-dim'}`}>{sq.question}</span>
              </div>
            ))}
          </div>
        </div>

        {/* sources */}
        <div className="set-card p-4 min-w-0">
          <h3 className="set-mono set-mono-dim mb-2">Sources ({sources.length})</h3>
          {sources.length === 0 && <p className="text-xs text-set-dim">None yet.</p>}
          <div className="max-h-64 overflow-y-auto space-y-1.5 pr-1">
            {sources.map((s: any) => (
              <a key={s.id} href={sourceUrl(s.uri)} target="_blank" rel="noreferrer"
                 className="block text-xs text-set-dim hover:text-set-text truncate min-w-0"
                 title={s.name}>
                <span className={
                  s.status === 'ready' ? 'text-green-400' : s.status === 'error' ? 'text-red-400' : 'text-amber-300'
                }>● </span>
                S{s.ordinal} · {s.name}
              </a>
            ))}
          </div>
        </div>
      </div>

      {/* timeline */}
      <div className="set-card p-4 mt-4">
        <h3 className="set-mono set-mono-dim mb-2">Activity</h3>
        <div className="space-y-1 max-h-72 overflow-y-auto pr-1">
          {log.length === 0 && <p className="text-xs text-set-dim">{active ? 'Waiting for updates…' : 'No activity recorded.'}</p>}
          {log.map((e: any, i: number) => (
            <div key={i} className="text-xs flex gap-2">
              <span className="text-set-dim/70 shrink-0">{new Date(e.t).toLocaleTimeString()}</span>
              <span className="text-set-dim">{e.message}</span>
            </div>
          ))}
        </div>
      </div>

      {run.status === 'finished' && (
        <div className="set-card p-4 mt-4">
          <div className="flex items-center gap-2.5 mb-3">
            <CheckCircle2 className="text-green-400 shrink-0" size={18} />
            <span className="text-sm text-set-text flex-1">
              {run.audience==='collection' ? 'Saved to a restricted collection.' : 'Research complete.'} {sources.length} {sources.length === 1 ? 'source' : 'sources'}.
            </span>
          </div>
          {/* actions wrap on narrow screens; one primary (read), the rest secondary */}
          <div className="flex flex-wrap gap-2">
            {run.report_md && (
              <Link to={`/app/space/${spaceId}/research/${runId}/paper`} className="set-btn-primary text-xs flex items-center gap-1.5">
                <BookOpen size={13} /> Read as paper
              </Link>
            )}
            {run.notebook_id && (
              <Link to={`/app/space/${spaceId}/notebook/${run.notebook_id}`} className="set-btn text-xs flex items-center gap-1.5">
                <BookOpen size={13} /> Open notebook
              </Link>
            )}
            {run.progress?.auto_deck_id ? (
              <Link to={`/app/space/${spaceId}/notebook/${run.notebook_id}/deck/${run.progress.auto_deck_id}`} className="set-btn text-xs flex items-center gap-1.5">
                <Sparkles size={13} /> Open study deck
              </Link>
            ) : run.canManage && run.notebook_id && (
              <button className="set-btn text-xs flex items-center gap-1.5" disabled={!!working} onClick={() => reportAction('flashcards')}>
                <Sparkles size={13} /> {working === 'flashcards' ? 'Creating deck…' : 'Create study deck'}
              </button>
            )}
            {run.canManage && run.notebook_id && <button className="set-btn text-xs flex items-center gap-1.5" disabled={!!working} onClick={() => reportAction('quiz')}>
              <BookOpen size={13} /> {working === 'quiz' ? 'Creating quiz…' : 'Create quiz'}
            </button>}
            {run.progress?.auto_deck_id && (
              <button className="set-btn text-xs flex items-center gap-1.5" disabled={!!working} onClick={() => reportAction('export')}>
                <Package size={13} /> {working === 'export' ? 'Exporting…' : 'Export H5P'}
              </button>
            )}
            {run.report_page_id && run.canManage && (
              <button className="set-btn-ghost text-xs flex items-center gap-1.5" disabled={!!working} onClick={() => reportAction('simplify')} title="Rewrite the report page in Simplified Technical English">
                {working === 'simplify' ? <Loader2 size={12} className="animate-spin" /> : <FileText size={12} />}
                {working === 'simplify' ? 'Rewriting…' : 'Plain-English rewrite'}
              </button>
            )}
          </div>
          {reportError && <p role="alert" className="mt-3 text-sm text-set-err">{reportError}</p>}
          {run.audience==='private' && run.canManage && run.revision && <SaveResearch key={run.id} space={spaceId!} id={run.id} revision={run.revision} onSave={setRun}/>}
        </div>
      )}
      {run.revision && <ResearchEvidence key={run.revision} id={run.id} revision={run.revision}/>}
      {run.status==='finished' && !run.revision && <p className="mt-3 text-sm text-set-dim">This earlier report has no verified passage history.</p>}
    </div>
  );
}
