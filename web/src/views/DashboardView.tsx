import { useCallback, useEffect, useMemo, useState } from 'react';
import { PullToRefresh } from '../components/PullToRefresh';
import { Link, useParams, useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { dueInfo, lessonUrl, type Assignment } from '../lib/learningPaths';
import PracticeLink from '../components/PracticeLink';
import AssignmentLink from '../components/AssignmentLink';
import { useApp } from '../stores/app';
import Mascot, { DEFAULT_MASCOT, type MascotConfig } from '../components/Mascot';
// @ts-nocheck
import { AreaChart, Area, BarChart, Bar, XAxis, YAxis, Tooltip, Legend, DitherGradient, DitherAvatar, DitherHeatmap } from '../components/DitherChart';
import ErrorBoundary from '../components/ErrorBoundary';
import Checklist from '../components/onboarding/Checklist';
import {
  FileText, BookOpen, Database, ListTodo, ArrowRight, Sparkles, TrendingUp, ChevronDown, CloudSun, Zap, NotebookPen, History, Square, Flame,
} from 'lucide-react';

interface Suggestion {
  pageId: string;
  title: string;
  reason: string;
  pathId?: string;
  index?: number;
}

/** Today's brief strip: reviews due, amber pages, ranked next steps, recent builds. */
function BriefCard({ spaceId, canWrite }: { spaceId: string; canWrite: boolean }) {
  const navigate = useNavigate();
  const [brief, setBrief] = useState<any>(null);
  const [writing, setWriting] = useState(false);

  useEffect(() => {
    if (!spaceId) return;
    api.get(`/spaces/${spaceId}/brief`).then((r) => setBrief(r.brief)).catch(() => {});
  }, [spaceId]);

  if (!brief) return null;
  const empty = brief.reviews?.dueNow === 0 && !brief.decaying?.length && !brief.next?.length && !brief.builds?.length;
  if (empty) return null;

  const write = async () => {
    if (writing) return;
    setWriting(true);
    try {
      const r = await api.post(`/spaces/${spaceId}/brief/to-daily`);
      if (r?.pageId) navigate(`/app/space/${spaceId}/page/${r.pageId}`);
    } catch (e: any) {
      alert(e.message);
    } finally {
      setWriting(false);
    }
  };

  return (
    <div data-tour="brief" className="set-card p-4 mb-6">
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <CloudSun size={15} className="text-amber-300" />
        <span className="text-sm font-medium text-set-text">Today’s brief</span>
        <div className="flex flex-wrap items-center gap-1.5 ml-1">
          {brief.reviews?.dueNow > 0 && (
            <button
              className="rounded-full bg-amber-400/15 text-amber-300 px-2 py-0.5 text-[11px] hover:bg-amber-400/25"
              onClick={() => {
                const worst = brief.reviews.decks[0];
                if (worst) navigate(`/app/space/${spaceId}/notebook/${worst.notebookId ?? 'none'}/deck/${worst.id}`);
              }}
            >
              <Zap size={10} className="inline -mt-0.5 mr-1" />{brief.reviews.dueNow} cards due
            </button>
          )}
          {brief.decaying?.length > 0 && (
            <button className="rounded-full bg-amber-400/10 text-amber-200/80 px-2 py-0.5 text-[11px] hover:bg-amber-400/20" onClick={() => navigate(`/app/space/${spaceId}/graph`)}>
              {brief.decaying.length} going amber
            </button>
          )}
          {brief.builds?.length > 0 && (
            <span className="rounded-full bg-set-panel2 text-set-dim px-2 py-0.5 text-[11px]">
              {brief.builds.length} build{brief.builds.length > 1 ? 's' : ''} · latest {brief.builds[0].status}
            </span>
          )}
        </div>
        {canWrite && <button className="ml-auto set-btn min-h-10 text-xs flex items-center gap-1" onClick={write} disabled={writing}>
          <NotebookPen size={13} aria-hidden /> {writing ? 'Writing…' : 'Write to today’s note'}
        </button>}
      </div>
      {brief.next?.length > 0 && (
        <div className="space-y-1">
          {brief.next.slice(0, 3).map((n: Suggestion) => (
            <Link
              key={n.pathId ?? n.pageId}
              className="group flex min-h-11 items-center gap-2 rounded-md px-2 py-1.5 hover:bg-set-panel2"
              to={n.pathId && n.index != null
                ? lessonUrl(spaceId, n.pathId, n.pageId, n.index)
                : `/app/space/${spaceId}/page/${n.pageId}`}
            >
              <ArrowRight size={14} aria-hidden className="shrink-0 text-set-dim group-hover:text-set-accent" />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
                <span className="min-w-0 break-words text-sm text-set-text">{n.title}</span>
                <span className="min-w-0 break-words text-xs text-set-dim sm:max-w-[55%]">{n.reason}</span>
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

/** Space dashboard: the home view with dithered analytics, tasks, and quick actions. */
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
  const [stats, setStats] = useState<any>(null);
  const [tasks, setTasks] = useState<any>(null);
  const [activity, setActivity] = useState<any[]>([]);
  const [mcpStats, setMcpStats] = useState<any>(null);
  const [heatmap, setHeatmap] = useState<any>(null);
  const mascot: MascotConfig = (user as any)?.mascot ?? DEFAULT_MASCOT;
  const space = spaces.find((s) => s.id === spaceId);

  const load = useCallback(async () => {
    if (!spaceId) return;
    const [s, t, a, m, hm] = await Promise.all([
      api.post('/terminal/exec', { spaceId, command: 'stat' }).catch(() => null),
      api.get(`/spaces/${spaceId}/mytasks`).catch(() => null),
      api.get(`/spaces/${spaceId}/activity?limit=8`).catch(() => ({ activities: [] })),
      api.get(`/spaces/${spaceId}/mcp/stats`).catch(() => null),
      api.get(`/spaces/${spaceId}/activity/heatmap`).catch(() => null),
    ]);
    if (s?.output) {
      const match = s.output.match(/pages: (\d+)\s+notebooks: (\d+)\s+databases: (\d+)/);
      if (match) setStats({ pages: +match[1], notebooks: +match[2], databases: +match[3] });
    }
    setTasks(t);
    setActivity(a.activities ?? []);
    setMcpStats(m);
    setHeatmap(hm);
  }, [spaceId]);

  useEffect(() => {
    load();
  }, [load]);

  const taskItems: any[] = tasks?.tasks ?? [];
  const openTasks = taskItems.length;
  const assignedPaths = tasks?.paths?.length ?? 0;
  const overdue = (tasks?.paths ?? []).filter((p: Assignment) => p.due_date && dueInfo(p.due_date, p.done < p.total).overdue);

  // Jump back in: the pages you touched last, freshest first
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

  // build chart data from activity (last 7 days)
  const chartData = (() => {
    const days: any[] = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400000);
      const label = d.toLocaleDateString('en', { weekday: 'short' });
      const dayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
      const dayActs = activity.filter((a) => new Date(a.created_at).getTime() >= dayStart && new Date(a.created_at).getTime() < dayStart + 86400000);
      days.push({ day: label, events: dayActs.length, pages: dayActs.filter((a) => a.type === 'page_created').length });
    }
    return days;
  })();

  // mcp tool calls data
  const mcpData = (mcpStats?.perTool ?? []).slice(0, 8).map((t: any) => ({
    tool: t.tool.replace(/_/g, ' ').replace(/\b\w/g, (c: string) => c.toUpperCase()).slice(0, 14),
    calls: t.calls,
    success: t.success_rate,
  }));

  return (
    <PullToRefresh onRefresh={load}>
    <div className="p-4 sm:p-6 max-w-6xl mx-auto pb-24">
      <details data-tour="checklist" className="mb-4 group">
        <summary className="cursor-pointer list-none flex items-center gap-2 text-xs text-set-dim hover:text-set-text select-none">
          <span className="w-24 h-1.5 rounded-full bg-set-panel2 overflow-hidden inline-flex">
            <ChecklistProgress className="h-full bg-set-accent/70" />
          </span>
          <span>Getting started</span>
          <ChevronDown size={12} className="transition-transform group-open:rotate-180" />
        </summary>
        <div className="mt-2">
          <Checklist onRevealWelcome={() => {
            useApp.setState({ user: { ...(user as any), onboarding: { ...(user as any)?.onboarding, welcomed: false } } });
            window.dispatchEvent(new CustomEvent('set:open-welcome'));
          }} />
        </div>
      </details>

      <BriefCard spaceId={spaceId} canWrite={space?.role === 'owner' || space?.role === 'editor'} />

      {/* Hero greeting — the dither wash gives the canvas its brand texture */}
      <div className="relative overflow-hidden rounded-xl border border-set-border bg-set-panel mb-6 shadow-card">
        <DitherGradient from="blue" direction="up" opacity={0.1} cell={3} className="dither-mask-t" />
        <div className="relative flex flex-wrap items-center gap-x-4 gap-y-3 p-5">
          <Mascot config={mascot} mood={overdue.length > 0 ? 'thinking' : 'idle'} size={56} />
          <div className="min-w-0 flex-1 basis-52">
            <div className="set-mono set-mono-dim mb-1">
              {space ? space.name.toUpperCase() : 'WORKSPACE'} · {new Date().toLocaleDateString('en', { weekday: 'short', day: '2-digit', month: 'short' }).toUpperCase()}
            </div>
            <h1 className="text-2xl font-bold text-white">
              {new Date().getHours() < 12 ? 'Good morning' : new Date().getHours() < 18 ? 'Good afternoon' : 'Good evening'}, {user?.name?.split(' ')[0]}
            </h1>
            <p className="text-sm text-set-dim">
              {overdue.length > 0
                ? `${overdue.length} assignment${overdue.length > 1 ? 's' : ''} overdue — let's catch up.`
                : tasks?.practice?.due ? 'You have practice ready from your completed lessons.'
                : openTasks > 0
                  ? `${openTasks} open task${openTasks > 1 ? 's' : ''} across your workspace.`
                  : 'All clear. What would you like to work on?'}
            </p>
          </div>
          <button
            className="ml-auto set-btn flex items-center gap-1.5 text-xs shrink-0"
            onClick={() => navigate(`/app/space/${spaceId}/tasks`)}
          >
            <ListTodo size={14} /> My Tasks <ArrowRight size={12} />
          </button>
        </div>
      </div>

      {tasks?.practice && spaceId && <PracticeLink spaceId={spaceId} practice={tasks.practice} />}

      {/* Stat cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
        {[
          { icon: <FileText size={18} />, label: 'Pages', value: stats?.pages ?? '—', to: `/app/space/${spaceId}/pages` },
          { icon: <BookOpen size={18} />, label: 'Notebooks', value: stats?.notebooks ?? '—', to: `/app/space/${spaceId}/notebooks` },
          { icon: <Database size={18} />, label: 'Databases', value: stats?.databases ?? '—', to: `/app/space/${spaceId}/databases` },
          { icon: <ListTodo size={18} />, label: 'My Tasks', value: openTasks, to: `/app/space/${spaceId}/tasks` },
        ].map((card, i) => (
          <button
            key={card.label}
            className="group set-card p-4 text-left hover:border-set-accent/40 transition-all hover:-translate-y-0.5 hover:shadow-pop"
            onClick={() => navigate(card.to)}
          >
            <div className="flex items-center justify-between mb-2">
              <span className="text-set-dim group-hover:text-set-accent transition-colors">{card.icon}</span>
              <span className="set-mono set-mono-dim opacity-60">{String(i + 1).padStart(2, '0')}</span>
            </div>
            <div className="text-2xl font-bold text-white set-mono-num">{card.value}</div>
            <div className="set-mono set-mono-dim">{card.label}</div>
          </button>
        ))}
      </div>

      {/* Charts — every card must earn its place with data; no jargon empty states */}
      {chartData.some((d) => d.events > 0) && (
        <div className="set-card p-4 mb-6">
          <div className="flex items-center gap-2 mb-3">
            <TrendingUp size={15} className="text-blue-300" />
            <h3 className="set-mono set-mono-dim">Activity — last 7 days</h3>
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
            <Flame size={15} className="text-orange-300" />
            <h3 className="set-mono set-mono-dim">Streak — last 6 months</h3>
            <span className="ml-auto flex items-center gap-3 text-xs">
              <span className="text-white font-semibold inline-flex items-center gap-1">
                {heatmap.currentStreak > 0 ? (
                  <><Flame size={13} className="text-orange-300" /> {heatmap.currentStreak}-day streak</>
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
              <span>on fire</span>
            </div>
          </ErrorBoundary>
        </div>
      )}

      {mcpData.length > 0 && (
        <div className="set-card p-4 mb-6">
          <div className="flex items-center gap-2 mb-3">
            <Sparkles size={15} className="text-violet-300" />
            <h3 className="set-mono set-mono-dim">Agent tool usage</h3>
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

      {/* Bottom row: jump back in, open tasks — and assignments only when they exist */}
      {(() => {
        const cards = [
          <div className="set-card p-4" key="jump">
            <div className="flex items-center gap-2 mb-3">
              <History size={15} className="text-amber-300" />
              <h3 className="set-mono set-mono-dim">Jump back in</h3>
            </div>
            {recentPages.length === 0 && (
              <p className="text-sm text-set-dim">Create your first page and it will show up here.</p>
            )}
            {recentPages.map((p) => (
              <button
                key={p.id}
                className="w-full flex items-center gap-2 py-2 border-t border-set-border/30 first:border-t-0 text-sm text-left hover:bg-set-panel2/30 px-1 rounded"
                onClick={() => navigate(`/app/space/${spaceId}/page/${p.id}`)}
              >
                <span className="shrink-0">{p.icon ?? '📄'}</span>
                <span className="text-white truncate flex-1 min-w-0">{p.title || 'Untitled'}</span>
                <span className="text-[10px] text-set-dim shrink-0">{ago(p.updated_at)}</span>
              </button>
            ))}
            <button
              className="set-btn-ghost text-xs mt-2 w-full flex items-center justify-center gap-1"
              onClick={() => navigate(`/app/space/${spaceId}/pages`)}
            >
              All pages <ArrowRight size={11} />
            </button>
          </div>,
          ...(taskItems.length > 0 ? [
            <div className="set-card p-4" key="tasks">
              <div className="flex items-center gap-2 mb-3">
                <ListTodo size={15} className="text-green-300" />
                <h3 className="set-mono set-mono-dim">Open tasks</h3>
                <span className="ml-auto text-xs text-set-dim">{taskItems.length}</span>
              </div>
              {taskItems.slice(0, 5).map((t, i) => (
                <button
                  key={`${t.pageId}-${t.index}-${i}`}
                  className="w-full flex items-start gap-2 py-2 border-t border-set-border/30 first:border-t-0 text-sm text-left hover:bg-set-panel2/30 px-1 rounded"
                  onClick={() => navigate(`/app/space/${spaceId}/page/${t.pageId}`)}
                >
                  <Square size={13} className="mt-0.5 text-set-dim shrink-0" />
                  <span className="flex-1 min-w-0 truncate">
                    <span className="text-white">{t.text}</span>{' '}
                    <span className="text-set-dim">· {t.pageTitle}</span>
                  </span>
                </button>
              ))}
              <button
                className="set-btn-ghost text-xs mt-2 w-full flex items-center justify-center gap-1"
                onClick={() => navigate(`/app/space/${spaceId}/tasks`)}
              >
                My Tasks <ArrowRight size={11} />
              </button>
            </div>,
          ] : []),
          ...(assignedPaths > 0 ? [
            <div className="set-card p-4" key="assignments">
              <div className="flex items-center gap-2 mb-3">
                <ListTodo size={15} className="text-green-300" />
                <h3 className="set-mono set-mono-dim">My assignments</h3>
              </div>
              <div className="divide-y divide-set-border">
                {spaceId && tasks.paths.slice(0, 4).map((path: Assignment) => (
                  <AssignmentLink key={path.id} spaceId={spaceId} path={path} />
                ))}
              </div>
              {assignedPaths > 4 && <button className="set-btn-ghost text-xs w-full flex items-center justify-center gap-1 min-h-10"
                onClick={() => navigate(`/app/space/${spaceId}/tasks`)}>
                View all {assignedPaths} assignments <ArrowRight size={12} />
              </button>}
            </div>,
          ] : []),
        ];
        return <div className={`grid gap-4 ${cards.length > 1 ? 'lg:grid-cols-2' : ''}`}>{cards}</div>;
      })()}
    </div>
    </PullToRefresh>
  );
}


/** Slim progress fill for the collapsed onboarding checklist. */
function ChecklistProgress({ className }: { className?: string }) {
  const onboarding = (useApp.getState() as any)?.user?.onboarding;
  const steps = ['page', 'notebook', 'chat', 'surface'] as const;
  const done = steps.filter((k) => (onboarding ?? {})[k]).length;
  return <span className={className} style={{ width: `${(done / steps.length) * 100}%` }} />;
}
