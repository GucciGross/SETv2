import H5PCollection from '../components/h5p/H5PCollection';
import PathLessonBar from '../components/PathLessonBar';
import LearningMilestone from '../components/LearningMilestone';
import { useRememberVisit } from '../lib/useRecentWork';
import AskAgent from '../components/AskAgent';
import { PageStepsButton } from '../components/PageChecklist';
import { useEffect, useRef, useState } from 'react';
import { confirmDialog } from '../components/Confirm';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { taskFragment } from '../lib/pageTask';
import { Link2, ArrowUpRight, Download, MailQuestion, History, RotateCcw, Share2, Copy, Check, ExternalLink, Ban, Rocket, GraduationCap, Flag, Play, Waypoints } from 'lucide-react';
import Editor from '../components/Editor';
import { lessonBody } from '../components/TrainingPreview';
import { uuid } from '../lib/utils';
import type { TNode } from '../lib/markdown';
import LocalGraph from '../components/LocalGraph';
import { useAgentContext } from '@copilotkit/react-core/v2';
import { registerEditor } from '../lib/editorBridge';
import { MessageSquare, Send } from 'lucide-react';
import { api } from '../lib/api';
import { usePageDraft } from '../lib/usePageDraft';
import { useApp } from '../stores/app';
import RevisionComparison from '../components/RevisionComparison';
import { toast } from '../components/Toast';
import PageActionMenu from '../components/PageActionMenu';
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
  const [comments, setComments] = useState<any[]>([]);
  const [body, setBody] = useState('');
  const [open, setOpen] = useState(false);
  const { user } = useApp();

  const load = () => api.get(`/pages/${pageId}/comments`).then((r) => setComments(r.comments)).catch(() => {});
  useEffect(() => {
    load();
  }, [pageId]);

  const submit = async () => {
    if (!canEdit || !body.trim()) return;
    await api.post(`/pages/${pageId}/comments`, { body });
    setBody('');
    load();
  };

  return (
    <div className="mt-8 border-t border-set-border pt-4">
      <button className="mb-3 flex min-h-11 items-center gap-2 text-sm font-medium text-set-dim hover:text-set-text" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <MessageSquare size={14} /> Comments {comments.length > 0 && <span className="text-xs">({comments.length})</span>}
      </button>
      {open && (
        <>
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
                        className="ml-2 hover:text-set-err"
                        onClick={async () => {
                          if (c.author_id !== user?.id && !await confirmDialog({ title: 'Delete this comment?', danger: true, confirmLabel: 'Delete' })) return;
                          await api.del(`/comments/${c.id}`);
                          load();
                        }}
                      >
                        delete
                      </button>
                    )}
                  </div>
                  <div className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-set-text">{renderBody(c.body)}</div>
                </div>
              </div>
            ))}
            {comments.length === 0 && <p className="text-xs text-set-dim">No comments yet.</p>}
          </div>
          {canEdit && <div className="flex gap-2">
            <textarea
              className="set-input min-w-0 resize-none max-md:text-base"
              aria-label="Add a comment"
              rows={2}
              placeholder="Add a comment…"
              value={body}
              onChange={(e) => setBody(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit();
              }}
            />
            <button aria-label="Post comment" className="set-btn-primary size-11 flex items-center justify-center shrink-0 self-end" onClick={submit} disabled={!body.trim()}>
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

  const [more,setMore]=useState(false);
  const load = (offset=0) => api.get(`/pages/${pageId}/versions?offset=${offset}`).then((r) => {
    setMore(r.versions.length===100);
    setVersions(previous=>offset?[...previous,...r.versions]:r.versions);
  }).catch(()=>{});
  useEffect(() => {
    load();
  }, [pageId, baseId]);

  const selection = useRef('');
  const [compareNow, setCompareNow] = useState(false);
  const open = (v: any) => {
    selection.current = v.id;
    setCompareNow(false);
    setSelected({ ...v, baseId, requestId: uuid() });
    setPreview(null);
    api.get(`/pages/${pageId}/versions/${v.id}`).then((r) => { if (selection.current === v.id) setPreview(r.version); }).catch(() => {});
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

  if (versions.length === 0) {
    return <p className="p-2 text-sm leading-relaxed text-set-dim">No history yet — it fills in as the page is edited.</p>;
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
      {more&&<button className="set-btn w-full" onClick={()=>load(versions.length)}>Load older revisions</button>}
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
      trigger={<><Rocket size={12} aria-hidden /> build</>}>
      <div className="text-xs text-set-dim mb-2">
        Describe what to build — WandGx generates the app and the repo + live links land in this page's Build log.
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
function QuizButton({ pageId, onDeck }: { pageId: string; onDeck: (deckId: string) => void }) {
  const [busy, setBusy] = useState(false);

  const generate = async () => {
    if (busy) return;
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
    <button className="set-btn-ghost inline-flex items-center gap-1" onClick={generate} disabled={busy} title="Send the saved page text to your workspace AI provider. Quiz results update the mastery map.">
      <GraduationCap size={12} /> {busy ? 'Generating quiz…' : 'Generate AI quiz'}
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

function ShareMenu({ pageId }: { pageId: string }) {
  const [open, setOpen] = useState(false);
  const [shares, setShares] = useState<any[]>([]);
  const [copied, setCopied] = useState<string | null>(null);

  const load = () => api.get(`/pages/${pageId}/shares`).then((r) => setShares(r.shares)).catch(() => {});
  useEffect(() => {
    if (open) load();
  }, [open, pageId]);

  const create = async () => {
    await api.post(`/pages/${pageId}/share`);
    load();
  };

  const revoke = async (id: string, control: HTMLButtonElement) => {
    control.focus({ preventScroll: true });
    if (!(await confirmDialog({ title: 'Revoke this link?', body: 'Anyone opening it will get a "no longer available" page.', confirmLabel: 'Revoke', danger: true }))) return;
    await api.del(`/share-links/${id}`);
    load();
  };

  const copy = async (token: string) => {
    await navigator.clipboard.writeText(`${window.location.origin}/share/${token}`);
    setCopied(token);
    setTimeout(() => setCopied(null), 1500);
  };

  const active = shares.filter((s) => !s.revoked_at);

  return (
    <PageActionMenu title="Share page" width="w-72" open={open} setOpen={setOpen}
      trigger={<><Share2 size={12} aria-hidden /> share {active.length > 0 && <span className="text-green-400">{active.length}</span>}</>}>
      <div className="text-xs text-set-dim mb-2">
        Publish this page to a read-only link anyone can open — no account needed.
      </div>
      <button className="set-btn-primary text-xs w-full mb-2 max-md:min-h-11" onClick={create}>
        {active.length > 0 ? 'New link' : 'Create public link'}
      </button>
      <div className="space-y-1 max-h-52 overflow-auto overscroll-contain">
        {shares.map((s) => (
          <div key={s.id} className={`flex items-center gap-1.5 text-xs px-1.5 py-1 rounded ${s.revoked_at ? 'opacity-50' : 'hover:bg-set-panel2'}`}>
            <button className="flex-1 text-left truncate font-mono max-md:min-h-11" disabled={!!s.revoked_at} onClick={() => copy(s.token)} title={s.revoked_at ? 'revoked' : 'click to copy'}>
              /share/{s.token.slice(0, 10)}…
            </button>
            <span className="text-set-dim whitespace-nowrap" title="views">
              {s.view_count}
              <ExternalLink size={10} className="inline ml-0.5 -mt-0.5" />
            </span>
            {!s.revoked_at && <>
              <button type="button" aria-label={`Copy link ${s.token.slice(0, 10)}`} onClick={() => copy(s.token)}
                className="grid place-items-center text-set-dim hover:text-set-text max-md:size-11">
                {copied === s.token ? <Check size={14} className="text-set-ok" aria-hidden /> : <Copy size={14} aria-hidden />}
              </button>
              <button type="button" aria-label={`Revoke link ${s.token.slice(0, 10)}`} onClick={e => revoke(s.id, e.currentTarget)}
                className="grid place-items-center text-set-dim hover:text-set-err max-md:size-11">
                <Ban size={14} aria-hidden />
              </button>
            </>}
          </div>
        ))}
        {shares.length === 0 && <div className="text-xs text-set-dim px-1.5 py-1">No links yet.</div>}
      </div>
    </PageActionMenu>
  );
}

export default function PageView() {
  const { pageId, spaceId } = useParams();
  const userId = useApp(s => s.user?.id);
  return <PageContent key={`${userId}:${spaceId}:${pageId}`} />;
}

function PageContent() {
  const { spaceId, pageId } = useParams();
  const task = taskFragment(useLocation().hash);
  const navigate = useNavigate();
  const { pages, createPage, surfaces, spaces } = useApp();
  const space = spaces.find(s => s.id === spaceId);
  const editor = space?.role === 'owner' || space?.role === 'editor';
  const builds = editor || !!space?.permissions?.includes('builds');
  const canEdit = editor || !!space?.permissions?.includes('pages');
  const [progressRevision, setProgressRevision] = useState(0);
  const [editingText, setEditingText] = useState(false);
  const { page, title, load, loadFailed, changeTitle, saveTitle, onTyping, saveMarkdown,
    status, retry, loadLatest, downloadDraft, updateLesson, noteGuard, cardWarning } = usePageDraft(pageId, spaceId);
  const currentPage = page && !loadFailed && !page.superseded && !page.workingCopy &&
    page.id === pageId && page.space_id === spaceId ? page : undefined;
  useRememberVisit(spaceId, 'page', currentPage?.id);
  const [tab, setTab] = useState<'backlinks' | 'mentions' | 'history' | 'checkpoints' | 'map'>('backlinks');
  const [backlinks, setBacklinks] = useState<any[]>([]);
  const [outgoing, setOutgoing] = useState<any[]>([]);
  const [mentions, setMentions] = useState<any[]>([]);
  const [checkpoints, setCheckpoints] = useState<any[]>([]);

  const notice = page?.superseded ? 'This page is superseded. Do not follow these instructions.'
    : page?.workingCopy ? 'This working copy differs from the approved procedure.' : null;
  // Never supply superseded or unapproved page text as current Copilot context.
  useAgentContext({
    description: 'The note currently open in the editor',
    value: notice ?? (page ? JSON.stringify({ title: page.title, markdown: page.markdown.slice(0, 3000) }) : '(no note open)'),
  });

  const onPassed = () => {
    setProgressRevision(value => value + 1);
    void load();
  };

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!pageId) return;
    api.get(`/pages/${pageId}/backlinks`).then((r) => {
      setBacklinks(r.backlinks);
      setOutgoing(r.outgoing);
    }).catch(() => {});
    api.get(`/pages/${pageId}/mentions`).then((r) => setMentions(r.mentions)).catch(() => {});
    api.get(`/pages/${pageId}/checkpoints`).then((r) => setCheckpoints(r.checkpoints ?? [])).catch(() => {});
  }, [pageId, page?.markdown]);

  // page shortcuts: Cmd/Ctrl+B start a build (when the surface is on),
  // Cmd/Ctrl+J jump to checkpoints — desktop's native-feel equivalent of the
  // mobile action row
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === 'b' && builds && surfaces.wandgx) {
        e.preventDefault();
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
    const handler = (e: Event) => {
      const d = (e as CustomEvent).detail;
      if (d.pageId === pageId || (Array.isArray(d.pageIds) && d.pageIds.includes(pageId))) load();
    };
    window.addEventListener('set:remote-page-update', handler);
    return () => window.removeEventListener('set:remote-page-update', handler);
  }, [pageId, load]);

  if (!page && loadFailed) return <div role="alert" className="p-6 text-sm">
    Could not open this page in this workspace.
    <button className="set-btn-ghost underline ml-2" onClick={load}>Retry</button>
  </div>;
  if (!page) return <PageSkeleton />;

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

  return (
    <div className="relative flex h-full min-w-0">
      <div data-reading-page className="min-w-0 flex-1 overflow-y-auto overflow-x-hidden">
        <div className="set-view !max-w-[53rem] xl:!px-8">
          {notice && <p role="status" className="mb-4 border-l-2 border-set-warn pl-3 text-sm leading-relaxed">
            {notice}{' '}
            {surfaces.paths && page.editionUrl && <Link className="font-medium underline underline-offset-4"
              to={page.editionUrl}>Open approved edition</Link>}
          </p>}
          {taskMoved && !notice && <p role="status" className="mb-3 text-sm leading-relaxed">
            {page.richLesson ? 'Check the task in My Tasks.' : 'The page changed. Check the latest task list.'}{' '}
            <Link className="inline-flex min-h-11 items-center font-medium text-set-accent underline" to={'/app/space/' + spaceId + '/tasks'}>Open My Tasks</Link>
          </p>}
          {spaceId && pageId === page.id && <PathLessonBar spaceId={spaceId} pageId={page.id} noteGuard={noteGuard}
            progressRevision={progressRevision} lessons={surfaces.paths ? page.lessons : undefined} onProgress={updateLesson} />}
          <header className="border-b border-set-border pb-3">
            <div className="flex min-w-0 items-start gap-3">
              {page.icon && <span className="mt-0.5 shrink-0 text-3xl">{page.icon}</span>}
              {canEdit ? <input
                aria-label="Page title"
                className="set-display min-w-0 flex-1 bg-transparent py-0.5 !text-[2rem] text-set-text outline-none placeholder:text-set-dim focus:shadow-[inset_0_-1px_rgb(var(--set-accent))] sm:!text-[2.625rem]"
                value={title}
                placeholder="Untitled"
                onChange={(e) => changeTitle(e.target.value)}
                onBlur={saveTitle}
                onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
              /> : <h1 className="set-display min-w-0 break-words text-[2rem] sm:text-[2.625rem]">{page.title || 'Untitled'}</h1>}
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs text-set-dim">
                {page.is_daily && <span className="font-medium text-set-warn">daily note</span>}
                {status === 'idle' ? <>
                  <span className="hidden sm:inline">updated {new Date(page.updated_at).toLocaleString()}</span>
                  <span className="sm:hidden">updated {new Date(page.updated_at).toLocaleDateString()}</span>
                </> : <span className="min-w-20 font-medium text-set-text" role="status">
                  {status === 'saved' ? 'Saved' : status === 'saving' ? 'Saving…' : 'Unsaved'}
                </span>}
                {wordCount > 0 && (
                  <span title="prose words · at a 220 wpm reading pace" className="whitespace-nowrap">
                    {wordCount.toLocaleString()} words · ~{readMinutes} min read
                  </span>
                )}
              </div>
              <div className="-mx-2 flex min-w-0 flex-wrap items-center text-sm [&>button]:min-h-11">
                <ReadingPreferences />
                {currentPage && spaceId && (status === 'idle' || status === 'saved') &&
                  <AskAgent key={page.id} spaceId={spaceId} source={{ kind: 'page', id: page.id, title: page.title }} />}
                {currentPage && spaceId && !page.richLesson && !page.activeReleaseId && (status === 'idle' || status === 'saved') &&
                  <PageStepsButton key={page.history_id} spaceId={spaceId} pageId={page.id} markdown={page.markdown} history={page.history_id}/>}
                {(editor || space?.permissions?.includes('drafts')) && page.revision !== null && spaceId && <PageDraftReview spaceId={spaceId} pageId={page.id}
                  guard={noteGuard} disabled={status !== 'idle' && status !== 'saved'} />}
                <button
                  className="set-btn-ghost inline-flex items-center gap-1.5"
                  onClick={async () => {
                    // JS download keeps iOS standalone in-app (direct links can kick to Safari)
                    const res = await api.raw(`/pages/${page.id}/export.md`);
                    const blob = await res.blob();
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `${page.title || 'page'}.md`;
                    a.click();
                    URL.revokeObjectURL(url);
                  }}
                >
                  <Download size={14} aria-hidden /> export .md
                </button>
                {(editor || space?.permissions?.includes('share')) && <ShareMenu pageId={page.id} />}
                {(editor || space?.permissions?.includes('generate')) && <QuizButton pageId={page.id} onDeck={(deckId) => spaceId && navigate(`/app/space/${spaceId}/notebook/none/deck/${deckId}`)} />}
                {builds && surfaces.wandgx && spaceId && (
                  <BuildMenu spaceId={spaceId} pageId={page.id} pageTitle={page.title} onStarted={load} />
                )}
              </div>
            </div>
          </header>
          {(status === 'failed' || status === 'conflict') && (
            <div role="alert" className="sticky top-2 z-10 mt-3 rounded-lg border border-set-warn/60 bg-set-panel px-4 pt-3 text-sm leading-relaxed shadow-card">
              <p>{status === 'conflict'
                ? 'Another edit changed this page. Download your draft before loading the latest version.'
                : 'Could not save. Your changes are still in this tab.'}</p>
              <div className="flex flex-wrap gap-x-3">
                {status === 'failed' && <button className="min-h-11 font-medium underline underline-offset-4" onClick={retry}>Retry</button>}
                <button className="min-h-11 underline underline-offset-4" onClick={downloadDraft}>Download draft</button>
                {status === 'conflict' && <button className="min-h-11 underline underline-offset-4" onClick={loadLatest}>Load latest</button>}
              </div>
            </div>
          )}
          <div data-reading-body className="mt-3 sm:mt-5">
            {page.richLesson && page.content && (!canEdit || !editingText) ? <>
              {canEdit && <div className="flex flex-wrap items-center justify-between gap-2 border-b border-set-border pb-2 text-sm text-set-dim">
                <p>Saving edits in Markdown removes formatting it can’t represent.</p>
                <button className="set-btn min-h-11" onClick={() => setEditingText(true)}>Edit Markdown</button>
              </div>}
              <div role="document" aria-label="Page content" className="prose-set max-w-none pt-2">
                {lessonBody(page.markdown, page.content)}
              </div>
            </> : <Editor key={canEdit ? 'editor' : 'reader'} readOnly={!canEdit} markdown={page.markdown}
              taskIndex={taskMoved ? undefined : task?.index}
              content={page.richLesson && editingText ? undefined : page.content}
              onSave={saveMarkdown} onTyping={onTyping} onWikiClick={openWikiLink} onReady={canEdit ? registerEditor : undefined} />}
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

      {/* Linked mentions side panel */}
      <div className="hidden w-64 shrink-0 overflow-y-auto border-l border-set-border bg-set-panel/50 xl:block 2xl:w-72">
        <div role="group" aria-label="Page details" className="grid grid-cols-5 border-b border-set-border px-2 pt-2 text-sm">
          {(['backlinks', 'mentions', 'map', 'history', 'checkpoints'] as const).map((t) => (
            <button
              key={t}
              aria-pressed={tab === t}
              className="group relative min-h-11 rounded-t-md text-set-dim hover:bg-set-panel2 hover:text-set-text aria-pressed:text-set-text"
              onClick={() => setTab(t)}
              title={t === 'map' ? 'Local graph — this page’s neighborhood' : t}
            >
              <span aria-hidden className="absolute inset-x-0 -bottom-px h-0.5 bg-set-accent [clip-path:inset(0_100%_0_0)] group-aria-pressed:[clip-path:inset(0)] motion-safe:group-hover:transition-[clip-path] ease-out" />
              {t === 'backlinks' ? <span className="flex items-center justify-center gap-1"><Link2 size={15} /> {backlinks.length}</span> : t === 'mentions' ? <span className="flex items-center justify-center gap-1"><MailQuestion size={15} /> {mentions.length}</span> : t === 'map' ? <span className="flex items-center justify-center"><Waypoints size={15} /></span> : t === 'history' ? <span className="flex items-center justify-center gap-1"><History size={15} /></span> : <span className="flex items-center justify-center gap-1"><Flag size={15} /> {checkpoints.length}</span>}
            </button>
          ))}
        </div>
        <div className="space-y-1 p-3">
          <p className="set-kicker px-2 pb-1 pt-2 capitalize">{tab}</p>
          {tab === 'backlinks' && (
            <>
              {backlinks.map((b) => (
                <button key={b.id} onClick={linkify(b.id)} className="flex min-h-10 w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-sm hover:bg-set-panel2">
                  <span>{b.icon ?? ''}</span>
                  <span className="truncate flex-1">{b.title}</span>
                  <ArrowUpRight size={12} className="text-set-dim" />
                </button>
              ))}
              {backlinks.length === 0 && <p className="p-2 text-sm leading-relaxed text-set-dim">No backlinks yet. Add [[links]] in other pages.</p>}
              {outgoing.length > 0 && (
                <>
                  <div className="set-kicker px-2 pb-1 pt-3">Outgoing</div>
                  {outgoing.map((b) => (
                    <button key={b.id} onClick={linkify(b.id)} className="flex min-h-10 w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-sm hover:bg-set-panel2 opacity-70">
                      <span>{b.icon ?? ''}</span>
                      <span className="truncate flex-1">{b.title}</span>
                    </button>
                  ))}
                </>
              )}
            </>
          )}
          {tab === 'mentions' && (
            <>
              {mentions.map((m) => (
                <button key={m.id} onClick={linkify(m.id)} className="flex min-h-10 w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-sm hover:bg-set-panel2">
                  <span>{m.icon ?? ''}</span>
                  <span className="truncate flex-1">{m.title}</span>
                  <span className="text-[10px] text-set-dim">unlinked</span>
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
      </div>
    </div>
  );
}
