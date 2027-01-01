import H5PCollection from '../components/h5p/H5PCollection';
import { LinkedNotes } from '../notes/LinkedNotes';
import KnowledgeTags from '../components/KnowledgeTags';
import PathLessonBar, { readLessonLink } from '../components/PathLessonBar';
import PageFind from '../components/PageFind';
import PageLinks, { approvedLink } from '../components/PageLinks';
import LearningMilestone from '../components/LearningMilestone';
import { useRememberVisit } from '../lib/useRecentWork';
import AskAgent from '../components/AskAgent';
import { PageStepsButton } from '../components/PageChecklist';
import { useEffect, useRef, useState } from 'react';
import { confirmDialog } from '../components/Confirm';
import { Link, useLocation, useNavigate, useNavigationType, useParams } from 'react-router-dom';
import { taskFragment } from '../lib/pageTask';
import { ArrowLeft, BookMarked, Columns3, Link2, MoreHorizontal, PanelRight, ArrowUpRight, MailQuestion, History, RotateCcw, Rocket, GraduationCap, Flag, Play, Waypoints } from 'lucide-react';
import type { Editor as TiptapEditor } from '@tiptap/react';
import { RelatedItems, SourceTrail, type Connections, type Trail } from '../components/Connections';
import { useApiResource } from '../lib/useApiResource';
import { focusReaderTarget } from '../lib/sourceReturn';
import WorkspaceDialog from '../components/WorkspaceDialog';
import DocumentTitle from '../components/DocumentTitle';
import Editor from '../components/Editor';
import { lessonBody } from '../components/TrainingPreview';
import { uuid } from '../lib/utils';
import type { TNode } from '../lib/markdown';
import LocalGraph from '../components/LocalGraph';
import { useAgentContext } from '@copilotkit/react-core/v2';
import { registerEditor } from '../lib/editorBridge';
import { MessageSquare, Send } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { usePageDraft } from '../lib/usePageDraft';
import { ComparePage } from '../components/ComparePage';
import { useApp } from '../stores/app';
import RevisionComparison from '../components/RevisionComparison';
import { toast } from '../components/Toast';
import PageActionMenu from '../components/PageActionMenu';
import ShareMenu, { DownloadPage } from '../components/ShareMenu';
import PageDraftReview from '../components/PageDraftReview';
import ReadingPreferences from '../components/ReadingPreferences';
import { PageSkeleton } from '../components/Skeleton';
import { haptic } from '../lib/haptic';

/** highlight @mentions inside comment bodies */
function renderBody(body: string) {
  const parts = body.split(/(@\[[^\]]+\]|@[A-Za-z][A-Za-z0-9_-]*)/g);
  return parts.map((part, i) =>
    part.startsWith('@') ? (
      <span key={i} className="text-blue-300 bg-set-accent/15 rounded px-1">{part}</span>
    ) : (
      <span key={i}>{part}</span>
    )
  );
}

function Comments({ pageId, canEdit, moderate }: { pageId: string; canEdit: boolean; moderate: boolean }) {
  const [body, setBody] = useState('');
  const [open, setOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const user = useApp(s => s.user);
  const url = '/pages/' + pageId + '/comments';
  const thread = useApiResource<{ comments: {
    id: string; author_name: string; author_id: string; created_at: string; body: string;
  }[] }>(url);
  const comments = thread.data?.comments ?? [];

  async function submit() {
    if (sending || !canEdit || !body.trim()) return;
    setSending(true);
    setError('');
    try {
      await api.post(url, { body });
      setBody('');
    } catch {
      setError('Couldn’t confirm the comment. Check the discussion before posting again.');
    } finally {
      setSending(false);
      thread.reload();
    }
  }

  async function remove(id: string) {
    if (sending || !await confirmDialog({ title: 'Delete this comment?', danger: true, confirmLabel: 'Delete' })) return;
    setSending(true);
    setError('');
    try { await api.del('/comments/' + id); }
    catch { setError('Couldn’t confirm deletion. Check the discussion before trying again.'); }
    finally { setSending(false); thread.reload(); }
  }
  return (
    <div className="mt-8 border-t border-set-border pt-4">
      <button className="mb-3 flex min-h-11 items-center gap-2 text-sm font-medium text-set-dim hover:text-set-text" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <MessageSquare size={14} /> Comments {comments.length > 0 && <span className="text-xs">({comments.length})</span>}
      </button>
      {open && (
        <>
          {thread.loading && !thread.data && <p role="status" className="text-sm text-set-dim">Loading comments…</p>}
          {thread.error && <p role="alert" className="text-sm text-set-err">Couldn’t load comments.{' '}
            <button type="button" className="min-h-11 underline" onClick={thread.reload}>Retry</button>
          </p>}
          {error && <p role="alert" className="mb-3 text-sm text-set-err">{error}</p>}
          <div className="space-y-3 mb-3">
            {comments.map((c) => (
              <div key={c.id} className="flex gap-2.5">
                <div className="flex size-7 shrink-0 items-center justify-center rounded-full bg-set-panel2 text-xs font-semibold text-set-text">
                  {c.author_name?.[0]?.toUpperCase()}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-xs text-set-dim">
                    {c.author_name} · {new Date(c.created_at).toLocaleString()}
                    {(c.author_id === user?.id || moderate) && (
                      <button
                        className="ml-2 min-h-10 hover:text-set-err" disabled={sending}
                        onClick={() => remove(c.id)}
                      >
                        Delete
                      </button>
                    )}
                  </div>
                  <div className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-set-text">{renderBody(c.body)}</div>
                </div>
              </div>
            ))}
            {thread.data && !thread.error && comments.length === 0 && <p className="text-xs text-set-dim">No comments yet.</p>}
          </div>
          {canEdit && <div className="flex gap-2">
            <textarea
              className="set-input min-w-0 resize-none max-md:text-base"
              aria-label="Add a comment"
              rows={2}
              placeholder="Add a comment…"
              value={body} readOnly={sending}
              onChange={(e) => setBody(e.target.value)}
              onKeyDown={(e) => {
                if (!e.nativeEvent.isComposing && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void submit(); }
              }}
            />
            <button aria-label="Post comment" className="set-btn-primary size-11 flex items-center justify-center shrink-0 self-end" onClick={submit} disabled={sending || !body.trim()} aria-busy={sending}>
              <Send size={14} />
            </button>
          </div>}
        </>
      )}
    </div>
  );
}

type PageSnapshot = { title?: string; icon?: string; markdown?: string; content?: TNode; parent_id?: string; sort_order?: number };
function VersionHistory({ pageId, currentMarkdown, baseId, onRestored }: { pageId: string; currentMarkdown: string; baseId?: string; onRestored?: () => void }) {
  const [versions, setVersions] = useState<any[]>([]);
  const [selected, setSelected] = useState<any>(null);
  const [preview, setPreview] = useState<{ title: string; markdown: string; result_markdown?: string | null;
    base_snapshot?: PageSnapshot; result_snapshot?: PageSnapshot } | null>(null);
  const [restoring, setRestoring] = useState(false);

  const [more, setMore] = useState(false);
  const [pending, setPending] = useState(true);
  const [failed, setFailed] = useState<number>();
  const [previewFailed, setPreviewFailed] = useState(false);
  const request = useRef<AbortController>();
  async function load(offset = 0) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setFailed(undefined);
    try {
      const { versions } = await api.get(`/pages/${pageId}/versions?offset=${offset}`, controller.signal);
      if (controller.signal.aborted) return;
      setMore(versions.length === 100);
      setVersions(previous => offset ? [...previous, ...versions] : versions);
    } catch {
      if (!controller.signal.aborted) setFailed(offset);
    } finally {
      if (!controller.signal.aborted) setPending(false);
    }
  }
  useEffect(() => {
    load();
    return () => request.current?.abort();
  }, [pageId, baseId]);

  const selection = useRef('');
  const [compareNow, setCompareNow] = useState(false);
  const open = (v: any) => {
    selection.current = v.id;
    setCompareNow(false);
    setSelected({ ...v, baseId, requestId: uuid() });
    setPreview(null);
    setPreviewFailed(false);
    api.get(`/pages/${pageId}/versions/${v.id}`).then((r) => {
      if (selection.current === v.id) setPreview(r.version);
    }).catch(() => { if (selection.current === v.id) setPreviewFailed(true); });
  };

  const restore = async () => {
    if (!onRestored || !selected || restoring || !selected.baseId) return;
    if (!(await confirmDialog({ title: 'Restore this version?', body: 'The current content is saved to history first, so this is undoable.', confirmLabel: 'Restore' }))) return;
    setRestoring(true);
    try {
      await api.post(`/pages/${pageId}/versions/${selected.id}/restore`, { baseId: selected.baseId, requestId: selected.requestId });
      onRestored();
      setSelected(null);
      setPreview(null);
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not restore this revision.', 'error');
    } finally {
      setRestoring(false);
    }
  };

  if (versions.length === 0 && failed === undefined && !pending) {
    return <p className="p-2 text-sm leading-relaxed text-set-dim">No earlier versions.</p>;
  }
  return (
    <div className="p-2 space-y-1">
      {versions.map((v) => (
        <button
          key={v.id}
          aria-pressed={selected?.id === v.id}
          onClick={() => open(v)}
          className={`w-full text-left px-2 py-1.5 rounded text-sm ${selected?.id === v.id ? 'bg-set-accent/20' : 'hover:bg-set-panel2'}`}
        >
          <div className="text-set-text truncate">{new Date(v.created_at).toLocaleString()}</div>
          <div className="text-[10px] text-set-dim">
            {v.agent_name ? <><strong className="text-set-text">{v.agent_name}</strong> via {v.edited_by_name || 'unknown sponsor'} · {v.agent_tool}</> : v.edited_by_name || 'Unknown author'} · {v.source || 'unknown source'}
          </div>
          <div className="truncate text-xs text-set-dim">{v.operation === 'restore' ? 'Restored' : v.operation === 'legacy'
            ? 'Earlier Markdown' : v.title !== v.result_title ? 'Renamed · ' + v.result_title
              : v.rich_changed ? 'Document edited' : 'Page details changed'}</div>
        </button>
      ))}
      {pending && <p role="status" className="text-sm text-set-dim">Loading versions…</p>}
      {failed !== undefined && <p role="alert" className="text-sm">Couldn’t load versions.{' '}
        <button className="min-h-11 underline" onClick={() => load(failed)}>Retry</button></p>}
      {more && !pending && failed === undefined && <button className="set-btn w-full" onClick={() => load(versions.length)}>Load older revisions</button>}
      {selected && !preview && (previewFailed ? <p role="alert" className="text-sm">Couldn’t load this version.{' '}
        <button className="min-h-11 underline" onClick={() => open(selected)}>Retry</button></p>
        : <p role="status" className="text-sm text-set-dim">Loading version…</p>)}
      {selected && preview && onRestored && (
        <div className="pt-2 mt-2 border-t border-set-border">
          {selected.baseId !== baseId && <p role="alert" className="p-1 text-sm">The page changed. Reopen the edit to compare.</p>}
          <button className="set-btn-primary w-full text-xs flex items-center justify-center gap-1.5" onClick={restore} disabled={restoring || !baseId || selected.baseId !== baseId}>
            <RotateCcw size={12} /> {restoring ? 'Restoring…' : 'Restore before this edit'}
          </button>
        </div>
      )}
      {preview && (
        <div className="mt-2 border border-set-border rounded-lg overflow-hidden">
          <div className="space-y-1 bg-set-panel2 p-2 text-xs">
            {preview.result_markdown != null ? <select aria-label="Compare version" className="set-input w-full"
              value={compareNow ? 'now' : 'edit'} onChange={e => setCompareNow(e.target.value === 'now')}>
              <option value="edit">This edit</option><option value="now">Compare with current page</option>
            </select> : <div>Compare with current page</div>}
          </div>
          {!compareNow && preview.base_snapshot && preview.result_snapshot && (
            <div className="divide-y divide-set-border text-sm">
              {(['base_snapshot', 'result_snapshot'] as const).map(side => {
                const value = preview[side]!;
                return <section key={side} className="space-y-1 overflow-x-auto p-2">
                  <h4 className="text-xs font-medium text-set-dim">{side === 'base_snapshot' ? 'Before' : 'After'}</h4>
                  {value.title !== undefined && <p className="font-semibold">{value.icon} {value.title}</p>}
                  {preview.base_snapshot?.parent_id !== preview.result_snapshot?.parent_id && <p>Parent · {value.parent_id || 'Top level'}</p>}
                  {preview.base_snapshot?.sort_order !== preview.result_snapshot?.sort_order && <p>Position · {value.sort_order}</p>}
                  {selected?.rich_changed && <div className="prose-set">{lessonBody(value.markdown ?? '', value.content)}</div>}
                </section>;
              })}
            </div>
          )}
          {(compareNow || preview.markdown !== preview.result_markdown) && <RevisionComparison before={preview.markdown} after={compareNow ? currentMarkdown : preview.result_markdown ?? currentMarkdown} />}
        </div>
      )}
    </div>
  );
}

/** Kick off a WandGx build tracked in this page's Build log (wandgx surface). */
function BuildMenu({ spaceId, pageId, pageTitle, onStarted }: { spaceId: string; pageId: string; pageTitle: string; onStarted: () => void }) {
  const [open, setOpen] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [customLang, setCustomLang] = useState('');

  // Cmd/Ctrl+B on the page opens this sheet (PageView dispatches)
  useEffect(() => {
    const open = () => setOpen(true);
    window.addEventListener('set:open-build', open);
    return () => window.removeEventListener('set:open-build', open);
  }, []);

  const start = async () => {
    if (!prompt.trim() || busy) return;
    setBusy(true);
    setErr(null);
    try {
      await api.post(`/spaces/${spaceId}/wandgx/builds`, { prompt: prompt.trim(), title: `${pageTitle} — build`, pageId });
      setPrompt('');
      setOpen(false);
      toast('Build started — results will land in the Build log', 'ok');
      onStarted();
    } catch (e: any) {
      setErr(e.message);
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const variant = async (language: string) => {
    const lang = language.trim();
    if (!lang || busy) return;
    setBusy(true);
    setErr(null);
    try {
      await api.post(`/spaces/${spaceId}/wandgx/variants`, { pageRef: pageId, language: lang });
      setCustomLang('');
      setOpen(false);
      toast(`${lang} variant started`, 'ok');
      onStarted();
    } catch (e: any) {
      setErr(e.message);
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <PageActionMenu title="Build an app" width="w-80" open={open} setOpen={setOpen}
      trigger={<><Rocket size={15} aria-hidden /> Build</>}>
      <div className="text-xs text-set-dim mb-2">
        WandGx sends the app and repository links to this page’s Build log.
      </div>
      <textarea
        aria-label="Build description"
        className="set-input resize-none text-sm"
        rows={3}
        placeholder={`e.g. a starter for “${pageTitle}” with tests and a README`}
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) start();
        }}
      />
      {err && <div role="alert" className="text-xs text-set-err mt-1">{err}</div>}
      <button className="set-btn-primary text-xs w-full mt-2 inline-flex items-center justify-center gap-1 max-md:min-h-11" onClick={start} disabled={busy || !prompt.trim()}>
        <Rocket size={12} /> {busy ? 'Starting…' : 'Start WandGx build'}
      </button>
      <div className="border-t border-set-border mt-2.5 pt-2.5">
        <div className="text-xs text-set-dim mb-1.5">Or rebuild this page's spec in another language:</div>
        <div className="flex flex-wrap gap-1">
          {['Rust', 'Go', 'Python', 'TypeScript'].map((lang) => (
            <button key={lang} className="rounded-full bg-set-panel2 px-2.5 py-1 text-[11px] text-set-text motion-safe:active:scale-95 motion-safe:transition-transform hover:bg-set-accent/25 disabled:opacity-50 max-md:min-h-11 max-md:min-w-11" onClick={() => variant(lang)} disabled={busy}>
              {lang}
            </button>
          ))}
        </div>
        <div className="flex gap-1 mt-1.5">
          <input
            aria-label="Variant language"
            className="set-input min-w-0 flex-1 text-[11px] py-1"
            placeholder="any language — e.g. Elixir"
            value={customLang}
            onChange={(e) => setCustomLang(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && variant(customLang)}
          />
          <button className="set-btn text-[11px] px-2 max-md:min-h-11" onClick={() => variant(customLang)} disabled={busy || !customLang.trim()}>
            variant
          </button>
        </div>
      </div>
    </PageActionMenu>
  );
}

/** Generate a page-scoped quiz (feeds the mastery map) and jump straight into it. */
function QuizButton({ pageId, disabled, onDeck }: { pageId: string; disabled: boolean; onDeck: (deckId: string) => void }) {
  const [busy, setBusy] = useState(false);

  const generate = async () => {
    if (busy || disabled || !(await confirmDialog({
      title: 'Generate an AI quiz?',
      body: 'SET sends the saved page text to your workspace AI provider. Charges may apply. Quiz results update your mastery map.',
      confirmLabel: 'Generate quiz',
    }))) return;
    setBusy(true);
    try {
      const r = await api.post(`/pages/${pageId}/generate`, { kind: 'quiz' });
      if (r?.deck?.id) onDeck(r.deck.id);
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <button type="button" className="set-btn-ghost inline-flex items-center gap-1.5" onClick={generate}
      disabled={busy || disabled} title={disabled ? 'Save your edits first.' : 'Generate AI quiz'}>
      <GraduationCap size={15} aria-hidden/>
      {busy ? 'Generating quiz…' : <span><span className="max-sm:sr-only">Generate </span>AI quiz</span>}
    </button>
  );
}

/** Runnable milestones (```js "// checkpoint:" blocks) — run, grade, track. */
function CheckpointsPanel({ pageId, onPassed }: { pageId: string; onPassed: () => void }) {
  const { spaceId } = useParams();
  const [finished, setFinished] = useState(false);
  const [checkpoints, setCheckpoints] = useState<any[]>([]);
  const [running, setRunning] = useState<number | null>(null);
  const [lastRun, setLastRun] = useState<Record<number, any>>({});

  const load = () => api.get(`/pages/${pageId}/checkpoints`).then((r) => setCheckpoints(r.checkpoints ?? [])).catch(() => {});
  useEffect(() => {
    load();
  }, [pageId]);

  const run = async (index: number) => {
    if (running !== null) return;
    setFinished(false);
    setRunning(index);
    try {
      const r = await api.post(`/pages/${pageId}/checkpoints/${index}/run`);
      haptic(r?.run?.passed ? [15, 40, 15] : 30);
      setLastRun((prev) => ({ ...prev, [index]: r }));
      load();
      if (r?.run?.passed && r?.allPassed) {
        setFinished(checkpoints.some(c => c.index === index && !c.passed));
        onPassed();
      }
    } catch (e: any) {
      setLastRun((prev) => ({ ...prev, [index]: { run: { passed: false, actual: e.message, logs: [] } } }));
    } finally {
      setRunning(null);
    }
  };

  if (checkpoints.length === 0) {
    return (
      <p className="text-xs text-set-dim p-2 leading-relaxed">
        No checkpoints yet. Add a js code block starting with{' '}
        <code className="rounded bg-set-panel2 px-1">{'// checkpoint: Title | expect: "result"'}</code>{' '}
        and it becomes a runnable, graded milestone.
      </p>
    );
  }

  return (
    <div className="space-y-2">
      {checkpoints.map((c) => {
        const result = lastRun[c.index];
        return (
          <div key={c.index} className="rounded-lg border border-set-border p-2">
            <div className="flex items-center gap-1.5">
              <span className={`w-4 h-4 rounded-full shrink-0 flex items-center justify-center text-[10px] ${c.passed ? 'bg-green-500/20 text-green-300' : c.attempts > 0 ? 'bg-red-500/20 text-red-300' : 'bg-set-panel2 text-set-dim'}`}>
                {c.passed ? '✓' : c.attempts > 0 ? '✗' : c.index + 1}
              </span>
              <span className="text-xs text-set-text truncate flex-1" title={c.title}>{c.title}</span>
              <button
                className="set-btn text-[10px] px-1.5 py-0.5 flex items-center gap-0.5"
                onClick={() => run(c.index)}
                disabled={running !== null}
              >
                <Play size={9} /> {running === c.index ? '…' : 'run'}
              </button>
            </div>
            <div className="text-[10px] text-set-dim mt-1 font-mono truncate">
              {c.expect !== null ? `expect: ${c.expect}` : 'runs without error'}
              {c.attempts > 0 && ` · ${c.attempts} attempt${c.attempts > 1 ? 's' : ''}`}
            </div>
            {result && (
              <div className="mt-1.5 text-[10px] leading-relaxed">
                {result.run?.passed ? (
                  <span className="text-green-300">✓ passed{result.allPassed ? ' — all checkpoints done' : ''}{result.pathsTicked?.length ? ' · path item ticked' : ''}</span>
                ) : (
                  <div>
                    <span className="text-red-300">✗ {result.run?.actual?.slice(0, 140) || 'failed'}</span>
                    {result.run?.expected != null && <div className="text-set-dim">expected: {String(result.run.expected).slice(0, 140)}</div>}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
      {finished && spaceId && <LearningMilestone kind="quiz" spaceId={spaceId} message="You passed every checkpoint on this page!"/>}
    </div>
  );
}

export default function PageView() {
  const { pageId, spaceId } = useParams();
  const userId = useApp(s => s.user?.id);
  const writable = useApp(s => s.spaces.some(space => space.id === spaceId &&
    (space.role === 'owner' || space.role === 'editor' || space.permissions?.includes('pages'))));
  const active = useApp(s => s.currentSpaceId === spaceId && s.pageListError !== 'access');
  if (!userId || !active || !pageId || !spaceId) return null;
  return <PageContent key={`${userId}:${spaceId}:${pageId}:${writable}`} userId={userId} spaceId={spaceId} pageId={pageId} />;
}

function PageContent({ userId, spaceId, pageId }: { userId: string; spaceId: string; pageId: string }) {
  const location = useLocation();
  const task = taskFragment(location.hash);
  const body = useRef<HTMLDivElement>(null);
  const lesson = readLessonLink(location.search);
  const creating = useNavigationType() === 'PUSH' && location.state?.newPage === true;
  const writer = useRef<TiptapEditor | null>(null);
  const [tools, setTools] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const navigate = useNavigate();
  const { pages, createPage, surfaces, spaces } = useApp();
  const space = spaces.find(s => s.id === spaceId);
  const editor = space?.role === 'owner' || space?.role === 'editor';
  const builds = editor || !!space?.permissions?.includes('builds');
  const canEdit = editor || !!space?.permissions?.includes('pages');
  const [progressRevision, setProgressRevision] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const [editingText, setEditingText] = useState(false);
  const { page, title, load, loadProblem, revoke, changeTitle, saveTitle, onTyping, saveMarkdown,
    status, retry, loadLatest, downloadDraft, updateLesson, updateTags, noteGuard, cardWarning, comparison,
    review, resolve, closeComparison, localError } = usePageDraft(pageId, spaceId, canEdit);
  const [tab, setTab] = useState<'backlinks' | 'mentions' | 'history' | 'checkpoints' | 'map'>('backlinks');
  type Related = { id: string; icon?: string; title: string };
  const links = useApiResource<{ backlinks: Related[]; outgoing: Related[]; connections?: Connections; trail?: Trail }>(page ? '/pages/' + page.id + '/backlinks?references=1' : null);
  const failure = links.error instanceof ApiError ? links.error.status : undefined;
  const denied = failure === 401 || failure === 402 || failure === 403 || failure === 404;
  useEffect(() => {
    if (denied) revoke(failure === 404);
  }, [denied, failure, revoke]);
  const trail = !links.error && !links.loading ? links.data?.trail : undefined;
  // A failed link refresh must not lift an earlier warning.
  const superseded = page?.superseded || links.data?.trail?.superseded;
  const workingCopy = page?.workingCopy || links.data?.trail?.workingCopy;
  const currentPage = page && !loadProblem && !denied && !superseded && !workingCopy ? page : undefined;
  useRememberVisit(spaceId, 'page', currentPage?.id);
  const references = useApiResource<{ mentions: Related[] }>(page ? '/pages/' + page.id + '/mentions' : null);
  const checks = useApiResource<{ checkpoints: { passed: boolean }[] }>(page ? '/pages/' + page.id + '/checkpoints' : null);
  const backlinks = links.data?.backlinks ?? [];
  const outgoing = links.data?.outgoing ?? [];
  const mentions = references.data?.mentions ?? [];
  const checkpoints = checks.data?.checkpoints ?? [];
  const saved = status === 'idle' || status === 'saved';
  const lastText = useRef<string>();
  useEffect(() => {
    if (!saved) return;
    if (page && lastText.current !== undefined && page.markdown !== lastText.current) {
      links.reload();
      references.reload();
      checks.reload();
    }
    lastText.current = page?.markdown;
  }, [saved, page?.markdown, links.reload, references.reload, checks.reload]);

  const notice = superseded && links.data?.trail?.research?.changed
    ? 'This page is superseded. Do not follow these instructions. A research source changed or was removed.'
    : superseded ? 'This page is superseded. Do not follow these instructions.'
    : workingCopy ? 'This working copy differs from the approved procedure.' : null;
  // Never supply a local draft or superseded page as current Copilot context.
  useAgentContext({
    description: 'The note currently open in the editor',
    value: notice ?? (currentPage && saved ? JSON.stringify({ title: currentPage.title, markdown: currentPage.markdown.slice(0, 3000) }) : '(no note open)'),
  });

  const onPassed = () => {
    checks.reload();
    setProgressRevision(value => value + 1);
    void load();
  };

  useEffect(() => {
    load();
  }, [load]);

  // page shortcuts: Cmd/Ctrl+B start a build (when the surface is on),
  // Cmd/Ctrl+J jump to checkpoints — desktop's native-feel equivalent of the
  // mobile action row
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey ||
          (e.target instanceof HTMLElement && e.target.closest('input, textarea, select, [contenteditable=true], dialog'))) return;
      const key = e.key.toLowerCase();
      if (key === 'b' && builds && surfaces.wandgx) {
        e.preventDefault();
        setTools(true);
        window.dispatchEvent(new CustomEvent('set:open-build'));
      } else if (key === 'j') {
        e.preventDefault();
        setTab('checkpoints');
        const details = document.getElementById('page-checkpoints');
        if (details) {
          (details as HTMLDetailsElement).open = true;
          details.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [builds, surfaces.wandgx]);

  // live collab refresh
  useEffect(() => {
    const refresh = () => {
      void load();
      links.reload();
      // Remounting progress also closes its study note editor.
      if (!noteGuard.current) setProgressRevision(value => value + 1);
    };
    const handler = (e: Event) => {
      const d = (e as CustomEvent).detail;
      if (d?.pageId === pageId || (Array.isArray(d?.pageIds) && d.pageIds.includes(pageId))) refresh();
    };
    window.addEventListener('set:remote-page-update', handler);
    window.addEventListener('set:space-meta-changed', refresh);
    window.addEventListener('set:training-changed', refresh);
    window.addEventListener('set:issue-updated', links.reload);
    window.addEventListener('set:memory-updated', links.reload);
    return () => {
      window.removeEventListener('set:remote-page-update', handler);
      window.removeEventListener('set:space-meta-changed', refresh);
      window.removeEventListener('set:training-changed', refresh);
      window.removeEventListener('set:issue-updated', links.reload);
      window.removeEventListener('set:memory-updated', links.reload);
    };
  }, [pageId, load, links.reload, noteGuard]);

  const back = <Link className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium hover:underline"
    to={'/app/space/' + spaceId + '/pages'}><ArrowLeft size={16} aria-hidden />Back to Pages</Link>;
  if (loadProblem || denied) return <div className="set-view">
    {back}
    <p role="alert" className="mt-2">
      {loadProblem === 'access' || denied ? 'This account can’t access the page.'
        : loadProblem === 'network' && !navigator.onLine ? 'You’re offline. Reconnect to check this page.'
        : loadProblem === 'network' ? 'Can’t reach SET. Check your connection to the workspace.'
        : 'Could not open this page in this workspace.'}
      <button className="set-btn-ghost ml-2 min-h-11 underline" disabled={retrying} onClick={async () => {
        setRetrying(true);
        await load();
        if (page) links.reload();
        setRetrying(false);
      }}>{retrying ? 'Checking page…' : 'Retry'}</button>
    </p>
  </div>;
  if (!page) return <PageSkeleton />;

  const from = { space: spaceId, user: userId, pageId,
    lesson: surfaces.paths && currentPage?.lessons?.some(l => l.pathId === lesson?.pathId && l.index === lesson.index) ? lesson : null };
  const connections = !links.error && !links.loading ? links.data?.connections : undefined;
  const edition = surfaces.paths ? approvedLink(from, trail?.editionUrl ?? page.editionUrl,
    superseded ? undefined : page.activeReleaseId, connections) : undefined;
  const otherLinks = connections && { ...connections, references: connections.references.filter(ref => ref.kind !== 'issue') };
  const taskMoved = task && (!currentPage || page.revision !== task.revision || !!page.richLesson);

  // word count + reading time — prose words (code blocks collapse to one word each)
  const prose = page.markdown.replace(/```[\s\S]*?```/g, ' code ').replace(/[#>*_\-\[\]()`|]/g, ' ');
  const wordCount = prose.trim().split(/\s+/).filter(Boolean).length;
  const readMinutes = Math.max(1, Math.round(wordCount / 220));

  const openWikiLink = async (target: string) => {
    if (!spaceId || !target) return;
    const existing = pages.find((p) => p.title.toLowerCase() === target.trim().toLowerCase());
    if (existing) return navigate(`/app/space/${spaceId}/page/${existing.id}`);
    if (!canEdit) return toast('That page is unavailable in this workspace.', 'info');
    const created = await createPage({ spaceId, title: target.trim() });
    navigate(`/app/space/${spaceId}/page/${created.id}`);
  };

  const linkify = (pageId: string) => () => navigate(`/app/space/${spaceId}/page/${pageId}`);

  const related = tab === 'backlinks' ? links : tab === 'mentions' ? references : undefined;
  const labels = { backlinks: 'Backlinks', mentions: 'Unlinked mentions', history: 'Version history', checkpoints: 'Checkpoints', map: 'Local graph' };
  const details = <>
      <div role="group" aria-label="Page details" className="grid grid-cols-5 border-b border-set-border px-2 pt-2 text-sm">
        {(['backlinks', 'mentions', 'map', 'history', 'checkpoints'] as const).map((t) => (
          <button
            key={t}
            aria-pressed={tab === t}
            aria-label={labels[t]}
            className="group relative min-h-11 rounded-t-md text-set-dim hover:bg-set-panel2 hover:text-set-text aria-pressed:text-set-text"
            onClick={() => setTab(t)}
            title={labels[t]}
          >
            <span aria-hidden className="absolute inset-x-0 -bottom-px h-0.5 bg-set-accent [clip-path:inset(0_100%_0_0)] group-aria-pressed:[clip-path:inset(0)] motion-safe:group-hover:transition-[clip-path] ease-out" />
            {t === 'backlinks' ? <span className="flex items-center justify-center gap-1"><Link2 size={15} /> {backlinks.length}</span> : t === 'mentions' ? <span className="flex items-center justify-center gap-1"><MailQuestion size={15} /> {mentions.length}</span> : t === 'map' ? <span className="flex items-center justify-center"><Waypoints size={15} /></span> : t === 'history' ? <span className="flex items-center justify-center gap-1"><History size={15} /></span> : <span className="flex items-center justify-center gap-1"><Flag size={15} /> {checkpoints.length}</span>}
          </button>
        ))}
      </div>
      <div className="space-y-1 p-3">
        <h2 className="px-2 pb-1 pt-2 text-sm font-semibold">{labels[tab]}</h2>
        {related?.loading && !related.data && <p role="status" className="p-2 text-sm text-set-dim">Loading…</p>}
        {related?.error && <p role="alert" className="p-2 text-sm">Couldn’t load {labels[tab].toLowerCase()}.{' '}
          <button type="button" className="min-h-11 underline" onClick={related.reload}>Retry</button>
        </p>}
        {tab === 'backlinks' && links.data && !links.error && (
          <>
            {!superseded && <LinkedNotes space={spaceId} kind="page" id={page.id} title={page.title}/>}
            {trail?.research && <div className="px-2">
              <SourceTrail space={spaceId} page={page.id} trail={{ ...trail, uses: undefined }}/>
            </div>}
            {otherLinks && <div className="px-2">
              <RelatedItems space={spaceId} data={otherLinks}/>
            </div>}
            {backlinks.map((b) => (
              <button key={b.id} onClick={linkify(b.id)} className="flex min-h-10 w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-sm hover:bg-set-panel2">
                <span>{b.icon ?? ''}</span>
                <span className="min-w-0 flex-1 break-words">{b.title}</span>
                <ArrowUpRight size={12} className="text-set-dim" />
              </button>
            ))}
            {backlinks.length === 0 && <p className="p-2 text-sm leading-relaxed text-set-dim">No other pages link here yet.</p>}
            {outgoing.length > 0 && (
              <>
                <div className="set-kicker px-2 pb-1 pt-3">Outgoing</div>
                {outgoing.map((b) => (
                  <button key={b.id} onClick={linkify(b.id)} className="flex min-h-10 w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-sm hover:bg-set-panel2 opacity-70">
                    <span>{b.icon ?? ''}</span>
                    <span className="min-w-0 flex-1 break-words">{b.title}</span>
                  </button>
                ))}
              </>
            )}
          </>
        )}
        {tab === 'mentions' && references.data && !references.error && (
          <>
            {mentions.map((m) => (
              <button key={m.id} onClick={linkify(m.id)} className="flex min-h-10 w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-sm hover:bg-set-panel2">
                <span>{m.icon ?? ''}</span>
                <span className="min-w-0 flex-1 break-words">{m.title}</span>

              </button>
            ))}
            {mentions.length === 0 && <p className="p-2 text-sm leading-relaxed text-set-dim">No unlinked mentions found.</p>}
          </>
        )}
        {tab === 'history' && <VersionHistory pageId={page.id} currentMarkdown={page.markdown} baseId={page.history_id}
          onRestored={canEdit && (status === 'saved' || status === 'idle') ? load : undefined} />}
        {tab === 'checkpoints' && <CheckpointsPanel pageId={page.id} onPassed={onPassed} />}
        {tab === 'map' && spaceId && <LocalGraph spaceId={spaceId} pageId={page.id} onOpen={(id) => navigate(`/app/space/${spaceId}/page/${id}`)} />}
      </div>
  </>;

  return (
    <div className="relative flex h-full min-w-0">
      <div data-reading-page className="min-w-0 flex-1 overflow-y-auto overflow-x-hidden">
        <div className="set-view !max-w-[53rem] xl:!px-8">
          <PageFind body={body}>{lesson ? <Link className="inline-flex min-h-11 items-center gap-1.5 font-medium hover:underline"
            to={location.pathname} state={{ returnStep: lesson }}><ArrowLeft size={16} aria-hidden />Back to page</Link> : back}</PageFind>
          {notice && <p role="status" tabIndex={-1} ref={!canEdit ? focusReaderTarget : undefined}
            className="mb-4 bg-set-warn/10 px-3 py-2 text-sm leading-relaxed text-set-warn">
            {notice}{' '}
            {edition && <Link className="font-medium underline underline-offset-4" {...edition}>Open approved edition</Link>}
          </p>}
          {taskMoved && !notice && <p role="status" className="mb-3 text-sm leading-relaxed">
            {page.richLesson ? 'Check the task in My Tasks.' : 'The page changed. Check the latest task list.'}{' '}
            <Link className="inline-flex min-h-11 items-center font-medium text-set-accent underline" to={'/app/space/' + spaceId + '/tasks'}>Open My Tasks</Link>
          </p>}
          <header className="border-b border-set-border pb-1">
            <div className="flex min-w-0 items-start gap-3">
              {page.icon && <span className="mt-0.5 shrink-0 text-3xl">{page.icon}</span>}
              {canEdit && <h1 className="sr-only">{title || 'Untitled'}</h1>}
              {canEdit ? <DocumentTitle label="Page title" value={title} change={changeTitle}
                aria-describedby={creating ? 'new-page-access' : undefined}
                className="set-display flex-1 py-0.5 !text-[2rem] sm:!text-[2.625rem]" placeholder="Untitled"
                selectOnOpen={creating} onBlur={saveTitle}
                onKeyDown={e => {
                  if (e.key !== 'Enter') return;
                  if (writer.current && !writer.current.isDestroyed) writer.current.commands.focus('start');
                  else e.currentTarget.blur();
                }} /> : <h1 tabIndex={-1} ref={!notice && !lesson && !task ? focusReaderTarget : undefined}
                  className="set-display min-w-0 break-words text-[2rem] sm:text-[2.625rem]">{page.title || 'Untitled'}</h1>}
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs text-set-dim">
                {page.is_daily && <span className="font-medium text-set-warn">Daily note</span>}
                {creating && <span id="new-page-access" className="[overflow-wrap:anywhere]">Visible to everyone in {space?.name}</span>}
                {status === 'idle' && !creating && <time dateTime={page.updated_at} title={new Date(page.updated_at).toLocaleString()}>
                  Updated {new Date(page.updated_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}
                </time>}
                {status !== 'idle' && <span className="min-w-20 font-medium text-set-text" role="status">
                  {status === 'saved' ? 'Saved' : status === 'saving' ? 'Saving…' : 'Unsaved'}
                </span>}
                {wordCount > 0 && <span className="whitespace-nowrap">
                  {wordCount.toLocaleString()} {wordCount === 1 ? 'word' : 'words'} · {readMinutes} min read
                </span>}
                {spaceId && page.id === pageId && !page.is_template && !page.superseded && <KnowledgeTags key={page.id}
                  kind="page" spaceId={spaceId} id={page.id} tags={page.tags ?? []} canEdit={editor} saved={updateTags}/>}
              </div>
              <div role="group" aria-label="Page actions"
                className="-mx-2 flex min-w-0 flex-wrap items-center text-sm [&>button]:min-h-11 max-sm:[&>button]:px-2">
                <ReadingPreferences />
                {currentPage && spaceId && saved &&
                  <AskAgent key={page.id} spaceId={spaceId} source={{ kind: 'page', id: page.id, title: page.title }} />}
                {currentPage && spaceId && !page.richLesson && !page.activeReleaseId && saved &&
                  <PageStepsButton key={page.history_id} spaceId={spaceId} pageId={page.id} markdown={page.markdown} history={page.history_id}/>}
                {(editor || space?.permissions?.includes('drafts')) && page.revision !== null && spaceId &&
                  <PageDraftReview spaceId={spaceId} pageId={page.id} guard={noteGuard} disabled={!saved} />}
                {(editor || space?.permissions?.includes('share')) && <ShareMenu pageId={page.id} />}
                <button type="button" aria-label="Page tools" title="Page tools" aria-expanded={tools} aria-controls="page-more"
                  className="set-btn-ghost grid size-11 place-items-center" onClick={() => setTools(v => !v)}>
                  <MoreHorizontal size={18} aria-hidden />
                </button>
              </div>
            </div>
            <div id="page-more" hidden={!tools}>
              <div className="-mx-2 flex flex-wrap items-center gap-x-1 border-t border-set-border px-1 py-1 text-sm">
                <button type="button" className="set-btn-ghost inline-flex min-h-11 items-center gap-1.5 xl:hidden"
                  aria-haspopup="dialog" onClick={e => { e.currentTarget.focus(); setDetailsOpen(true); }}>
                  <PanelRight size={15} aria-hidden /> Page details
                </button>
                {(space?.role === 'owner' || !space?.permissions || space.permissions.includes('export')) &&
                  <DownloadPage id={page.id} title={page.title}/>}
                {(editor || space?.permissions?.includes('generate')) && <QuizButton pageId={page.id} disabled={!currentPage || !saved}
                  onDeck={deckId => spaceId && navigate('/app/space/' + spaceId + '/notebook/none/deck/' + deckId)} />}
                {editor && saved && currentPage && !page.is_template &&
                  <Link to={'/app/space/'+spaceId+'/memory'} state={{sourceKind:'page',sourceId:page.id}}
                    className="set-btn-ghost inline-flex min-h-11 items-center gap-1.5"><BookMarked size={15}/> Save to memory</Link>}
                {editor && saved && currentPage && !page.is_template &&
                  <Link to={'/app/space/'+spaceId+'/work/new'} state={{sourceId:page.id}}
                    className="set-btn-ghost inline-flex min-h-11 items-center gap-1.5"><Columns3 size={15}/> Create linked issue</Link>}
                {builds && surfaces.wandgx && spaceId && (
                  <BuildMenu spaceId={spaceId} pageId={page.id} pageTitle={page.title} onStarted={load} />
                )}
              </div>
            </div>
          </header>
          {surfaces.paths && !superseded && !page.is_template && <PathLessonBar spaceId={spaceId} pageId={page.id}
            noteGuard={noteGuard} progressRevision={progressRevision} lessons={currentPage?.lessons} onProgress={updateLesson} />}
          {links.loading ? <p role="status" className="py-2 text-sm text-set-dim">Checking page links…</p>
            : links.error ? <p role="alert" className="text-sm">
              {links.error instanceof TypeError && !navigator.onLine ? 'You’re offline. Reconnect to check page links.'
                : links.error instanceof TypeError ? 'Can’t reach SET to check page links.' : 'Couldn’t check page links.'}{' '}
              <button type="button" className="min-h-11 underline" onClick={links.reload}>Retry links</button>
            </p> : !page.is_template && <PageLinks from={from} connections={connections} uses={surfaces.paths ? trail?.uses : undefined}
              edition={notice ? undefined : edition} />}
          {comparison && <ComparePage copy={comparison} pageId={page.id} spaceId={page.space_id}
            close={closeComparison} apply={resolve}/>}
          {localError && !saved && <p role="alert" className="text-sm text-set-warn">This browser can’t keep a draft. Leave this tab open until the page saves.</p>}
          {(status === 'failed' || status === 'conflict' || status === 'restored') && (
            <div role="alert" className="sticky top-2 z-10 mt-3 rounded-lg border border-set-warn/60 bg-set-panel px-4 pt-3 text-sm leading-relaxed shadow-card">
              <p>{status === 'conflict' ? page.history_id
                ? 'This page changed while you were editing. Your draft is still here.'
                : 'Another edit changed this page. Download your draft before loading the latest version.'
                : status === 'restored' ? 'Draft restored in this tab. Review your edits before saving.'
                : 'Could not save. Your changes are still in this tab.'}</p>
              <div className="flex flex-wrap gap-x-3">
                {status === 'conflict' && page.history_id && <button className="min-h-11 font-medium underline underline-offset-4" onClick={review}>Review edits</button>}
                {status === 'restored' && <button className="min-h-11 font-medium underline underline-offset-4" onClick={retry}>Resume saving</button>}
                {status === 'failed' && <button className="min-h-11 font-medium underline underline-offset-4" onClick={retry}>Retry</button>}
                <button className="min-h-11 underline underline-offset-4" onClick={downloadDraft}>Download draft</button>
                {status !== 'failed' && <button className="min-h-11 underline underline-offset-4" onClick={loadLatest}>Load latest</button>}
              </div>
            </div>
          )}
          <div data-reading-body ref={body} className="mt-1">
            {page.richLesson && page.content && (!canEdit || !editingText) ? <>
              {canEdit && <div className="flex flex-wrap items-center justify-between gap-2 border-b border-set-border pb-2 text-sm text-set-dim">
                <p>Saving edits in Markdown removes formatting it can’t represent.</p>
                <button className="set-btn min-h-11" onClick={() => setEditingText(true)}>Edit Markdown</button>
              </div>}
              <div role="document" aria-label="Page content" data-source-text tabIndex={0} className="prose-set max-w-none pt-2">
                {lessonBody(page.markdown, page.content)}
              </div>
            </> : <Editor key={canEdit ? 'editor' : 'reader'} readOnly={!canEdit} markdown={page.markdown}
              canvasSpace={surfaces.canvas&&(editor||space?.permissions?.includes('files'))?spaceId:undefined}
              taskIndex={taskMoved ? undefined : task?.index}
              content={page.richLesson && editingText ? undefined : page.content}
              onSave={saveMarkdown} onTyping={onTyping} onWikiClick={openWikiLink} onReady={canEdit ? editor => {
                writer.current = editor;
                registerEditor(editor);
              } : undefined} />}
          </div>
          {/* checkpoints on small screens: the side panel is xl-only, so stack
              the same panel under the editor where phones/tablets can reach it */}
          {checkpoints.length > 0 && (
            <details id="page-checkpoints" className="mt-6 border-t border-set-border pt-3 xl:hidden">
              <summary className="flex min-h-11 cursor-pointer select-none items-center gap-2 text-sm font-medium text-set-dim hover:text-set-text">
                <Flag size={13} /> Checkpoints ({checkpoints.filter((c) => c.passed).length}/{checkpoints.length} passed)
              </summary>
              <div className="mt-3">
                <CheckpointsPanel pageId={page.id} onPassed={onPassed} />
              </div>
            </details>
          )}
          {spaceId && <H5PCollection leaveWarning={cardWarning} spaceId={spaceId} placement={{ kind: 'page', id: page.id }} />}
          <Comments pageId={page.id} canEdit={editor || !!space?.permissions?.includes('comment')}
            moderate={space?.role === 'owner' || !!space?.permissions?.includes('moderate')} />
        </div>
      </div>

      {detailsOpen
        ? <WorkspaceDialog title="Page details" close={() => setDetailsOpen(false)}>{details}</WorkspaceDialog>
        : <aside className="hidden w-64 shrink-0 overflow-y-auto border-l border-set-border bg-set-panel/50 xl:block 2xl:w-72">{details}</aside>}
    </div>
  );
}
