import { useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowLeft, ArrowRight, CheckCircle2, ChevronDown, ChevronUp, CircleAlert, RefreshCw } from 'lucide-react';
import {
  alignmentApi, checkSummary, materialKey, materialLabels as kinds, type Alignment, type CheckStats, type CurrentProcedure,
} from '../lib/alignment';
import { editionUrl, pathUrl } from '../lib/learningPaths';
import { useApiResource } from '../lib/useApiResource';
import AlignmentReview, { MaterialLink } from './AlignmentReview';
import { ProcedureReport } from './ProcedureTasks';

const sections = {
  procedures: 'Procedures', pending: 'Pending decisions', materials: 'Paused materials', conflicts: 'Conflicts',
};
type Section = keyof typeof sections;
const keys = Object.keys(sections) as Section[];
const action = 'inline-flex min-h-11 items-center gap-1.5 font-medium underline underline-offset-4';
const rowStyle = 'flex flex-wrap items-center justify-between gap-x-5 py-4';
const procedureUrl = (space: string, path: string) => pathUrl(space) + '?procedure=' + path;
const sectionUrl = (space: string, section: Section) => pathUrl(space) + '?alignment' +
  (section === 'procedures' ? '' : '=' + section);

export default function AlignmentOverview({ spaceId, owner }: { spaceId: string; owner: boolean }) {
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  const section = keys.find(k => k === params.get('alignment')) ?? 'procedures';
  const target = section === 'materials' ? params.get('review') : null;
  const { data, loading, error, reload } = useApiResource<Alignment>(alignmentApi(spaceId));
  const title = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => { title.current?.focus(); }, [section]);
  const canApprove = owner && !!data?.canApprove;
  const hold = target && canApprove && data?.materials.find(m => materialKey(m) === target);
  return <div className="set-view text-sm leading-relaxed text-set-text [overflow-wrap:anywhere]">
    {hold && !error && !loading ? <AlignmentReview key={target} spaceId={spaceId} hold={hold}
      source={data?.procedures.find(p => p.releaseId === hold.releaseId)?.title ?? 'Procedure review'} /> : <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-x-3">
        <Link className={action} to={pathUrl(spaceId)}><ArrowLeft size={16} aria-hidden />Learning Paths</Link>
        <button type="button" className="set-btn-ghost inline-flex min-h-11 items-center gap-2" disabled={loading} onClick={reload}>
          <RefreshCw size={15} aria-hidden />Refresh
        </button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 ref={title} tabIndex={-1} className="set-display text-4xl focus:outline-none sm:text-[2.625rem]">Alignment overview</h1>
        {canApprove && <Link className="set-btn min-h-11" to={pathUrl(spaceId) + '?alignment=groups'}>Manage groups</Link>}
      </div>
      {loading ? <p role="status" className="mt-5">Checking approved procedures…</p>
        : error || !data ? <p role="alert" className="mt-5">Could not load procedures. Check your access and try again.{' '}
          <button type="button" className={action} onClick={reload}>Retry</button></p>
        : <>
          <nav aria-label="Alignment sections" className="mt-5 grid grid-cols-2 gap-x-3 border-b border-set-border sm:flex sm:flex-wrap sm:gap-x-6">
            {keys.map(key => <Link key={key} to={sectionUrl(spaceId, key)} aria-current={section === key ? 'page' : undefined}
              className="inline-flex min-h-12 items-center gap-2 border-b-2 border-transparent py-1 font-medium text-set-dim hover:text-set-text aria-[current=page]:border-set-accent aria-[current=page]:text-set-text">
              {sections[key]}<span className="tabular-nums">{data[key].length}{key === 'conflicts' && data.truncated ? '+' : ''}</span>
            </Link>)}
          </nav>
          {data.truncated && <p role="status" className="mt-4 border-l-2 border-set-warn pl-3">
            Partial comparison. Other conflicts may exist.
          </p>}
          {target && <p role="alert" className="mt-4">This review is unavailable. Check the current list below.</p>}
          <Directory key={section} section={section} data={data} spaceId={spaceId} canApprove={canApprove} />
        </>}
    </>}
  </div>;
}

function Directory({ section, data, spaceId, canApprove }: {
  section: Section; data: Alignment; spaceId: string; canApprove: boolean;
}) {
  const [query, setQuery] = useState('');
  const term = query.trim().toLowerCase();
  const matches = (...fields: string[]) => !term || fields.some(text => text.toLowerCase().includes(term));
  const byRelease = new Map(data.procedures.map(p => [p.releaseId, p]));
  const byPath = new Map(data.procedures.map(p => [p.pathId, p]));
  const procedures = data.procedures.filter(row => matches(row.title));
  const pending = data.pending.filter(row => matches(row.title, row.author));
  const materials = data.materials.filter(m => matches(m.title, m.reason, kinds[m.kind], byRelease.get(m.releaseId)?.title ?? ''));
  const conflicts = data.conflicts.filter(c => matches(c.title, c.otherTitle, c.reason));
  const empty = !{ procedures, pending, materials, conflicts }[section].length;
  const filter = useRef<HTMLInputElement>(null);
  const labels = {
    procedures: <>No approved procedures yet. <Link className={action} to={pathUrl(spaceId)}>Open Learning Paths</Link>
      <span className="block text-set-dim">Choose a path with 1–40 lessons, then select Prepare update.</span></>,
    pending: canApprove ? 'No decisions waiting for review.' : 'No pending proposals.',
    materials: 'No paused materials to review.',
    conflicts: 'No conflicts found in the procedures compared.',
  };
  return <section aria-label={sections[section]} className="mt-3">
    <h2 className="sr-only">{sections[section]}</h2>
    {!!data[section].length && <div className="mb-2 flex flex-wrap items-start justify-between gap-x-5 gap-y-2">
      {section === 'procedures' && <details className="min-w-0 max-w-prose">
        <summary className="cursor-pointer py-3 font-medium">How scores work</summary>
        <p className="pb-2 text-set-dim">Scores use the first submission for the current approval.
          Participation counts learners whose check has opened.</p>
      </details>}
      {section === 'pending' && <p className="text-set-dim">
        {canApprove ? 'Check the wording, affected materials and audience before approval.' : 'An owner decides each proposal.'}</p>}
      {section === 'materials' && <p className="max-w-prose text-set-dim">
        {canApprove ? 'Review each item for every procedure that paused it.' : 'Only an owner can restore paused materials.'}</p>}
      {section === 'conflicts' && <p className="max-w-prose text-set-dim">Compare approved wording and exceptions before proposing a change.</p>}
      {data[section].length > 5 && <input ref={filter} type="search" className="set-input min-h-11 sm:max-w-64 max-md:text-base"
        placeholder={'Filter ' + sections[section].toLowerCase()} aria-label={'Filter ' + sections[section].toLowerCase()}
        value={query} onChange={e => setQuery(e.target.value)} />}
    </div>}
    {empty ? <p role="status" className="border-y border-set-border py-6">
      {term ? <>No matches.{' '}<button type="button" className={action} onClick={() => { setQuery(''); filter.current?.focus(); }}>Clear filter</button></>
        : labels[section]}
    </p> : section === 'procedures' ? <>
      <div aria-hidden className={columns + ' hidden border-b border-set-border py-3 font-medium text-set-dim xl:grid'}>
        <span>Approved text</span><span>Acknowledged</span><span>First decisions</span><span>Day seven</span><span>Agent guidance</span>
      </div>
      {procedures.map(row => <Procedure key={row.releaseId} row={row} spaceId={spaceId} />)}
      <p className="mt-4 max-w-prose text-set-dim">“Available” includes approved text in guidance for authorized agents. This status doesn’t verify retrieval, answers or external caches.</p>
    </> : <ul className="divide-y divide-set-border border-y border-set-border">
      {section === 'pending' && pending.map(row => <li key={row.id} className={rowStyle}>
        <div className="min-w-0 flex-1 basis-64">
          <h3 className="text-base font-semibold">{row.title}</h3>
          <p className="text-set-dim">Submitted by {row.author}</p>
        </div>
        <Link className={action} to={procedureUrl(spaceId, row.pathId)}>
          {canApprove ? 'Review proposal' : 'View proposal'}<span className="sr-only"> for {row.title}</span><ArrowRight size={15} aria-hidden />
        </Link>
      </li>)}
      {section === 'materials' && materials.map(m => {
        const source = byRelease.get(m.releaseId);
        return <li key={materialKey(m)} className={rowStyle}>
          <div className="min-w-0 flex-1 basis-64">
            <h3 className="text-base font-semibold">{m.title}</h3>
            <p className="text-set-dim">{kinds[m.kind]} · {m.reason}</p>
            <Link className="inline-flex min-h-11 items-center underline underline-offset-4" to={procedureUrl(spaceId, m.pathId)}>
              {source?.title || 'Open source procedure'}
            </Link>
          </div>
          <div className="flex flex-wrap items-center gap-x-4">
            <MaterialLink spaceId={spaceId} hold={m} />
            {canApprove && <Link className="set-btn inline-flex min-h-11 items-center"
              to={sectionUrl(spaceId, section) + '&review=' + encodeURIComponent(materialKey(m))}>
              Review<span className="sr-only"> {m.title} for {source?.title}</span>
            </Link>}
          </div>
        </li>;
      })}
      {section === 'conflicts' && conflicts.map(pair => <li className="py-4" key={pair.pathId + pair.otherPathId}>
        <p className="mb-2 text-set-dim">{pair.reason}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          {[pair.pathId, pair.otherPathId].map((id, i) => {
            const row = byPath.get(id);
            return <div key={id} className="min-w-0 border-l-2 border-set-border pl-3">
              <h3 className="text-base font-semibold">{i ? pair.otherTitle : pair.title}</h3>
              <div className="flex flex-wrap gap-x-4">
                {row && <Link className={action} to={editionUrl(spaceId, id, row.editionId)}>Approved edition</Link>}
                <Link className={action} to={procedureUrl(spaceId, id)}>Review procedure</Link>
              </div>
            </div>;
          })}
        </div>
      </li>)}
    </ul>}
  </section>;
}

const columns = 'gap-x-5 gap-y-3 xl:grid-cols-[1.7fr_repeat(4,minmax(0,1fr))]';
const label = 'mb-1 font-medium text-set-dim xl:sr-only';

function Procedure({ row, spaceId }: { row: CurrentProcedure; spaceId: string }) {
  const [show, setShow] = useState(false);
  return <article className="border-b border-set-border py-5 tabular-nums" aria-label={row.title}>
    <div className={columns + ' grid grid-cols-2'}>
      <header className="col-span-2 min-w-0 xl:col-span-1">
        <h3><Link className="text-base font-semibold underline underline-offset-4" to={editionUrl(spaceId, row.pathId, row.editionId)}>
          {row.title}
        </Link></h3>
        <p className="mt-1 text-set-dim">{(row.lessonCount ?? 1)>1 && <>{row.lessonCount} lessons · </>}Approved <time dateTime={row.approvedAt}>{new Date(row.approvedAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}</time></p>
        {row.onboardViewers && <p className="text-set-dim">Includes new viewers</p>}
      </header>
      <div className="min-w-0">
        <p className={label}>Acknowledged</p>
        {row.assigned ? <Measure text={`${row.acknowledged} of ${row.assigned}`} n={row.acknowledged} total={row.assigned} />
          : <p className="text-set-dim">Unassigned</p>}
      </div>
      <Decisions row={row} title="First decisions" stats={row.immediate} />
      <Decisions row={row} title="Day seven" stats={row.delayed} />
      <div className="min-w-0">
        <p className={label}>Agent guidance</p>
        <p className="flex items-center gap-1.5 font-medium">{row.agentReady
          ? <><CheckCircle2 className="shrink-0 text-set-ok" size={16} aria-hidden />Available</>
          : <><CircleAlert className="shrink-0 text-set-warn" size={16} aria-hidden />Withheld</>}</p>
        {row.workingCopy && <Link className="inline-flex min-h-11 items-center text-set-warn underline underline-offset-4"
          to={`/app/space/${spaceId}/page/${row.pageId}`}>Live edit differs</Link>}
      </div>
    </div>
    <div className="mt-2 flex flex-wrap items-center gap-x-5">
      <Link className="set-btn min-h-11" to={sectionUrl(spaceId, 'procedures') + '&learners=' + row.releaseId}>
        Follow up<span className="sr-only"> on {row.title}</span> <ArrowRight size={15} aria-hidden />
      </Link>
      <Link className={action} to={procedureUrl(spaceId, row.pathId)}>Review procedure</Link>
      <button type="button" className="inline-flex min-h-11 items-center gap-1.5 font-medium" aria-expanded={show}
        onClick={() => setShow(v => !v)}>
        {show ? 'Hide report' : 'View report'}<span className="sr-only"> for {row.title}</span>{show ? <ChevronUp size={15} aria-hidden /> : <ChevronDown size={15} aria-hidden />}
      </button>
    </div>
    {show && <>
      <GuidanceCheck url={alignmentApi(spaceId) + '/' + row.releaseId + '/guidance'} />
      <ProcedureReport spaceId={spaceId} releaseId={row.releaseId} />
    </>}
  </article>;
}

function GuidanceCheck({ url }: { url: string }) {
  const { data, error, loading, reload } = useApiResource<{ byTitle: boolean; byId: boolean }>(url);
  return <section aria-label="Agent lookup check" className="mt-3 border-l-2 border-set-border pl-3">
    <p className="font-semibold">Agent lookup check</p>
    <p aria-live="polite">{loading ? 'Checking approved text and link…'
      : error || !data ? 'Could not check this release. Refresh the overview if the procedure changed.'
        : data.byTitle && data.byId ? 'Title and ID both returned the approved text and edition link.'
          : !data.byId ? 'The page ID did not return the approved edition. Check whether the page is withheld.'
            : 'Only the ID returned the approved edition. Check for duplicate titles.'}</p>
    <p className="text-set-dim">Checks the shared page reader used by agents. Individual access and generated answers can differ.</p>
    <button type="button" disabled={loading} onClick={reload} className={action}>Check again</button>
  </section>;
}

function Measure({ text, n, total }: { text: string; n: number; total: number }) {
  return <>
    <p className="font-semibold">{text}</p>
    <div aria-hidden className="my-2 h-1.5 max-w-36 overflow-hidden rounded-full bg-set-border">
      <div className="h-full rounded-full bg-set-accent" style={{ width: 100 * n / total + '%' }} />
    </div>
  </>;
}

function Decisions({ row, stats, title }: { row: CurrentProcedure; stats: CheckStats; title: string }) {
  const text = checkSummary(row, stats);
  return <div className="min-w-0">
    <p className={label}>{title}</p>
    {stats.total > 0 ? <Measure text={text} n={stats.correct} total={stats.total} /> : <p className="text-set-dim">{text}</p>}
    {stats.eligible > 0 && <p className="text-set-dim">{stats.submitted} of {stats.eligible} submitted</p>}
    {stats.missed > 0 && <p className="text-set-warn">{stats.missed} missed</p>}
  </div>;
}
