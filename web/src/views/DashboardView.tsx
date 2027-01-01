import Intelligence from '../components/Intelligence';
import ConnectDevices from '../components/ConnectDevices';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNotebookCatalog } from '../lib/notebookCatalog';
import { PullToRefresh } from '../components/PullToRefresh';
import { Link, useParams, useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { canImportTraining, lessonUrl, pageTaskUrl, type TaskList } from '../lib/learningPaths';
import { useProcedureSchedule, useScheduleRefresh } from '../lib/procedureSchedule';
import { homeAgenda } from '../lib/homeAgenda';
import HomeAgenda from '../components/HomeAgenda';
import PracticeLink from '../components/PracticeLink';
import AssignmentLink from '../components/AssignmentLink';
import { useApp } from '../stores/app';
import { agentTaskPath, hasAgentWork } from '../lib/inbox';
import { rememberWorkspace } from '../lib/workspaceNavigation';
import PinnedWatches from '../components/connections/PinnedWatches';
import AgentMailbox, { useAgentPreview } from '../components/AgentMailbox';
import HomeGreeting from '../components/HomeGreeting';
import RecentWork from '../components/RecentWork';
import { homeContinuation } from '../lib/recentWork';
import { useRecentWork } from '../lib/useRecentWork';
import { useOfferShortcut } from '../lib/homeShortcut';
import AskAgent from '../components/AskAgent';
import { useTaskBrief } from '../components/connections/MyTaskBrief';
import { botGreeting, chooseFocus } from '../lib/nextLearningTask';
import { DitherHeatmap } from '../components/dither-kit/heatmap';
import { weeklyActivity, type ActivityDay } from '../lib/workspaceActivity';
import { useApiResource } from '../lib/useApiResource';
import { useNewPage } from '../lib/useNewPage';
import { Landscape, ScenePicker, useHomeScene } from '../components/scenery/Landscape';
import ErrorBoundary from '../components/ErrorBoundary';
import Checklist from '../components/onboarding/Checklist';
import { canPreviewStarter, openStarter } from '../components/onboarding/StarterTaskLink';
import { openGuide } from '../components/onboarding/QuickGuide';
import {
  Plug, Send, ListChecks, Activity, FileText, BookOpen, Database, ArrowRight, Route, ChevronDown, Zap, NotebookPen, Square, Plus,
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

function ActivityHistory({ heatmap }: { heatmap: Heatmap }) {
  if (!heatmap.days?.length) return <p className="text-set-dim">No recent workspace activity.</p>;
  const week = weeklyActivity(heatmap.days);
  const peak = Math.max(1, ...week.map(day => day.events));
  return <div className="grid min-w-0 gap-6 sm:grid-cols-2 sm:gap-10">
    <section className="min-w-0">
      <h3 className="font-semibold">Events in the past 7 days <span className="font-normal text-set-dim">· UTC</span></h3>
      <ol className="mt-3 grid grid-cols-7 gap-2 text-center text-xs tabular-nums">
        {week.map(({ day, events }) => <li key={day} className="flex flex-col gap-1">
          <span className="text-set-dim">{day}</span>
          <span aria-hidden className="flex h-14 items-end justify-center border-b border-set-border">
            <span className="w-2/3 max-w-6 rounded-t-sm bg-set-accent" style={{ height: 100 * events / peak + '%' }} />
          </span>
          <span className="font-medium">{events}</span>
        </li>)}
      </ol>
    </section>
    <section className="min-w-0">
      <h3 className="mb-3 font-semibold">Past 26 weeks <span className="font-normal text-set-dim">· UTC</span></h3>
      <ErrorBoundary>
        <DitherHeatmap days={heatmap.days} weeks={26} color="orange" bloom="off" />
      </ErrorBoundary>
      <p className="mt-2 text-xs text-set-dim">
        {heatmap.currentStreak ? `${heatmap.currentStreak}-day streak` : 'No active streak'} · Longest streak {heatmap.longestStreak} {heatmap.longestStreak === 1 ? 'day' : 'days'}
      </p>
    </section>
  </div>;
}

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

export default function DashboardView() {
  const { spaceId } = useParams();
  const userId = useApp(s => s.currentSpaceId === spaceId ? s.user?.id : undefined);
  return spaceId && userId ? <Dashboard key={spaceId + userId} spaceId={spaceId} userId={userId} /> : null;
}

function Dashboard({ spaceId, userId }: { spaceId: string; userId: string }) {
  const user = useApp((s) => s.user);
  const spaces = useApp((s) => s.spaces);
  const pages = useApp((s) => s.pages);
  const pathsEnabled = useApp(s => s.surfaces.paths);
  const schedule = useProcedureSchedule(pathsEnabled ? spaceId : null);
  const catalog = useNotebookCatalog();
  const pageCount = useApp(s => s.currentSpaceId === spaceId && s.pagesReady ? s.pages.length : undefined);
  const { data: tasks, loading, error, reload } = useApiResource<TaskList>(`/spaces/${spaceId}/mytasks`);
  const brief = useApiResource<{ brief: Brief }>(`/spaces/${spaceId}/brief`);
  const reloadLearning = useCallback(() => { reload(); brief.reload(); }, [reload, brief.reload]);
  useScheduleRefresh(reloadLearning);
  const space = spaces.find((s) => s.id === spaceId);
  const [activityOpen, setActivityOpen] = useState(false);
  const canAudit = space?.role === 'owner' || space?.permissions?.includes('mcpAudit');
  const usage = useApiResource<Usage>(activityOpen && canAudit ? `/spaces/${spaceId}/mcp/stats` : null);
  const activity = useApiResource<Heatmap>(activityOpen ? `/spaces/${spaceId}/activity/heatmap` : null);
  const canWrite = space?.role === 'owner' || space?.role === 'editor';
  const canWritePages = canWrite || !!space?.permissions?.includes('pages');
  const { creating, newPage } = useNewPage(spaceId);
  const importReady = pathsEnabled && canImportTraining(space);
  const notebookCount = catalog.allNotebooks.data ? catalog.notebooks.length : undefined;
  const offerStarter = user && space && canPreviewStarter(user, space);
  const firstPage = !pathsEnabled && pageCount === 0 && notebookCount === 0 &&
    user?.onboarding?.welcomed && (canWritePages || offerStarter);
  const base = '/app/space/' + spaceId;
  const current = useApp(s => s.currentSpaceId === spaceId && s.user?.id === userId);
  const agentPreview = useAgentPreview(current && hasAgentWork(space) ? spaceId : null);
  const taskBrief = useTaskBrief({ spaceId, canWatch: hasAgentWork(space), refreshPractice: reload,
    refreshWatches: agentPreview.reload });
  const otherSpaces = space?.kind === 'personal' && space.role === 'owner'
    ? spaces.filter(s => s.id !== spaceId && (!s.cloud || s.cloud.active)) : [];
  const refresh = () => {
    reload();
    schedule.reload();
    brief.reload();
    usage.reload();
    activity.reload();
    agentPreview.reload();
    catalog.refresh();
    return useApp.getState().loadPages(spaceId).catch(() => undefined);
  };

  const today = new Date();
  const list: TaskList | undefined = pathsEnabled || !tasks ? tasks : { paths: [], tasks: tasks.tasks ?? [], completedToday: 0 };
  const agenda = homeAgenda(spaceId, list, pathsEnabled ? schedule.data?.tasks : undefined, today);
  const waiting = (loading && !tasks) || (schedule.loading && !schedule.data);
  const incomplete = !!(error || schedule.error);
  const suggested = waiting ? null : chooseFocus(spaceId, list ?? { paths: [], tasks: [], completedToday: 0 }, agenda);
  const scenery = useHomeScene(userId, spaceId);
  const history = useRecentWork(userId, spaceId);
  const recentItem = history.items[0];
  const { relaySettings, returning, checklistBelow, focus, shortcut } = homeContinuation(space, suggested, recentItem, {
    captured: !!history.capture, ready: !incomplete && !waiting, scheduled: agenda.total > 0,
  });
  useOfferShortcut(userId, spaceId, shortcut?.label, shortcut?.url);
  const started = (list?.started ?? []).filter(path => focus?.source !== 'started' || path.id !== focus.id);
  const taskItems = (tasks?.tasks ?? []).slice(focus?.source === 'page' ? 1 : 0);
  const practice = focus?.source === 'practice' ? undefined : list?.practice;
  const hasLearning = !!(focus || agenda.finished || started.length);
  const greeting = waiting || incomplete || !list ? undefined
    : history.capture && !hasLearning ? 'You saved a private note.'
    : recentItem && !hasLearning ? 'Here’s what you opened last on this device.'
    : botGreeting(focus, agenda, list, pathsEnabled, pathsEnabled ? importReady : canWritePages);
  const firstVisit = tasks && !waiting && !incomplete && !hasLearning && !returning;
  const showWelcome = firstVisit && (pathsEnabled || firstPage || !!notebookCount);
  const pagesFirst = firstVisit && !pathsEnabled && notebookCount === 0 && !!pageCount;
  // A daily suggestion can point straight back to the lesson already in focus.
  // Preserve another occurrence of the same page on a different path or step.
  const daily = brief.data?.brief;
  const suggestions = daily?.next?.filter(n => n.index == null || !n.pathId ||
    lessonUrl(spaceId, n.pathId, n.pageId, n.index) !== focus?.url);

  // Recheck with the server when practice becomes available on an open Home.
  const nextDue = list?.practice?.nextDueAt;
  useEffect(() => {
    if (!nextDue) return;
    const wait = Date.parse(nextDue) - Date.now();
    if (!(wait > 0) || wait > 2_000_000_000) return;
    const timer = window.setTimeout(reload, wait + 500);
    return () => window.clearTimeout(timer);
  }, [nextDue, reload]);

  // Recent workspace edits, regardless of author.
  const recentPages = useMemo(() => {
    const opened = new Set(history.items.map(item => item.route));
    return pages.filter(p => !opened.has('page/' + p.id))
      .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())
      .slice(0, 5);
  }, [pages, history.items]);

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
  const recent = <section>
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
  </section>;
  return (
    <PullToRefresh onRefresh={refresh}>
      <div className="set-view">
        <HomeGreeting today={today} spaceName={space?.name} thinking={!!focus?.late} message={greeting}
          relaySettings={relaySettings}
          picker={<ScenePicker {...scenery} />}>
          {tasks?.pinnedPlan && <Link className="set-btn inline-flex min-h-11 items-center gap-2 text-sm" to={base + '/workflows'}>
            <ListChecks size={16} aria-hidden/>My plan
          </Link>}
          {pathsEnabled && <AskAgent spaceId={spaceId} label={hasAgentWork(space) ? 'Ask about learning' : undefined}/>}
          {pathsEnabled && (canWrite || space?.procedureManager) && <Link className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4"
            to={base + '/paths?alignment'}>{canWrite ? 'Alignment overview' : 'Team follow-up'}</Link>}
          <Link className="set-btn inline-flex min-h-11 items-center gap-3 text-sm" to={base + '/tasks'}>
            My Tasks <ArrowRight size={16} aria-hidden />
          </Link>
        </HomeGreeting>

        {otherSpaces.length > 0 && (
          <div className="mb-4 flex flex-wrap items-center gap-x-3 border-y border-set-border py-1 text-sm">
            <p className="text-set-dim">Looking for assignments in another workspace?</p>
            {otherSpaces.length === 1 ? <Link to={'/app/space/' + otherSpaces[0].id}
              onClick={e => {
                if (user && e.button === 0 && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey)
                  rememberWorkspace(user.id, otherSpaces[0].id);
              }}
              className="inline-flex min-h-11 min-w-0 items-center gap-1.5 font-medium hover:underline">
              <span className="break-words">Open {otherSpaces[0].name}</span> <ArrowRight size={15} className="shrink-0" aria-hidden />
            </Link> : <button type="button" onClick={openGuide} aria-haspopup="dialog" className="inline-flex min-h-11 items-center gap-1.5 font-medium hover:underline">
              Choose workspace <ArrowRight size={15} aria-hidden />
            </button>}
          </div>
        )}
        {waiting && <p role="status" className="py-6 text-sm text-set-dim">Loading your assignments…</p>}
        {(error || schedule.error) && <div role="alert" className="mb-4 flex flex-wrap items-center gap-3 border-y border-set-border py-4 text-sm">
          <span className="min-w-0 flex-1">{error ? (tasks ? 'Couldn’t refresh your assignments. Showing the last update.' : 'Couldn’t load your assignments.')
            : 'Couldn’t load procedure updates. Some required work may be missing.'}</span>
          <button type="button" className="set-btn min-h-11" onClick={() => { reload(); schedule.reload(); }}>Retry</button>
        </div>}
        {(focus || (!loading && !schedule.loading && !incomplete)) && <HomeAgenda agenda={agenda} spaceId={spaceId} focus={focus} scene={scenery.scene}
          due={list?.practice?.due} brief={taskBrief.button}/>}
        {taskBrief.dialog}
        {pagesFirst && <div className="mb-7"><Landscape scene={scenery.scene}>{recent}</Landscape></div>}
        {showWelcome && (
          <section className="mb-7">
            <Landscape scene={scenery.scene}>
              {firstPage ? <>
                <h2 className="text-2xl font-semibold tracking-tight">{canWritePages ? 'Your first page' : 'Starter pages'}</h2>
                <p id="new-page-access" className="mt-2 max-w-sm text-sm leading-relaxed text-set-dim [overflow-wrap:anywhere]">
                  {!canWritePages ? 'Preview three linked pages before adding them to the workspace.'
                    : <>Changes save automatically. Everyone in <strong className="font-medium text-set-text">{space?.name}</strong> can read the page as you write.</>}
                </p>
                <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-1">
                  {canWritePages && <button type="button" className="set-btn-primary inline-flex min-h-11 items-center gap-2"
                    aria-describedby="new-page-access" disabled={creating} aria-busy={creating} onClick={() => void newPage()}>
                    <Plus size={17} aria-hidden /> {creating ? 'Creating…' : 'New page'}
                  </button>}
                  {offerStarter && <button type="button" aria-haspopup="dialog" disabled={creating}
                    className="inline-flex min-h-11 items-center gap-2 text-sm font-medium hover:underline underline-offset-4"
                    onClick={() => openStarter(spaceId, 'home')}>
                    <BookOpen size={16} aria-hidden /> Preview starter pages
                  </button>}
                </div>
              </> : <>
                <h2 className="text-2xl font-semibold tracking-tight">{importReady ? 'Create a learning path' : pathsEnabled ? 'No assignments yet' : 'Explore your notebooks'}</h2>
                {importReady && <p className="mt-2 max-w-sm text-sm leading-relaxed text-set-dim">
                  Preview lessons and questions from your files or try the library handover example.
                </p>}
                <Link className="set-btn-primary mt-5 inline-flex min-h-11 items-center gap-3"
                  to={base + (importReady ? '/paths?import' : pathsEnabled ? '/paths' : '/notebooks')}>
                  {importReady ? 'Import training' : pathsEnabled ? 'Browse paths' : 'Open notebooks'} <ArrowRight size={16} aria-hidden />
                </Link>
              </>}
            </Landscape>
          </section>
        )}
        <div className="grid min-w-0 gap-8 lg:grid-cols-[minmax(0,1.9fr)_minmax(16rem,1fr)] xl:gap-12">
          <div className="min-w-0 space-y-7">
            <RecentWork history={history} base={base} scene={!hasLearning && !waiting && !incomplete ? scenery.scene : undefined}/>
            {practice && <PracticeLink spaceId={spaceId} practice={practice} />}
            {!!started.length && <section className="mt-7 first:mt-0">
              <h2 className="border-b border-set-border pb-2 text-lg font-semibold">Continue learning</h2>
              <div className="divide-y divide-set-border">
                {started.slice(0,3).map(path => <AssignmentLink key={path.id} spaceId={spaceId} path={path} />)}
              </div>
              {started.length > 3 && <Link className="inline-flex min-h-11 items-center gap-2 text-sm" to={base + '/tasks'}>
                View all paths in progress <ArrowRight size={15} aria-hidden />
              </Link>}
            </section>}
            <PinnedWatches pins={agentPreview.pins} base={base} artwork={scenery.scene !== 'off'} ago={ago}/>
            {!!taskItems.length && (
              <section className="mt-7">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-set-border">
                  <h2 className="text-lg font-semibold">Open tasks</h2>
                  {checklistBelow && taskBrief.button}
                  <Link to={base + '/tasks'} className="inline-flex min-h-11 items-center gap-2 text-sm text-set-dim hover:underline">
                    Manage in My Tasks <ArrowRight size={15} aria-hidden />
                  </Link>
                </div>
                {taskItems.slice(0, 5).map(t => (
                  <Link key={t.pageId + '-' + t.index} to={pageTaskUrl(spaceId, t)}
                    className="flex min-h-12 items-center gap-3 border-b border-set-border py-3 text-sm hover:underline">
                    <Square size={14} aria-hidden className="shrink-0 text-set-dim" />
                    <span className="min-w-0 flex-1 break-words">{t.text}</span>
                    <span className="max-w-[40%] truncate text-xs text-set-dim">{t.pageTitle}</span>
                  </Link>
                ))}
              </section>
            )}
            <AgentMailbox preview={agentPreview} base={base} artwork={scenery.scene !== 'off'} ago={ago}/>
            <BriefCard spaceId={spaceId} canWrite={canWrite} brief={daily && { ...daily, next: suggestions }} />
            {firstPage && <Checklist spaceId={spaceId} role={space?.role} />}
            {!pagesFirst && !firstPage && (!returning || recentPages.length > 0) && recent}
          </div>
          <div className="min-w-0 space-y-5">
            <nav aria-label="Workspace shortcuts">
              <h2 className="mb-2 text-lg font-semibold">Workspace</h2>
              <div className="grid gap-x-5 sm:grid-cols-2 lg:grid-cols-1">
                {[
                  { Icon: FileText, label: 'Pages', count: pageCount, path: '/pages' },
                  { Icon: BookOpen, label: 'Notebooks', count: notebookCount, path: '/notebooks' },
                  { Icon: Database, label: 'Databases', count: catalog.databaseCount, path: '/databases' },
                  ...(pathsEnabled ? [{ Icon: Route, label: 'Learning Paths', path: '/paths' }] : []),
                  { Icon: Activity, label: 'Activity', path: '/activity' },
                  hasAgentWork(space)
                    ? { Icon: Send, label: 'Assign to agent', path: agentTaskPath }
                    : { Icon: Plug, label: 'Connections', path: '/settings?tab=mcp' },
                ].map(({ Icon, label, count, path }) => (
                  <Link key={path} to={base + path} className="group flex min-h-11 items-center gap-3 border-t border-set-border text-sm font-medium hover:text-set-accent">
                    <Icon size={17} aria-hidden className="shrink-0 text-set-accent" /> {label}
                    <span className="ml-auto tabular-nums text-set-dim">{count ?? <ArrowRight aria-hidden size={15}
                      className="motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5" />}</span>
                  </Link>
                ))}
              </div>
              {importReady && (hasLearning || returning) && <Link className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-set-accent hover:underline" to={base + '/paths?import'}>
                Import training <ArrowRight size={15} aria-hidden />
              </Link>}
            </nav>
            {!firstPage && <Checklist spaceId={spaceId} role={space?.role} />}
          </div>
        </div>
        <div className="mt-7 flex flex-wrap items-baseline gap-2 [&>div]:mb-0">
          <Intelligence spaceId={spaceId} />
          {space && !space.cloud && <ConnectDevices spaceId={spaceId} workspace={space.name} />}
        </div>
        <details className="group mt-6 border-y border-set-border"
          onToggle={event => setActivityOpen(event.currentTarget.open)}>
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 font-semibold">
            Workspace activity
            <ChevronDown size={17} aria-hidden className="text-set-dim motion-safe:transition-transform group-open:rotate-180" />
          </summary>
          {activityOpen && <div className="space-y-5 pb-5 pt-2 text-sm">
            {(activity.loading || usage.loading) && <p role="status">Loading activity…</p>}
            {activity.error && <p role="alert">Couldn’t load workspace activity.{' '}
              <button type="button" className="min-h-11 underline" onClick={activity.reload}>Retry</button>
            </p>}
            {activity.data && <ActivityHistory heatmap={activity.data} />}
            {usage.error && <p role="alert">Couldn’t load agent tool usage.{' '}
              <button type="button" className="min-h-11 underline" onClick={usage.reload}>Retry</button>
            </p>}
            {!!usage.data?.perTool?.length && <table className="w-full table-fixed text-left tabular-nums">
              <caption className="pb-2 text-left font-semibold">Agent tool usage in the past 7 days</caption>
              <thead className="text-xs text-set-dim">
                <tr>
                  <th scope="col" className="py-2 font-medium">Tool</th>
                  <th scope="col" className="w-16 text-right font-medium">Calls</th>
                  <th scope="col" className="w-20 text-right font-medium">Success</th>
                </tr>
              </thead>
              <tbody>
                {usage.data.perTool.map(row => <tr key={row.tool} className="border-t border-set-border">
                  <th scope="row" className="py-2 font-normal [overflow-wrap:anywhere]"><code>{row.tool}</code></th>
                  <td className="text-right">{row.calls}</td>
                  <td className="text-right">{row.success_rate}%</td>
                </tr>)}
              </tbody>
            </table>}
          </div>}
        </details>
      </div>
    </PullToRefresh>
  );
}
