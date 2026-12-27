import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, BookOpen, CalendarClock, CheckCircle2, Clock3, ListChecks, Repeat2, Target } from 'lucide-react';
import { type AgendaItem, type homeAgenda } from '../lib/homeAgenda';
import type { Focus } from '../lib/nextLearningTask';
import { challengeUrl, roundLimit } from '../lib/DailyRound';
import { reviewPlanUrl } from '../lib/learningCalendar';
import { Landscape, type HomeScene } from './scenery/Landscape';

type Agenda = ReturnType<typeof homeAgenda>;

function Time({ item }: { item: AgendaItem }) {
  return item.when && item.timeLabel
    ? <time dateTime={item.when} className={item.late ? 'font-semibold text-set-err' : 'text-set-dim'}>{item.timeLabel}</time>
    : null;
}

const categories = {
  required: ['Next required task', 'Required'],
  upcoming: ['Next scheduled check', 'Coming up'],
  blocked: ['Unavailable assignment', 'Required'],
  practice: ['Scheduled practice', ''],
  started: ['Continue learning', ''],
  page: ['Open checklist item', ''],
  missed: ['Check schedule', ''],
} as const;
const icons = { required: Clock3, upcoming: CalendarClock, blocked: CalendarClock, practice: Repeat2,
  started: BookOpen, page: ListChecks, missed: CalendarClock };

function Recommendation({ item, spaceId, due, scene, brief }: {
  scene: HomeScene; item: Focus; spaceId: string; due: number; brief?: ReactNode;
}) {
  const Icon = icons[item.source];
  const [label, tag] = categories[item.source];
  const count = Math.min(due, roundLimit);
  return <section aria-label={label} className="min-w-0">
    <Landscape scene={scene} progress={item.progress}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        <span className="inline-flex items-center gap-2 font-semibold text-set-accent">
          <Icon size={17} aria-hidden className="shrink-0" />{tag && tag + ' · '}{item.kind}
        </span>
        <Time item={item} />
      </div>
      <h2 className="mt-3 text-2xl font-semibold leading-[1.16] tracking-tight sm:text-[clamp(1.5rem,3cqi,2rem)]">{item.title}</h2>
      {item.destination && <p className="mt-1 text-base leading-snug"><bdi>{item.destination.title}</bdi></p>}
      <div className="mb-5 mt-2 flex w-full max-w-md flex-wrap items-center gap-x-3 gap-y-1 text-sm leading-relaxed text-set-dim">
        {item.progress && item.progress[1] > 1 && <div aria-hidden className="h-1.5 min-w-16 max-w-32 flex-1 overflow-hidden rounded-full bg-set-text/10">
          <div className="h-full rounded-full bg-set-accent" style={{ width: 100 * item.progress[0] / item.progress[1] + '%' }} />
        </div>}
        <span>{item.detail}</span>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
        {/* Keep the main action in the Tab order when WebKit skips ordinary links. */}
        <Link tabIndex={0} className="set-btn-primary group inline-flex min-h-11 max-w-full items-center gap-3 py-2.5" to={item.url}
          aria-label={item.destination ? item.action : undefined}>
          <span className="min-w-0 whitespace-normal">{item.destination?.verb ?? item.action}</span>
          <ArrowRight aria-hidden className="shrink-0 motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5" size={17} />
        </Link>
        {item.brief && brief}
        {item.source === 'practice' && <>
          <Link className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium hover:underline" to={challengeUrl(spaceId)}>
            <Target size={16} aria-hidden />Daily challenge · {count} {count === 1 ? 'question' : 'questions'}
          </Link>
          <Link className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4" to={reviewPlanUrl(spaceId)}>Review plan</Link>
        </>}
      </div>
    </Landscape>
  </section>;
}

function Rows({ title, items, limit, missed = false }: { title: string; items: AgendaItem[]; limit: number; missed?: boolean }) {
  if (!items.length) return null;
  return <section aria-label={title} className="min-w-0">
    <h2 className={'text-base font-semibold ' + (missed ? 'text-set-warn' : '')}>{title} ({items.length})</h2>
    <ul className="mt-1 divide-y divide-set-border">
      {items.slice(0,limit).map(item => <li key={item.id + item.detail}>
        <Link className="group flex min-h-11 items-center justify-between gap-2 py-3 text-sm" to={item.url}>
          <div className="min-w-0">
            <p className="font-semibold underline-offset-4 group-hover:underline">{item.title}</p>
            <p className="mt-0.5 text-set-dim">{missed ? item.detail : item.kind}</p>
            <Time item={item} />
            <span className="sr-only">{item.action}</span>
          </div>
          <ArrowRight size={16} aria-hidden className="shrink-0 text-set-dim group-hover:text-set-accent" />
        </Link>
      </li>)}
    </ul>
  </section>;
}

export default function HomeAgenda({ agenda, spaceId, focus, scene, due = 0, brief }: {
  agenda: Agenda; spaceId: string; scene: HomeScene; focus: Focus | null; due?: number; brief?: ReactNode;
}) {
  const navigate = useNavigate();
  const { required, upcoming, missed, finished, total } = agenda;
  if (!focus && !finished) return null;
  const later = upcoming.slice(focus?.source === 'upcoming' ? 1 : 0);
  const others = required.filter(item => !(['required', 'blocked'].includes(focus?.source ?? '') && item.id === focus?.id));
  const hasMore = !!(later.length || others.length || missed.length);
  // Give every kind of work one visible row, then fill up to three by urgency.
  const othersLimit = 3 - Number(!!later.length) - Number(!!missed.length);
  const laterLimit = 3 - Math.min(othersLimit,others.length) - Number(!!missed.length);
  const missedLimit = 3 - Math.min(othersLimit,others.length) - Math.min(laterLimit,later.length);
  return <div className={'mb-7 grid min-w-0 items-start gap-x-9 gap-y-5 [overflow-wrap:anywhere] ' +
    (hasMore ? 'lg:grid-cols-[minmax(0,1.9fr)_minmax(16rem,1fr)]' : '')}>
    {focus ? <Recommendation item={focus} spaceId={spaceId} due={due} scene={scene} brief={brief} /> :
      <section className="min-w-0">
        <Landscape scene={scene} progress={[1, 1]}>
          <CheckCircle2 className="mb-3 text-set-ok" aria-hidden size={24} />
          <h2 className="text-2xl font-semibold tracking-tight">Required work complete</h2>
          <Link tabIndex={0} to={`/app/space/${spaceId}/tasks`} className="mt-2 inline-flex min-h-11 items-center gap-2 text-sm font-medium text-set-accent hover:underline">
            View completed assignments <ArrowRight size={15} aria-hidden />
          </Link>
        </Landscape>
      </section>}
    {hasMore && <div className="min-w-0 space-y-3">
      <Rows title={focus?.source === 'required' ? 'Also required' : 'Required'} items={others} limit={othersLimit} />
      <Rows title="Coming up" items={later} limit={laterLimit} />
      <Rows title="Missed checks" items={missed} missed limit={missedLimit} />
    </div>}
    {(total > 4 || others.length + later.length + missed.length > 3) &&
      <button type="button" className="col-span-full inline-flex min-h-11 items-center justify-self-start gap-2 text-sm font-semibold underline underline-offset-4"
        onClick={() => navigate('/app/space/' + spaceId + '/tasks')}>{total > 1 ? 'View all ' + total + ' assignments' : 'View full schedule'} <ArrowRight size={16} aria-hidden /></button>}
  </div>;
}
