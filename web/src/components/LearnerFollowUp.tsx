import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Check, RefreshCw, Search, UserPlus } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { alignmentApi } from '../lib/alignment';
import { editionUrl, pathUrl } from '../lib/learningPaths';
import { filters, followUpGroups, needsReview, type Filter, type FollowUp, type Learner } from '../lib/learnerFollowUp';
import { checkLabels, localTime, useScheduleRefresh, type ProcedureCheck } from '../lib/procedureSchedule';
import { useApiResource } from '../lib/useApiResource';
import { confirmDialog } from './Confirm';

const link = 'inline-flex min-h-11 items-center gap-1.5 font-medium underline underline-offset-4';
const pageSize = 25;
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const deadline = (iso: string) => new Date(iso).toLocaleString(undefined, {
  month: 'short', day:'numeric', hour:'numeric', minute:'2-digit',
});

function Result({ check }: { check: ProcedureCheck }) {
  const { state, stage, submittedAt, opensAt, closesAt } = check;
  const when = state === 'done' ? submittedAt : state === 'upcoming' ? opensAt : closesAt;
  const label = state === 'done' ? (check.total ? check.correct + ' of ' + check.total + ' correct' : 'Completed')
    : state === 'missed' ? 'Missed' : state === 'open' ? 'Open' : 'Upcoming';
  return <div className="min-w-0">
    <dt className="text-xs text-set-dim lg:sr-only">{checkLabels[stage]}</dt>
    <dd>
      <span className={'font-medium ' + (state === 'missed' ? 'text-set-err' : needsReview(check) ? 'text-set-warn'
        : state === 'done' ? 'text-set-ok' : '')}>{label}</span>
      {when && <time dateTime={when} title={localTime(when)} className="mt-0.5 block text-xs text-set-dim">
        {state === 'open' ? 'Closes ' : state === 'upcoming' ? 'Opens ' : state === 'missed' ? 'Closed ' : ''}{deadline(when)}
      </time>}
    </dd>
  </div>;
}

function StatusList({ rows, assessed, total = 1 }: { rows: Learner[]; assessed: boolean; total?: number }) {
  const grid = 'grid gap-x-4 gap-y-3 ' + (assessed
    ? 'grid-cols-2 lg:grid-cols-[minmax(0,1.3fr)_repeat(4,minmax(0,1fr))]' : 'sm:grid-cols-2');
  return <div className="tabular-nums">
    <div aria-hidden className={grid + ' hidden border-b border-set-border pb-3 text-xs font-medium text-set-dim lg:grid'}>
      <span>Learner</span><span>Acknowledgement</span>
      {assessed && Object.values(checkLabels).map(label => <span key={label}>{label}</span>)}
    </div>
    <ul className="divide-y divide-set-border">
      {rows.map(m => <li key={m.userId} className="py-4">
        <dl className={grid}>
          <div className="col-span-full min-w-0 lg:col-span-1">
            <dt className="sr-only">Learner</dt>
            <dd>
              <strong className="text-base font-semibold lg:text-sm">{m.name}</strong>
              <time dateTime={m.assignedAt!} title={localTime(m.assignedAt!)} className="mt-0.5 block text-xs text-set-dim">
                Assigned {day(m.assignedAt!)}
              </time>
            </dd>
          </div>
          <div>
            <dt className="text-xs text-set-dim lg:sr-only">Acknowledgement</dt>
            <dd>{m.acknowledgedAt ? <>
              <span className="inline-flex items-center gap-1 font-medium text-set-ok"><Check size={14} aria-hidden />Acknowledged</span>
              <time dateTime={m.acknowledgedAt} title={localTime(m.acknowledgedAt)} className="mt-0.5 block text-xs text-set-dim">
                {deadline(m.acknowledgedAt)}
              </time>
            </> : <span className="font-medium text-set-warn">{total > 1
              ? (m.lessonsDone ?? 0)+' of '+total+' lessons' : 'Pending'}</span>}</dd>
          </div>
          {m.checks.map(c => <Result key={c.stage} check={c} />)}
        </dl>
      </li>)}
    </ul>
  </div>;
}

type Choice = { userId: string; version: string; name: string };
function Assign({ rows, choices, setChoices, endpoint, title, onDone, reload }: {
  rows: Learner[]; choices: Choice[]; setChoices: (choices: Choice[]) => void; endpoint: string;
  title: string; onDone: (message: string) => void; reload: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(false);
  const [issue, setIssue] = useState('');
  const selected = new Set(choices.map(m => m.userId));
  async function submit() {
    if (busy || !choices.length) return;
    const count = choices.length + (choices.length === 1 ? ' learner' : ' learners');
    if (!retry && !await confirmDialog({
      title: 'Assign to ' + count + '?', confirmLabel: 'Assign and notify',
      body: title + ' · ' + choices.slice(0,5).map(c => c.name).join(', ') +
        (choices.length > 5 ? ' and ' + (choices.length - 5) + ' more' : '') +
        '. Each new learner gets a notification and their own schedule starting now. Existing results and deadlines stay the same.',
    })) return;
    setBusy(true);
    setIssue('');
    try {
      const result = await api.post<{ added: number; unchanged: number }>(endpoint, {
        members: choices.map(({ userId, version }) => ({ userId, version })),
      });
      onDone(result.added === 0 ? 'Already assigned. No duplicate notifications were sent.'
        : 'Assigned to ' + result.added + (result.added === 1 ? ' new learner.' : ' new learners.') +
          (result.unchanged ? ' Already assigned · ' + result.unchanged : ''));
    } catch (error) {
      if (error instanceof ApiError && error.status < 500) {
        setIssue(error.message);
        setRetry(false);
        setChoices([]);
        reload();
      } else {
        setIssue('Couldn’t confirm the assignment. Retry to check the same selection.');
        setRetry(true);
      }
    } finally { setBusy(false); }
  }
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-set-dim">{choices.length} selected · Up to 100 at a time</p>
      <div className="flex flex-wrap items-center gap-3">
        {!!choices.length && <button type="button" disabled={busy} className={link}
          onClick={() => { setChoices([]); setIssue(''); setRetry(false); reload(); }}>Clear selection</button>}
        <button type="button" className="set-btn-primary min-h-11" disabled={!choices.length || busy} onClick={() => void submit()}>
          {busy ? 'Assigning…' : retry ? 'Retry assignment' : 'Review assignment'}
        </button>
      </div>
    </div>
    {issue && <p role="alert" className="text-set-err">{issue}</p>}
    {!!choices.length && <p className="max-h-24 overflow-auto">{choices.map(c => c.name).join(', ')}</p>}
    <fieldset disabled={busy || retry} className="min-w-0 divide-y divide-set-border border-t border-set-border">
      <legend className="sr-only">Choose members to assign</legend>
      {rows.map(m => <label key={m.userId} className="flex min-h-14 cursor-pointer items-center gap-3 py-2">
        <input type="checkbox" className="size-5 shrink-0 accent-set-accent" checked={selected.has(m.userId)}
          disabled={!selected.has(m.userId) && choices.length >= 100}
          onChange={e => setChoices(e.target.checked
            ? [...choices, { userId: m.userId, version: m.version!, name: m.name }]
            : choices.filter(c => c.userId !== m.userId))} />
        <span className="min-w-0 flex-1 font-medium">{m.name}</span>
        <span className="text-set-dim">{m.role}</span>
      </label>)}
    </fieldset>
  </div>;
}

export default function LearnerFollowUp({ spaceId, releaseId, owner }: { spaceId: string; releaseId: string; owner: boolean }) {
  const url = alignmentApi(spaceId) + '/' + releaseId + '/learners';
  const { data, error, loading, reload } = useApiResource<FollowUp>(url);
  useScheduleRefresh(reload, data?.learners, data?.serverTime);
  const title = useRef<HTMLHeadingElement>(null);
  const [filter, setFilter] = useState<Filter>('assigned');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [choices, setChoices] = useState<Choice[]>([]);
  const [notice, setNotice] = useState('');
  const [team, setTeam] = useState('');
  const canAssign = !!data?.canAssign;
  const canReport = data?.canReport !== false;
  const adding = canAssign && (filter === 'available' || !canReport);
  const active = adding ? 'available' : filter === 'available' ? 'assigned' : filter;
  const teams = data?.groups?.filter(g => adding ? g.assign : g.report) ?? [];
  const selected = teams.some(g => g.id === team) ? team : '';
  const groups = useMemo(() => followUpGroups((data?.learners ?? []).filter(
    row => !selected || row.groupIds?.includes(selected))), [data, selected]);
  useLayoutEffect(() => {
    const eligible = new Map(data?.learners.filter(m => m.version).map(m => [m.userId, m.version]));
    setChoices(prev => prev.filter(c => !error && eligible.get(c.userId) === c.version));
  }, [data, error]);
  const found = groups[active].filter(m => m.name.toLowerCase().includes(query.toLowerCase().trim()));
  const last = Math.max(0,Math.ceil(found.length / pageSize) - 1);
  const index = Math.min(page,last);
  const visible = found.slice(index * pageSize, (index + 1) * pageSize);
  const release = data?.release;
  function select(next: Filter) { setFilter(next); setPage(0); setQuery(''); setNotice(''); }
  useLayoutEffect(() => { title.current?.focus(); }, []);
  return <div className="set-view text-sm leading-relaxed [overflow-wrap:anywhere]">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Link className={link} to={pathUrl(spaceId) + '?alignment'}><ArrowLeft size={16} aria-hidden />Alignment overview</Link>
      <button type="button" className="set-btn-ghost inline-flex min-h-11 items-center gap-2" disabled={loading} onClick={reload}>
        <RefreshCw size={15} aria-hidden />Refresh
      </button>
    </div>
    <h1 className="set-display mt-5 text-3xl focus:outline-none sm:text-4xl" ref={title} tabIndex={-1}>Learner follow-up</h1>
    {error ? <p role="alert" className="mt-5">{error instanceof ApiError && error.status < 500 ? error.message :
      'Couldn’t load the current roster.'} <button className={link} onClick={reload}>Retry</button></p>
      : !data || !release ? <p role="status">Loading learners…</p> : <>
      <header className="mb-6 mt-3 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-xl font-semibold">{release.title}</h2>
          <p className="text-set-dim">
            <Link className="underline underline-offset-4" to={editionUrl(spaceId,release.pathId,release.editionId)}>Edition {release.number}</Link>
            {' · Approved '}{localTime(release.approvedAt)}
            {(release.lessonCount ?? 1) > 1 && <> · {release.lessonCount} lessons</>}
          </p>
        </div>
        {canAssign && canReport && <button type="button" className={adding ? 'set-btn min-h-11' : 'set-btn-primary inline-flex min-h-11 items-center gap-2'}
          onClick={() => select(adding ? 'assigned' : 'available')}>
          {!adding && <UserPlus size={16} aria-hidden />}{adding ? 'Back to assigned' : 'Assign learners'}
        </button>}
      </header>
      {notice && <p role="status" className="mb-4 font-medium text-set-ok">{notice}</p>}
      {!!teams.length && <label className="mb-4 flex flex-wrap items-center gap-2 font-medium">Group
        <select className="set-input min-h-11 max-w-full sm:max-w-xs" value={selected}
          onChange={e => { setTeam(e.target.value); setPage(0); setQuery(''); }}>
          <option value="">{owner ? 'All members' : 'All my groups'}</option>
          {teams.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select>
      </label>}
      {adding ? <p>{groups.available.length} eligible for this release. Choose active members who haven’t been assigned yet. Existing schedules stay in place.</p> :
        <div className="grid grid-cols-2 gap-x-2 border-y border-set-border sm:flex sm:flex-wrap sm:gap-x-5" role="group" aria-label="Filter learners">
          {(Object.keys(filters) as Filter[]).filter(k => k !== 'available' &&
            (release.assessed || !['open','review','missed'].includes(k))).map(k =>
            <button key={k} type="button" aria-label={filters[k] + ' ' + groups[k].length} aria-pressed={active === k} onClick={() => select(k)}
              className={'min-h-12 border-b-2 px-0.5 text-left font-medium ' + (active === k ?
                'border-set-accent text-set-accent' : 'border-transparent text-set-dim hover:text-set-text')}>
              {k === 'pending' ? <><span className="sm:hidden">Pending</span><span className="hidden sm:inline">{filters[k]}</span></>
                : filters[k]} <span className="ml-1 tabular-nums">{groups[k].length}</span>
            </button>)}
        </div>}
      <div className="my-5 flex flex-wrap items-center justify-between gap-3">
        <label className="relative w-full max-w-xs">
          <Search size={16} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-set-dim" />
          <input type="search" aria-label="Search learners" placeholder="Search by name" className="set-input min-h-11 w-full !pl-9"
            value={query} onChange={e => { setQuery(e.target.value); setPage(0); }} />
        </label>
        <p role="status" className="text-set-dim">{found.length} {found.length === 1 ? 'person' : 'people'} · {filters[active]}</p>
      </div>
      {adding ? <Assign rows={visible} choices={choices} setChoices={setChoices} endpoint={url} reload={reload}
        title={release.title} onDone={message => { setChoices([]); select('assigned'); setNotice(message); reload(); }} />
        : !!visible.length && <StatusList rows={visible} assessed={release.assessed} total={release.lessonCount} />}
      {!found.length && <p className="border-t border-set-border py-6 text-set-dim">
        {query ? 'No names match your search.' : adding ? 'All current members are assigned.' : filter === 'assigned'
          ? 'No active learners are assigned to this release.' : 'No learners match this filter.'}
      </p>}
      {last > 0 && <nav aria-label="Learner pages" className="mt-4 flex flex-wrap items-center justify-end gap-3">
        <button className="set-btn min-h-11" disabled={!index} onClick={() => setPage(index-1)}>Previous</button>
        Page {index+1} of {last+1}
        <button className="set-btn min-h-11" disabled={index===last} onClick={() => setPage(index+1)}>Next</button>
      </nav>}
      {!adding && <p className="mt-4 max-w-prose text-xs leading-relaxed text-set-dim">
        Only active members appear here. {release.assessed && 'Each check runs from assignment time. Needs review includes first or day-seven scores below 80%. A missed check has no score. '}
        {!canAssign && 'You have reporting access only.'}
      </p>}
    </>}
  </div>;
}
