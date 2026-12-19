import Intelligence from '../components/Intelligence';
import ConnectDevices from '../components/ConnectDevices';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PullToRefresh } from '../components/PullToRefresh';
import { Link, useParams, useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { dueInfo, lessonUrl, partitionEditions, type Assignment, type TaskList, pathUrl } from '../lib/learningPaths';
import PracticeLink from '../components/PracticeLink';
import AssignmentLink from '../components/AssignmentLink';
import { EditionAssignments } from '../components/EditionAssignmentLink';
import { useApp } from '../stores/app';
import Mascot, { DEFAULT_MASCOT, type MascotConfig } from '../components/Mascot';
import { BarChart, Bar, XAxis, YAxis, Tooltip, DitherHeatmap } from '../components/DitherChart';
import { weeklyActivity, type ActivityDay } from '../lib/workspaceActivity';
import { useApiResource } from '../lib/useApiResource';
import LessonIllustration from '../components/LessonIllustration';
import ErrorBoundary from '../components/ErrorBoundary';
import Checklist from '../components/onboarding/Checklist';
import {
  Plug, Activity, FileText, BookOpen, Database, ArrowRight, TrendingUp, Zap, NotebookPen, Square, Flame, Route, Wrench,
} from 'lucide-react';

interface Suggestion {
  pageId: string;
  title: string;
  reason: string;
  pathId?: string;
  index?: number;
}

interface Brief {
  reviews?: { dueNow: number; decks: { notebookId?: string; id: string }[] };
  next?: Suggestion[];
  decaying?: unknown[];
  builds?: { status: string }[];
}
interface Heatmap { days: ActivityDay[]; currentStreak: number; longestStreak: number }
interface Usage { perTool: { tool: string; calls: number; success_rate: number }[] }

function BriefCard({ spaceId, canWrite, brief }: { spaceId: string; canWrite: boolean; brief?: Brief }) {
  const navigate = useNavigate();
  const [writing, setWriting] = useState(false);
  const [error, setError] = useState(false);
  if (!brief || (!brief.reviews?.dueNow && !brief.decaying?.length && !brief.next?.length && !brief.builds?.length)) return null;

  const write = async () => {
    if (writing) return;
    setWriting(true);
    setError(false);
    try {
      const r = await api.post(`/spaces/${spaceId}/brief/to-daily`);
      if (r?.pageId) navigate(`/app/space/${spaceId}/page/${r.pageId}`);
    } catch {
      setError(true);
    } finally {
      setWriting(false);
    }
  };

  return (
    <section data-tour="brief">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Today’s brief</h2>
        {canWrite && <button className="set-btn-ghost min-h-10 text-xs flex items-center gap-1" onClick={write} disabled={writing}>
          <NotebookPen size={13} aria-hidden /> {writing ? 'Writing…' : 'Write to today’s note'}
        </button>}
      </div>
      {error && <p role="alert" className="mb-2 text-sm text-set-err">Couldn’t save the brief. Try again.</p>}
      <div className="flex flex-wrap items-center gap-2 text-sm text-set-dim">
          {!!brief.reviews?.dueNow && (
            <button
              className="min-h-11 text-set-warn hover:underline"
              onClick={() => {
                const worst = brief.reviews?.decks?.[0];
                if (worst) navigate(`/app/space/${spaceId}/notebook/${worst.notebookId ?? 'none'}/deck/${worst.id}`);
              }}
            >
              <Zap size={10} className="inline -mt-0.5 mr-1" />{brief.reviews.dueNow} {brief.reviews.dueNow === 1 ? 'card' : 'cards'} due
            </button>
          )}
          {!!brief.decaying?.length && (
            <button className="min-h-11 text-set-warn hover:underline" onClick={() => navigate(`/app/space/${spaceId}/graph`)}>
              {brief.decaying.length} pages to revisit
            </button>
          )}
          {!!brief.builds?.length && (
            <span className="text-xs">
              {brief.builds.length} build{brief.builds.length > 1 ? 's' : ''} · latest {brief.builds[0].status}
            </span>
          )}
      </div>
      {!!brief.next?.length && (
        <div className="divide-y divide-set-border border-t border-set-border">
          {brief.next.slice(0, 3).map((n: Suggestion) => (
            <Link
              key={n.pathId ?? n.pageId}
              className="group flex min-h-11 items-center gap-2 py-3 hover:underline underline-offset-4"
              to={n.pathId && n.index != null
                ? lessonUrl(spaceId, n.pathId, n.pageId, n.index)
                : `/app/space/${spaceId}/page/${n.pageId}`}
            >
              <ArrowRight size={14} aria-hidden className="shrink-0 text-set-dim group-hover:text-set-accent" />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5 md:gap-1">
                <span className="min-w-0 break-words text-sm text-set-text">{n.title}</span>
                <span className="min-w-0 break-words text-xs text-set-dim">{n.reason}</span>
              </span>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}

function NextLesson({ spaceId, path, assigned }: { spaceId: string; path: Assignment; assigned: boolean }) {
  const due = path.due_date && dueInfo(path.due_date, path.done < path.total);
  return (
    <section aria-label="Next lesson" className="flex items-center justify-between gap-5 rounded-2xl border border-set-accent/25 bg-set-accent/[.065] p-5 sm:p-7">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <span className="inline-flex items-center gap-2 font-semibold text-set-accent">
            <Route size={17} aria-hidden />{assigned ? 'Assigned to you' : 'Continue learning'}
          </span>
          {due && <time dateTime={path.due_date!} className={due.overdue ? 'font-medium text-set-err' : 'text-set-dim'}>{due.label}</time>}
        </div>
        <h2 className="mt-4 break-words text-2xl font-semibold leading-tight tracking-tight sm:text-[1.7rem]">
          <Link className="hover:underline underline-offset-4" to={pathUrl(spaceId, path.id)}>{path.title}</Link>
        </h2>
        <div className="my-4 flex max-w-sm flex-wrap items-center gap-x-3 gap-y-1">
          <div aria-hidden className="h-1.5 min-w-16 flex-1 overflow-hidden rounded-full bg-set-text/10">
            <div className="h-full origin-left rounded-full bg-set-accent" style={{ width: (100 * path.done / path.total) + '%' }} />
          </div>
          <span className="text-sm text-set-dim tabular-nums">{path.done} of {path.total} lessons complete</span>
        </div>
        <Link className="set-btn-primary group inline-flex min-h-11 max-w-full items-center gap-3 py-2.5"
          to={lessonUrl(spaceId, path.id, path.nextPageId!, path.nextIndex!)}>
          <span className="min-w-0 break-words">{path.done ? 'Resume' : 'Start'} {path.nextPageTitle || 'Untitled'}</span>
          <ArrowRight aria-hidden className="shrink-0 motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5" size={17} />
        </Link>
      </div>
      <LessonIllustration />
    </section>
  );
}

export default function DashboardView() {
  const { spaceId } = useParams();
  const userId = useApp(s => s.user?.id);
  return spaceId && userId ? <Dashboard key={spaceId + userId} spaceId={spaceId} /> : null;
}

function Dashboard({ spaceId }: { spaceId: string }) {
  const navigate = useNavigate();
  const user = useApp((s) => s.user);
  const spaces = useApp((s) => s.spaces);
  const pages = useApp((s) => s.pages);
  const pathsEnabled = useApp(s => s.surfaces.paths);
  const simple = useApp(s => s.shellMode === 'simple');
  const [stats, setStats] = useState<{ pages: number; notebooks: number; databases: number }>();
  const { data: tasks, loading, error, reload } = useApiResource<TaskList>(`/spaces/${spaceId}/mytasks`);
  const brief = useApiResource<{ brief: Brief }>(`/spaces/${spaceId}/brief`);
  const usage = useApiResource<Usage>(`/spaces/${spaceId}/mcp/stats`);
  const activity = useApiResource<Heatmap>(`/spaces/${spaceId}/activity/heatmap`);
  const heatmap = activity.data;
  const mascot: MascotConfig = (user as any)?.mascot ?? DEFAULT_MASCOT;
  const space = spaces.find((s) => s.id === spaceId);
  const canWrite = space?.role === 'owner' || space?.role === 'editor';
  const base = '/app/space/' + spaceId;
  const statsRequest = useRef(0);
  const loadStats = useCallback(async () => {
    const request = ++statsRequest.current;
    const s = await api.post('/terminal/exec', { spaceId, command: 'stat' }).catch(() => null);
    if (request === statsRequest.current && s?.output) {
      const match = s.output.match(/pages: (\d+)\s+notebooks: (\d+)\s+databases: (\d+)/);
      if (match) setStats({ pages: +match[1], notebooks: +match[2], databases: +match[3] });
    }
  }, [spaceId]);
  useEffect(() => {
    void loadStats();
    window.addEventListener('set:space-meta-changed', loadStats);
    return () => window.removeEventListener('set:space-meta-changed', loadStats);
  }, [loadStats]);
  const refresh = () => {
    reload();
    brief.reload();
    usage.reload();
    activity.reload();
    return loadStats();
  };

  const assigned = tasks?.paths ?? [];
  const started = tasks?.started ?? [];
  const { pending: editions } = partitionEditions(pathsEnabled ? tasks?.editionAssignments : undefined);
  const hasLearning = !!(assigned.length || started.length || editions.length || tasks?.practice?.due);
  const taskItems = tasks?.tasks ?? [];
  const preview = assigned.slice(0, 4);
  const next = [...preview, ...started].find(p => p.nextPageId && p.nextIndex != null && p.done < p.total);
  const overdue = assigned.filter(p => p.due_date && dueInfo(p.due_date, p.done < p.total).overdue);
  const today = new Date();
  const greeting = today.getHours() < 12 ? 'Good morning' : today.getHours() < 18 ? 'Good afternoon' : 'Good evening';

  // Recent workspace edits, regardless of author.
  const recentPages = useMemo(() => {
    return [...pages]
      .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())
      .slice(0, 5);
  }, [pages]);

  const ago = (ts: string) => {
    const m = Math.floor((Date.now() - new Date(ts).getTime()) / 60000);
    if (m < 1) return 'now';
    if (m < 60) return `${m}m ago`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h}h ago`;
    const d = Math.floor(h / 24);
    if (d < 7) return `${d}d ago`;
    return new Date(ts).toLocaleDateString();
  };
  const chartData = weeklyActivity(heatmap?.days ?? [], today);
  // mcp tool calls data
  const mcpData = (usage.data?.perTool ?? []).slice(0, 8).map(t => ({
    tool: t.tool.replace(/_/g, ' ').replace(/\b\w/g, (c: string) => c.toUpperCase()).slice(0, 14),
    calls: t.calls,
    success: t.success_rate,
  }));
  const importReady = canWrite && pathsEnabled;
  return (
    <PullToRefresh onRefresh={refresh}>
      <div className="set-view">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 sm:mb-8">
          <div className="min-w-0">
            <p className="mb-2 text-sm text-set-dim">
              {today.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}
            </p>
            <h1 className="set-display text-4xl sm:text-5xl">{greeting}{user?.name && ', ' + user.name.trim().split(/\s/)[0]}</h1>
          </div>
          <div className={simple ? 'hidden items-center gap-4 md:flex' : 'flex items-center gap-4'}>
            <Mascot config={mascot} mood={overdue.length ? 'thinking' : 'idle'} size={40} />
            <Link className="set-btn inline-flex min-h-11 items-center gap-3 text-sm" to={base + '/tasks'}>
              My Tasks <ArrowRight size={16} aria-hidden />
            </Link>
          </div>
        </div>

        {spaceId && <Intelligence key={"intel"+spaceId} spaceId={spaceId}/>}
        {spaceId && <ConnectDevices key={spaceId} spaceId={spaceId} workspace={space?.name||"this workspace"}/>}
        <nav aria-label="Workspace shortcuts" className="set-home-actions">
          <Link to={base+'/pages'}><FileText size={19}/>Pages</Link>
          <Link to={base+'/activity'}><Activity size={19}/>Activity</Link>
          <Link to={base+'/settings?tab=mcp'}><Plug size={19}/>Connections</Link>
          <Link to={base+(pathsEnabled?'/paths':'/notebooks')}><BookOpen size={19}/>{pathsEnabled?'Training':'Notebooks'}</Link>
        </nav>
        <div className="grid min-w-0 gap-8 lg:grid-cols-[minmax(0,1.9fr)_minmax(16rem,1fr)] xl:gap-12">
          <div className="min-w-0">
            {loading && !tasks && <p role="status" className="py-6 text-sm text-set-dim">Loading your assignments…</p>}
            {error && <div role="alert" className="mb-4 flex flex-wrap items-center gap-3 border-y border-set-border py-4 text-sm">
              <span className="min-w-0 flex-1">{tasks ? 'Couldn’t refresh your assignments. Showing the last update.' : 'Couldn’t load your assignments.'}</span>
              <button type="button" className="set-btn min-h-11" onClick={reload}>Retry</button>
            </div>}
            {next && <NextLesson spaceId={spaceId} path={next} assigned={preview.includes(next)} />}
            {tasks?.practice && <PracticeLink spaceId={spaceId} practice={tasks.practice} />}
            {!!editions.length && <div className="mt-7 first:mt-0">
              <EditionAssignments spaceId={spaceId} assignments={editions} limit={3} />
            </div>}
            {tasks && !hasLearning && (
              <section className="flex items-center justify-between gap-4 rounded-2xl border border-set-border bg-set-panel p-5 sm:p-7">
                <div className="min-w-0">
                  <h2 className="text-xl font-semibold">{importReady ? 'Create a learning path' : pathsEnabled ? 'Explore learning paths' : 'Explore your notebooks'}</h2>
                  <p className="mb-4 mt-2 max-w-sm text-sm leading-relaxed text-set-dim">
                    {importReady ? 'Start with notes, slides or a document. Review the lessons before assigning them to your team.'
                      : pathsEnabled ? 'Choose a path to study at your own pace. Your next lesson will appear here.'
                      : 'Keep reading material, notes and study tools together by subject.'}
                  </p>
                  <Link className="set-btn-primary inline-flex min-h-11 items-center gap-3"
                    to={base + (importReady ? '/paths?import' : pathsEnabled ? '/paths' : '/notebooks')}>
                    {importReady ? 'Import training' : pathsEnabled ? 'Browse paths' : 'Open notebooks'} <ArrowRight size={16} aria-hidden />
                  </Link>
                </div>
                <LessonIllustration />
              </section>
            )}
            {[
              { label: 'My assignments', paths: preview, total: assigned.length },
              { label: 'Continue learning', paths: started.slice(0, 3), total: started.length },
            ].map(({ label, paths, total }) => {
              const items = paths.filter(path => path !== next);
              if (!items.length) return null;
              return (
                <section key={label} className="mt-7">
                  <h2 className="border-b border-set-border pb-2 text-lg font-semibold">{label}</h2>
                  <div className="divide-y divide-set-border">
                    {items.map(path => <AssignmentLink key={path.id} spaceId={spaceId} path={path} />)}
                  </div>
                  {total > paths.length && <button className="set-btn-ghost flex min-h-11 items-center gap-2 text-sm"
                    onClick={() => navigate(base + '/tasks')}>
                    {label === 'My assignments' ? 'View all ' + total + ' assignments' : 'View all paths in progress'} <ArrowRight size={15} aria-hidden />
                  </button>}
                </section>
              );
            })}
            {!!taskItems.length && (
              <section className="mt-7">
                <div className="flex items-center justify-between gap-2 border-b border-set-border">
                  <h2 className="text-lg font-semibold">Open tasks</h2>
                  <Link to={base + '/tasks'} className="inline-flex min-h-11 items-center gap-2 text-sm text-set-dim hover:underline">
                    View all {taskItems.length} <ArrowRight size={15} aria-hidden />
                  </Link>
                </div>
                {taskItems.slice(0, 5).map(t => (
                  <Link key={t.pageId + '-' + t.index} to={base + '/page/' + t.pageId}
                    className="flex min-h-12 items-center gap-3 border-b border-set-border py-3 text-sm hover:underline">
                    <Square size={14} aria-hidden className="shrink-0 text-set-dim" />
                    <span className="min-w-0 flex-1 break-words">{t.text}</span>
                    <span className="max-w-[40%] truncate text-xs text-set-dim">{t.pageTitle}</span>
                  </Link>
                ))}
              </section>
            )}
          </div>
          <div className="min-w-0 space-y-7">
            <BriefCard spaceId={spaceId} canWrite={canWrite} brief={brief.data?.brief} />
            <section>
              <h2 className="mb-2 text-lg font-semibold">Recent pages</h2>
              {recentPages.length === 0 && (
                <p className="text-sm text-set-dim">Pages will appear here as your team updates them.</p>
              )}
              {recentPages.map(p => (
                <Link key={p.id} className="flex min-h-12 items-center gap-2 border-t border-set-border py-2 text-sm hover:underline"
                  to={base + '/page/' + p.id}>
                  <span aria-hidden className="shrink-0 text-set-dim">{p.icon || <FileText size={15} />}</span>
                  <span className="min-w-0 flex-1 truncate">{p.title || 'Untitled'}</span>
                  {p.updated_at && <time className="shrink-0 text-xs text-set-dim" dateTime={p.updated_at}>{ago(p.updated_at)}</time>}
                </Link>
              ))}
            </section>
            <section>
              <h2 className="mb-2 text-lg font-semibold">Workspace</h2>
              {[
                { Icon: FileText, label: 'Pages', count: stats?.pages, path: '/pages' },
                { Icon: BookOpen, label: 'Notebooks', count: stats?.notebooks, path: '/notebooks' },
                { Icon: Database, label: 'Databases', count: stats?.databases, path: '/databases' },
              ].map(({ Icon, label, count, path }) => (
                <Link key={path} to={base + path} className="flex min-h-11 items-center gap-3 border-t border-set-border text-sm hover:underline">
                  <Icon size={16} aria-hidden className="text-set-dim" /> {label}
                  <span className="ml-auto tabular-nums text-set-dim">{count ?? <ArrowRight aria-hidden size={15} />}</span>
                </Link>
              ))}
              {importReady && hasLearning && <Link className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-set-accent hover:underline" to={base + '/paths?import'}>
                Import training <ArrowRight size={15} aria-hidden />
              </Link>}
            </section>
            <Checklist spaceId={spaceId} role={space?.role} />
          </div>
        </div>
        {(heatmap?.days?.length || mcpData.length) ? (
          <div className="mt-10 border-t border-set-border pt-6">
            <h2 className="mb-5 text-xl font-semibold">Workspace activity</h2>
            {chartData.some((d) => d.events > 0) && (
              <div className="set-card p-4 mb-6">
                <div className="flex items-center gap-2 mb-3">
                  <TrendingUp size={15} className="text-set-dim" />
                  <h3 className="text-sm font-medium">Events in the past week</h3>
                </div>
                <ErrorBoundary>
                  <div className="rounded-xl border border-set-border overflow-hidden h-56">
                    <BarChart data={chartData} config={{ events: { label: 'Events', color: 'blue' } }} bloom="low">
                      <XAxis dataKey="day" />
                      <YAxis />
                      <Tooltip />
                      <Bar dataKey="events" variant="gradient" />
                    </BarChart>
                  </div>
                </ErrorBoundary>
              </div>
            )}

            {/* Streak heatmap — the year of work, in dither */}
            {heatmap?.days?.some((d: any) => d.events > 0) && (
              <div className="set-card p-4 mb-6">
                <div className="flex flex-wrap items-center gap-2 mb-3">
                  <Flame size={15} className="text-set-accent" />
                  <h3 className="text-sm font-medium">Activity in the past six months</h3>
                  <span className="ml-auto flex items-center gap-3 text-xs">
                    <span className="text-set-text font-semibold inline-flex items-center gap-1">
                      {heatmap.currentStreak > 0 ? (
                        <><Flame size={13} className="text-set-accent" /> {heatmap.currentStreak}-day streak</>
                      ) : 'no active streak'}
                    </span>
                    <span className="text-set-dim">best {heatmap.longestStreak}</span>
                  </span>
                </div>
                <ErrorBoundary>
                  <DitherHeatmap days={heatmap.days} weeks={26} color="green" bloom="low" />
                  <div className="flex items-center justify-end gap-1.5 mt-2 text-[10px] text-set-dim">
                    <span>quiet</span>
                    {[0.15, 0.4, 0.62, 0.82, 1].map((a) => (
                      <span key={a} className="w-2.5 h-2.5 rounded-[2px] bg-green-400" style={{ opacity: a }} />
                    ))}
                    <span>busy</span>
                  </div>
                </ErrorBoundary>
              </div>
            )}

            {mcpData.length > 0 && (
              <div className="set-card p-4 mb-6">
                <div className="flex items-center gap-2 mb-3">
                  <Wrench size={15} className="text-set-dim" />
                  <h3 className="text-sm font-medium">Agent tool usage</h3>
                </div>
                <ErrorBoundary>
                  <div className="rounded-xl border border-set-border overflow-hidden h-56">
                    <BarChart data={mcpData} config={{ calls: { label: 'Calls', color: 'green' }, success: { label: 'Success %', color: 'blue' } }} bloom="low">
                      <XAxis dataKey="tool" />
                      <YAxis />
                      <Tooltip />
                      <Bar dataKey="calls" variant="gradient" />
                      <Bar dataKey="success" variant="dotted" />
                    </BarChart>
                  </div>
                </ErrorBoundary>
              </div>
            )}
          </div>
        ) : null}
      </div>
    </PullToRefresh>
  );
}
