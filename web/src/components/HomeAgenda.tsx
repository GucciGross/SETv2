import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, CalendarClock, CheckCircle2, Clock3 } from 'lucide-react';
import { type AgendaItem, type homeAgenda } from '../lib/homeAgenda';
import LessonIllustration from './LessonIllustration';

type Agenda = ReturnType<typeof homeAgenda>;

function Time({ item }: { item: AgendaItem }) {
  return item.when && item.timeLabel
    ? <time dateTime={item.when} className={item.late ? 'font-semibold text-set-err' : 'text-set-dim'}>{item.timeLabel}</time>
    : null;
}

function Focus({ item, waiting }: { item: AgendaItem; waiting: boolean }) {
  const Icon = waiting ? CalendarClock : Clock3;
  return <section aria-label={waiting ? 'Next scheduled check' : 'Next required task'}
    className="flex min-w-0 items-center justify-between gap-4 rounded-2xl border border-set-accent/25 bg-set-accent/[.055] p-5 sm:p-7">
    <div className="min-w-0 flex-1">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        <span className="inline-flex items-center gap-2 font-semibold text-set-accent">
          <Icon size={17} aria-hidden className="shrink-0" />{waiting ? 'Coming up' : 'Required'} · {item.kind}
        </span>
        <Time item={item} />
      </div>
      <h2 className="mt-4 text-2xl font-semibold leading-tight tracking-tight sm:text-[1.7rem]">{item.title}</h2>
      <div className="mb-5 mt-2 flex max-w-md flex-wrap items-center gap-x-3 gap-y-1 text-sm leading-relaxed text-set-dim">
        {item.progress && <div aria-hidden className="h-1.5 min-w-16 max-w-32 flex-1 overflow-hidden rounded-full bg-set-text/10">
          <div className="h-full rounded-full bg-set-accent" style={{ width: 100 * item.progress[0] / item.progress[1] + '%' }} />
        </div>}
        <span>{item.detail}</span>
      </div>
      <Link className="set-btn-primary group inline-flex min-h-11 max-w-full items-center gap-3 py-2.5" to={item.url}>
        <span className="min-w-0 whitespace-normal">{item.action}</span>
        <ArrowRight aria-hidden className="shrink-0 motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5" size={17} />
      </Link>
    </div>
    <LessonIllustration />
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

export default function HomeAgenda({ agenda, spaceId }: { agenda: Agenda; spaceId: string }) {
  const navigate = useNavigate();
  const { required, upcoming, missed, finished, total } = agenda;
  const focus = required[0] ?? upcoming[0];
  if (!focus && !missed.length && !finished) return null;
  const later = upcoming.slice(required.length ? 0 : 1);
  const others = required.slice(1);
  const hasMore = !!(later.length || others.length || missed.length);
  // Give every kind of work one visible row, then fill up to three by urgency.
  const othersLimit = 3 - Number(!!later.length) - Number(!!missed.length);
  const laterLimit = 3 - Math.min(othersLimit,others.length) - Number(!!missed.length);
  const missedLimit = 3 - Math.min(othersLimit,others.length) - Math.min(laterLimit,later.length);
  return <div className={'mb-7 grid min-w-0 items-start gap-x-9 gap-y-5 [overflow-wrap:anywhere] ' +
    (hasMore ? 'lg:grid-cols-[minmax(0,1.9fr)_minmax(16rem,1fr)]' : '')}>
    {focus ? <Focus item={focus} waiting={!required.length} /> :
      <section className="flex items-start gap-3 border-t border-set-border py-5">
        {missed.length ? <CalendarClock className="mt-1 shrink-0 text-set-warn" aria-hidden size={20} /> :
          <CheckCircle2 className="mt-1 shrink-0 text-set-ok" aria-hidden size={20} />}
        <div>
          <h2 className="text-lg font-semibold">{missed.length ? 'No checks open right now' : 'Required work complete'}</h2>
          <p className="mt-1 text-sm text-set-dim">{missed.length ? 'Review the closed checks with your manager.'
            : 'Your completed assignments are in My Tasks.'}</p>
        </div>
      </section>}
    {hasMore && <div className="min-w-0 space-y-3">
      <Rows title="Also required" items={others} limit={othersLimit} />
      <Rows title="Coming up" items={later} limit={laterLimit} />
      <Rows title="Missed checks" items={missed} missed limit={missedLimit} />
    </div>}
    {(total > 4 || others.length + later.length + missed.length > 3) &&
      <button type="button" className="col-span-full inline-flex min-h-11 items-center justify-self-start gap-2 text-sm font-semibold underline underline-offset-4"
        onClick={() => navigate('/app/space/' + spaceId + '/tasks')}>{total > 1 ? 'View all ' + total + ' assignments' : 'View full schedule'} <ArrowRight size={16} aria-hidden /></button>}
  </div>;
}
