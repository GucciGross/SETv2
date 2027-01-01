import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, ArrowUpRight, BookOpen, CheckCircle2, CircleDashed, RotateCcw } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { BotButton } from '../components/BotCustomizer';
import LearningReview from '../components/LearningReview';
import StudyWeek from '../components/StudyWeek';
import PracticeLink from '../components/PracticeLink';
import { useApp } from '../stores/app';
import { useApiResource } from '../lib/useApiResource';
import { assignmentUrl, practiceUrl, reviewPlanUrl, type TaskList } from '../lib/learningCalendar';
import { useProcedureSchedule, useScheduleRefresh } from '../lib/procedureSchedule';
import { chooseFocus } from '../lib/nextLearningTask';
import { homeAgenda } from '../lib/homeAgenda';
import { useOfferShortcut } from '../lib/homeShortcut';
import { masteryReason, type PageMastery } from '../lib/mastery';
import { groupTopics, topics, type StudyDay, type TopicStatus } from '../lib/learningProgress';

const action = 'inline-flex min-h-11 items-center gap-1.5 py-1 text-sm font-medium underline-offset-4 hover:underline';

export default function MyLearningView() {
  const { spaceId } = useParams();
  const userId = useApp(s => s.user?.id);
  const active = useApp(s => s.currentSpaceId === spaceId && s.spaces.some(space => space.id === spaceId));
  const paths = useApp(s => s.surfaces.paths);
  if (!active || !userId || !spaceId) return null;
  if (!paths) return <div className="set-view">Learning Paths is off in this workspace.{' '}
    <Link className={action} to={'/app/space/' + spaceId + '/tasks'}>Open My Tasks <ArrowRight size={15}/></Link>
  </div>;
  return <Learning key={spaceId + userId} spaceId={spaceId} userId={userId}/>;
}

function Retry({ label, retry }: { label: string; retry: () => void }) {
  return <p role="alert" className="flex flex-wrap items-center gap-3 text-sm">Couldn’t load {label}.
    <button type="button" className={action + ' underline'} onClick={retry}>Retry</button>
  </p>;
}

function Learning({ userId, spaceId }: { userId: string; spaceId: string }) {
  const base = '/app/space/' + spaceId, api = '/spaces/' + spaceId;
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const tasks = useApiResource<TaskList>(api + '/mytasks');
  const schedule = useProcedureSchedule(spaceId);
  const week = useApiResource<{ days: StudyDay[] }>(api + '/learning-week?zone=' + encodeURIComponent(zone));
  const evidence = useApiResource<{ mastery: Record<string, PageMastery> }>(api + '/mastery');
  useScheduleRefresh(tasks.reload);
  useScheduleRefresh(week.reload);
  useScheduleRefresh(evidence.reload);
  const practice = tasks.data?.practice;
  useEffect(() => {
    const tomorrow = new Date();
    tomorrow.setHours(24, 0, 0, 0);
    const due = practice?.nextDueAt ? Date.parse(practice.nextDueAt) : 0;
    const timer = window.setTimeout(() => {
      tasks.reload();
      week.reload();
      evidence.reload();
    }, Math.min(tomorrow.getTime(), due > Date.now() ? due : Infinity) - Date.now() + 500);
    return () => clearTimeout(timer);
  }, [practice?.nextDueAt, tasks.reload, evidence.reload, week.reload, week.data]);

  const failed = tasks.error || schedule.error;
  const ready = !failed && tasks.data && schedule.data;
  const agenda = homeAgenda(spaceId, tasks.data, schedule.data?.tasks);
  // Page tasks are shared checkboxes. Keep the recommendation personal here.
  const focus = ready && tasks.data ? chooseFocus(spaceId, { ...tasks.data, tasks: [] }, agenda) : null;
  useOfferShortcut(userId, spaceId, focus?.action, focus?.url);

  return <div className="set-view">
    <header className="mb-5 flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
      <h1 className="set-display text-4xl sm:text-[2.625rem]">My learning</h1>
      <div className="flex flex-wrap gap-x-5">
        <Link className={action} to={base + '/paths'}><BookOpen size={16} aria-hidden/>Learning Paths</Link>
        <Link className={action} to={base + '/tasks'}>My Tasks<ArrowUpRight size={15} aria-hidden/></Link>
      </div>
    </header>
    <div className="grid min-w-0 gap-6 border-y border-set-border py-5 lg:grid-cols-[1.4fr_1fr] lg:gap-10">
      <section className="flex min-w-0 flex-col justify-center [overflow-wrap:anywhere]" aria-label="Up next">
        {failed ? <Retry label="your assignments" retry={() => { tasks.reload(); schedule.reload(); }}/>
          : !ready ? <p role="status">Checking your schedule…</p>
          : <>
            <div className="flex items-center gap-3">
              <BotButton size={56} mood={focus?.late ? 'thinking' : undefined}/>
              <div className="text-sm">
                <h2 className="font-semibold">{focus ? 'Up next' : 'Your assignments'}</h2>
                <p className="text-set-dim">{agenda.total ? agenda.finished + ' of ' + agenda.total + ' assignments complete' : 'No assigned work'}</p>
              </div>
            </div>
            <h3 className="set-display mt-4 text-2xl sm:text-3xl">{focus?.title ?? (agenda.finished ? 'All caught up' : 'Choose a learning path')}</h3>
            {focus && <p className="mt-2 text-sm leading-relaxed text-set-dim">{focus.detail}
              {focus.timeLabel && <span className={focus.late ? 'text-set-err' : ''}> · {focus.timeLabel}</span>}
            </p>}
            {focus?.progress && focus.progress[1] > 0 && <div role="progressbar" className="mt-3 h-1.5 w-full max-w-sm overflow-hidden rounded-full bg-set-text/10"
              aria-label="Lesson progress" aria-valuenow={focus.progress[0]} aria-valuemin={0} aria-valuemax={focus.progress[1]}>
              <div className="h-full rounded-full bg-set-accent" style={{ width: 100 * focus.progress[0] / focus.progress[1] + '%' }}/>
            </div>}
            <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-1">
              <Link className="set-btn-primary inline-flex min-h-11 min-w-0 max-w-full items-center gap-2" to={focus?.url ?? base + '/paths'}>
                <span className="min-w-0">{focus?.action ?? 'Explore paths'}</span><ArrowRight size={16} className="shrink-0" aria-hidden/>
              </Link>
              {(!practice || focus?.source === 'practice') &&
                <Link className={action} to={reviewPlanUrl(spaceId)}>Review plan</Link>}
            </div>
          </>}
      </section>
      <section aria-label="Study activity" className="min-w-0 border-t border-set-border pt-4 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0">
        {week.error ? <Retry label="study activity" retry={week.reload}/>
          : week.data ? <StudyWeek userId={userId} spaceId={spaceId} days={week.data.days}/>
          : <p role="status">Loading study activity…</p>}
      </section>
    </div>
    {ready && practice && focus?.source !== 'practice' && <PracticeLink spaceId={spaceId} practice={practice}/>}
    {ready && tasks.data && <LearningReview space={spaceId} user={userId}
      list={tasks.data} procedures={ready.tasks} refreshing={tasks.loading || schedule.loading}/>}
    <section aria-labelledby="topic-heading" className="mt-7">
      <h2 id="topic-heading" className="text-xl font-semibold">Topic progress</h2>
      <p className="mt-1 text-sm leading-relaxed text-set-dim">Lesson completion alone doesn’t show mastery.</p>
      {evidence.error ? <Retry label="topic progress" retry={evidence.reload}/>
        : evidence.data ? <Topics spaceId={spaceId} mastery={evidence.data.mastery}/>
        : <p role="status" className="mt-4">Loading topics…</p>}
    </section>
  </div>;
}

const icons = { decaying: RotateCcw, learning: CircleDashed, mastered: CheckCircle2 };
const ink = { decaying: 'text-set-warn', learning: 'text-set-dim', mastered: 'text-set-ok' };

function Topics({ spaceId, mastery }: { spaceId: string; mastery: Record<string, PageMastery> }) {
  const pages = useApp(s => s.pages);
  const grouped = useMemo(() => groupTopics(pages, mastery), [pages, mastery]);
  const [filter, setFilter] = useState<'all' | TopicStatus>('all');
  const [limit, show] = useState(8);
  const all = [...grouped.decaying, ...grouped.learning, ...grouped.mastered];
  const visible = filter === 'all' ? all : grouped[filter];
  if (!all.length) return <p className="mt-4 text-sm">Topics appear after a lesson, quiz or flashcard review.</p>;
  const labels = { all: 'All', ...topics };
  return <>
    <div className="mt-3 flex flex-wrap gap-x-4 border-b border-set-border text-sm sm:gap-x-6" role="group" aria-label="Filter topics">
      {(Object.keys(labels) as (keyof typeof labels)[]).map(key => <button type="button" aria-pressed={filter === key}
        key={key} className={'-mb-px min-h-11 border-b-2 ' + (filter === key
          ? 'border-set-accent font-semibold' : 'border-transparent text-set-dim hover:text-set-text')}
        onClick={() => { setFilter(key); show(8); }}>{labels[key]} <span className="tabular-nums">{key === 'all' ? all.length : grouped[key].length}</span>
      </button>)}
    </div>
    {!visible.length && <p className="py-5 text-sm" role="status">No topics in this group yet.</p>}
    <ul className="divide-y divide-set-border">
      {visible.slice(0, limit).map(({ id, state, title, entry }) => {
        const Icon = icons[state];
        const procedure = entry.signals.procedure;
        const url = procedure?.assigned ? assignmentUrl(spaceId, procedure)
          : entry.source === 'practice' && entry.signals.practice.due ? practiceUrl(spaceId)
          : '/app/space/' + spaceId + '/page/' + encodeURIComponent(id);
        return <li key={id}>
          <Link to={url} className="group flex min-h-14 items-center gap-3 py-4 text-sm">
            <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <h3 className="font-semibold group-hover:underline">{title || 'Untitled page'}</h3>
                <span className={'inline-flex items-center gap-1.5 text-xs font-medium ' + ink[state]}>
                  <Icon size={14} aria-hidden/>{topics[state]}
                </span>
              </div>
              <p className="mt-1 leading-relaxed text-set-dim">{masteryReason(entry)}</p>
              {procedure?.assigned && <p className="mt-1 font-medium">Open assignment · Edition {procedure.number}</p>}
              {entry.source === 'practice' && !!entry.signals.practice.due && <p className="mt-1 font-medium">Open practice queue</p>}
            </div>
            <ArrowUpRight size={17} aria-hidden className="shrink-0 text-set-dim group-hover:text-set-text"/>
          </Link>
        </li>;
      })}
    </ul>
    {visible.length > limit && <button type="button" className={action} onClick={() => show(n => n + 8)}>Show more topics</button>}
  </>;
}
