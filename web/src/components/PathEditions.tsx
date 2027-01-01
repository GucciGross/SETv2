import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowLeft, BookOpen, Check, ChevronDown, ChevronRight, Download } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { assignmentUrl } from '../lib/learningPaths';
import type { Lesson, PracticeSummary } from '../lib/trainingImport';
import PracticeTransfer from './PracticeTransfer';
import LearningMilestone from './LearningMilestone';
import { useApp } from '../stores/app';
import { useApiResource } from '../lib/useApiResource';
import { approvedUrl, focusReaderTarget, useSourceReturn, type SourceReturn } from '../lib/sourceReturn';
import { lessonBody } from './TrainingPreview';
import EditionAssignment from './EditionAssignment';

type Props = { spaceId: string; pathId: string; canManage: boolean; onWorkChanged: () => void; currentId?: string | null };
type Snapshot = { title: string; description: string; lessons: (Lesson & { pageId: string })[] };
type Metadata = { id: string; number: number; publishedAt: string };
type Receipt = { index: number; completedAt: string };
type Edition = Metadata & { snapshot: Snapshot; receipts: Receipt[]; assignment?: { assignedAt: string } | null;
  currentAssignment?:{releaseId:string;assignedAt:string};
  procedureState?: 'current' | 'superseded' };
type Review = { snapshot: Snapshot; digest: string; latest: number | null; changed: number[];
  activities: { id: string; title: string }[]; current: boolean };

const action = 'set-btn-ghost inline-flex min-h-11 gap-1.5 items-center';
const date = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' });

export default function PathEditions(props: Props) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return <div className="mt-1 border-t border-set-border pt-1 text-sm">
    <button className={action} aria-controls={id} aria-expanded={open} onClick={() => setOpen(!open)}>
      <BookOpen size={15} aria-hidden /> Text editions
      {open ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
    </button>
    <div hidden={!open} id={id}>
      {open && <Editions key={props.pathId + props.canManage + props.currentId} {...props} />}
    </div>
  </div>;
}

function useEdition(url: string | null, onWorkChanged?: () => void) {
  const saved = useApiResource<{ edition: Edition; currentAssignment?: Edition['currentAssignment'] }>(url);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [lastReceipt, setLastReceipt] = useState<Receipt>();
  const [problem, setProblem] = useState('');
  // A frozen edition keeps its text, but approval can change its status while
  // this reader is open. Hide the old status until a refresh succeeds.
  const edition = saved.loading || saved.error || !saved.data ? undefined :
    { ...saved.data.edition, currentAssignment: saved.data.currentAssignment };
  const refresh = saved.reload;
  const managed = !!saved.data?.edition.procedureState;
  useEffect(() => {
    if (!url) return;
    function changed(event: Event) {
      const id = (event as CustomEvent).detail?.pathId;
      if (id && url?.includes('/courses/' + id + '/')) refresh();
    }
    window.addEventListener('set:remote-page-update', changed);
    if (managed) window.addEventListener('focus', refresh);
    return () => {
      window.removeEventListener('set:remote-page-update', changed);
      window.removeEventListener('focus', refresh);
    };
  }, [url, refresh, managed]);
  async function acknowledge(index: number) {
    if (!edition || saving || !url) return;
    setSaving(true);
    setProblem('');
    setMessage('');
    try {
      const { receipt } = await api.put<{ receipt: Receipt }>(url + '/receipts', { index });
      setLastReceipt(receipt);
      saved.update(({ edition: current }) => ({ edition: { ...current,
        receipts: [...current.receipts.filter(r => r.index !== receipt.index), receipt] } }));
      if (edition.assignment) onWorkChanged?.();
      setMessage(`Lesson ${index + 1} recorded for edition ${edition.number}.`);
    } catch { setProblem('Could not save your receipt. Try again.'); }
    finally { setSaving(false); }
  }
  const finished = edition?.assignment && !edition.procedureState && lastReceipt &&
    edition.receipts.includes(lastReceipt) && edition.receipts.length === edition.snapshot.lessons.length;
  return { saved, edition, saving, setSaving, message, setMessage, problem, setProblem, acknowledge, finished };
}

type AssignmentProps = { spaceId: string; pathId: string; editionId: string };

export function AssignedEdition({ spaceId, pathId, editionId }: AssignmentProps) {
  const url = `/v1/spaces/${encodeURIComponent(spaceId)}/courses/${encodeURIComponent(pathId)}/editions/${encodeURIComponent(editionId)}`;
  const origin = useSourceReturn(spaceId);
  const approved = origin?.source.approved;
  const from = !approved || (approved.pathId === pathId && approved.editionId === editionId) ? origin : undefined;
  return <div className="set-view">
    <Link className={action} to={from?.to ?? `/app/space/${spaceId}/tasks`}>
      <ArrowLeft size={16} aria-hidden /> {from?.label ?? 'Back to My Tasks'}
    </Link>
    <AssignmentReader key={url} url={url} editionId={editionId} spaceId={spaceId} source={approved && from?.source} />
  </div>;
}

function ProcedureNotice({ edition, spaceId, standalone }: { edition: Edition; spaceId: string; standalone?: boolean }) {
  const historical = edition.procedureState === 'superseded';
  const assignment = edition.currentAssignment;
  return <p className={historical ? 'mt-3 border-l-2 border-set-warn pl-3 text-sm leading-relaxed'
    : 'mt-3 text-sm leading-relaxed'}>
    {historical ? 'Historical edition. This wording is no longer in effect.' : 'Current procedure.'}
    {(assignment || !standalone) && <> <Link className="font-medium underline underline-offset-4"
      to={assignment ? assignmentUrl(spaceId, assignment) : `/app/space/${spaceId}/tasks`}>
      {assignment ? 'Open current assignment' : 'Open My Tasks'}
    </Link></>}
  </p>;
}

function AssignmentReader({ url, editionId, spaceId, source }: {
  url: string; editionId: string; spaceId: string; source?: SourceReturn;
}) {
  const { saved, edition, saving, message, problem, acknowledge, finished } = useEdition(url);
  if (saved.loading) return <p role="status" className="mt-4">Loading edition…</p>;
  if (saved.error) return <p role="alert" className="mt-4" tabIndex={-1} ref={source && focusReaderTarget}>
    {saved.error instanceof ApiError && [401, 402, 403, 404].includes(saved.error.status)
      ? 'This edition is unavailable to this account.'
      : saved.error instanceof TypeError && !navigator.onLine ? 'You’re offline. Reconnect to check this edition.'
      : saved.error instanceof TypeError ? 'Can’t reach SET to check this edition.' : 'Could not check this edition.'}{' '}
    <button className={action + ' underline'} onClick={saved.reload}>Retry</button></p>;
  // Only the frozen snapshot identifies an occurrence. A citation or a
  // same-titled page must not select a lesson, even after a retry.
  const positions = source && edition ? edition.snapshot.lessons.flatMap((lesson, i) =>
    lesson.pageId === source.pageId ? [i] : []) : [];
  if (source?.approved && edition?.id === editionId) {
    if (edition.procedureState === 'superseded' ||
      (edition.currentAssignment && edition.currentAssignment.releaseId !== source.approved.releaseId))
      return <p role="alert" className="mt-4" tabIndex={-1} ref={focusReaderTarget}>
        {edition.procedureState === 'superseded' ? 'This edition is no longer current.' : 'This release was replaced.'}
        {' '}Check the source page.
      </p>;
    const index = source.approved.index;
    if (edition.procedureState !== 'current' || !positions.length || (index !== undefined && !positions.includes(index)))
      return <p role="alert" className="mt-4" tabIndex={-1} ref={focusReaderTarget}>
        This lesson no longer matches the source page.
      </p>;
  }
  // Approved guidance is workspace-readable. Historical assignment links
  // still require the caller's own assignment.
  if (edition?.id !== editionId || (!edition.assignment?.assignedAt && edition.procedureState !== 'current'))
    return <p role="alert" className="mt-4">This edition is not assigned to you.</p>;
  const reference = edition.procedureState === 'current' && !edition.currentAssignment;
  return <div className="mt-4 max-w-prose">
    <p className="text-sm text-set-dim">Edition {edition.number}
      {reference && <> · Current procedure.</>}
      {edition.currentAssignment ? <> · Assigned {date(edition.currentAssignment.assignedAt)}</> :
        !edition.procedureState && edition.assignment?.assignedAt && <> · Assigned {date(edition.assignment.assignedAt)}</>}</p>
    {edition.procedureState ? !reference && <ProcedureNotice standalone edition={edition} spaceId={spaceId} /> :
      <p role="status" className="mt-2 font-medium tabular-nums">{edition.receipts.length} of {edition.snapshot.lessons.length} lessons acknowledged</p>}
    {problem && <p role="alert" className="mt-3 text-set-err">{problem}</p>}
    {message && <p role="status" className="mt-3 text-set-ok">{message}</p>}
    <LessonText standalone snapshot={edition.snapshot} edition={edition} source={source} positions={positions}
      saving={saving} acknowledge={acknowledge} />
    {finished && <LearningMilestone kind="edition" spaceId={spaceId} finishedId={editionId} message="You acknowledged every lesson in this edition!"/>}
  </div>;
}

function Editions({ spaceId, pathId, canManage, onWorkChanged,currentId }: Props) {
  const member=useApp(state=>state.spaces.find(s=>s.id===spaceId));
  const author=member?.role==='owner' || member?.role==='editor' ||
    (member?.permissions?.includes('training') && member.permissions.includes('h5p'));
  const [practice,setPractice]=useState<{id:string;summary:PracticeSummary}>();
  const base = '/v1/spaces/' + spaceId + '/courses/' + pathId;
  const [before, setBefore] = useState<number>();
  const [choice, setChoice] = useState<string>();
  const list = useApiResource<{ editions: Metadata[]; next: number | null }>(base + '/editions' + (before ? '?before=' + before : ''));
  const options = list.data?.editions;
  const selected = choice ?? (!before ? currentId : undefined) ?? options?.[0]?.id ?? (options && canManage ? 'review' : undefined);
  const review = useApiResource<Review>(selected === 'review' ? base + '/review' : null);
  const { saved, edition, saving, setSaving, message, setMessage, problem, setProblem, acknowledge, finished } =
    useEdition(selected && selected !== 'review' ? base + '/editions/' + selected : null, onWorkChanged);
  // Saving an assignment reloads the edition. Preserve the roster's local
  // confirmation while the reader waits for a fresh authority decision.
  const roster = !saved.error && saved.data?.edition;
  const snapshot = edition?.snapshot ?? review.data?.snapshot;
  const error = list.error || review.error || saved.error;
  const loading = list.loading || review.loading || saved.loading;
  const select = (value?: string) => { setProblem(''); setMessage(''); setChoice(value); };

  async function exportCourse(mode:'lessons'|'review'|'author'='lessons') {
    if (!edition || saving) return;
    setSaving(true);
    setProblem('');
    setMessage('Preparing course files…');
    try {
      const endpoint=`/spaces/${spaceId}/training/paths/${pathId}/editions/${edition.id}/package`;
      if (mode==='review') {
        const summary=await api.get<PracticeSummary>(endpoint+'?version=2');
        setPractice({id:edition.id,summary});
        setMessage('');
        return;
      }
      const response = await api.raw(endpoint+(mode==='author'?'?version=2&review='+practice?.summary.review:''));
      if (!response.ok) {
        const details = await response.json().catch(() => null);
        throw new ApiError(response.status, details?.error ?? 'Could not export this edition.');
      }
      saveFile(await response.blob(), 'edition-' + edition.number + (mode==='author'?'-practice.zip':'.zip'));
      setPractice(undefined);
      setMessage('Course downloaded. Open Import training in the destination workspace to review it.');
    } catch (error) {
      setPractice(undefined);
      setMessage('');
      setProblem(error instanceof ApiError ? error.message : 'Could not download the course. Try again.');
    } finally { setSaving(false); }
  }

  async function publish() {
    if (!review.data || saving) return;
    setSaving(true);
    setProblem('');
    try {
      const result = await api.post<{ edition: Metadata }>(base + '/editions', { digest: review.data.digest });
      setBefore(undefined);
      list.reload();
      select(result.edition.id);
      setMessage(`Edition ${result.edition.number} is available to your workspace.`);
    } catch (e) {
      setProblem(e instanceof ApiError && e.status === 409 ? e.message : 'Could not confirm publication. Refresh before retrying.');
    } finally { setSaving(false); }
  }

  return <div className="pb-4 pt-2">
    {options && <div className="flex flex-wrap items-center gap-2">
      <select className="set-input min-h-11 w-full max-w-full text-base sm:w-auto" aria-label="Text edition"
        value={selected} disabled={saving} onChange={event => select(event.target.value)}>
        {canManage && <option value="review">Review current lessons</option>}
        {currentId && !options.some(e=>e.id===currentId) && <option value={currentId}>Current approved edition</option>}
        {options.map(e => <option key={e.id} value={e.id}>Edition {e.number} · {date(e.publishedAt)}{e.id===currentId?' · Current':''}</option>)}
      </select>
      {canManage && selected !== 'review' && <button className={action} disabled={saving} onClick={() => select('review')}>Review changes</button>}
      {before && <button className={action} disabled={saving} onClick={() => { setBefore(undefined); select(); }}>Newest</button>}
      {list.data?.next && <button className={action} disabled={saving} onClick={() => { setBefore(list.data!.next!); select(); }}>Older editions</button>}
      {edition && <button className="set-btn inline-flex min-h-11 items-center gap-1.5" disabled={saving} onClick={()=>exportCourse()}>
        <Download size={15} aria-hidden /> Export course</button>}
      {edition && author && <button type="button" className={action} disabled={saving} onClick={()=>exportCourse('review')}>
        <Download size={15} aria-hidden/> Include practice drafts</button>}
      {edition && <button className={action} onClick={() => download(edition)}><Download size={15} aria-hidden /> Export text</button>}
      {edition?.snapshot.lessons.some(l=>l.content) && <button className={action} onClick={() => download(edition,true)}
        title="Includes formatting and workspace file references. Media files stay in the workspace.">
        <Download size={15} aria-hidden /> Export formatted copy</button>}
    </div>}
    {edition && <p className="mt-2 max-w-prose text-xs text-set-dim">The course ZIP includes formatted lessons and workspace media.
      External media stays linked. Exercises are available in the separate author ZIP.</p>}
    {edition && author && practice?.id===edition.id && <PracticeTransfer key={practice.summary.review}
      exporting summary={practice.summary} busy={saving} onCancel={()=>setPractice(undefined)} onConfirm={()=>exportCourse('author')}/>}
    {loading && <p role="status" className="py-3">Loading lessons…</p>}
    {(problem || error) && <div role="alert" className="mt-2">
      {problem || (error instanceof ApiError ? error.message : 'Could not load this edition.')}
      <button className={action + ' underline'} onClick={() => {
        setProblem(''); list.reload(); review.reload(); saved.reload();
      }}>Refresh</button>
    </div>}
    {message && <p className="mt-2 text-set-ok" role="status">{message}</p>}
    {review.data && <div className="mt-4 max-w-prose space-y-2 leading-relaxed">
      <p>Publish a fixed copy of these lessons for workspace members. You can assign that edition separately from the live path. Activities stay separate.</p>
      {review.data.current ? <p className="text-set-ok">Matches edition {review.data.latest}.</p> :
        review.data.latest && <p>{review.data.changed.length
          ? `${review.data.changed.length === 1 ? 'Lesson' : 'Lessons'} ${review.data.changed.map(i => i + 1).join(', ')} changed since edition ${review.data.latest}.`
          : 'The title or description changed.'}</p>}
      {!!review.data.activities.length && <p>Check related activities before assigning this path. {review.data.activities.map(a => a.title).join(', ')}</p>}
    </div>}
    {canManage && roster && !roster.procedureState && <EditionAssignment key={'assign-' + roster.id} spaceId={spaceId} number={roster.number}
      url={base + '/editions/' + roster.id + '/assignments'} onAssigned={() => { onWorkChanged(); saved.reload(); }} />}
    {edition && (edition.procedureState ? <ProcedureNotice edition={edition} spaceId={spaceId} /> : <p className="mt-3 max-w-prose leading-relaxed text-set-dim">
      Acknowledgements count only for this edition. Your live path progress and practice schedule stay separate.
    </p>)}
    {snapshot && <LessonText key={selected} snapshot={snapshot} edition={edition} saving={saving} acknowledge={acknowledge} />}
    {finished && <LearningMilestone kind="edition" spaceId={spaceId} finishedId={selected} message="You acknowledged every lesson in this edition!"/>}
    {review.data && !review.data.current && <button className="set-btn-primary mt-4 min-h-11" disabled={saving || loading || !!problem || !!error}
      onClick={() => void publish()}>{saving ? 'Publishing…' : 'Publish text to workspace'}</button>}
  </div>;
}

function LessonText({ snapshot, edition, saving, acknowledge, standalone, source, positions = [] }: {
  snapshot: Snapshot; edition?: Edition; saving: boolean; acknowledge: (index: number) => Promise<void>; standalone?: boolean;
  source?: SourceReturn; positions?: number[];
}) {
  const Title = standalone ? 'h1' : 'h3';
  const Heading = standalone ? 'h2' : 'h4';
  const approved = source?.approved;
  const url = source && approvedUrl(source);
  const { key } = useLocation();
  const selected = approved?.index ?? (positions.length === 1 ? positions[0] : undefined);
  const chooser = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    const target = heading.current ?? chooser.current;
    if (target && (document.activeElement === document.body || chooser.current?.contains(document.activeElement))) {
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: selected ? 'start' : 'nearest' });
    }
  }, [selected, key]);
  const position = (index: number) => 'Lesson ' + (index + 1) + ' of ' + snapshot.lessons.length;
  const at = (index: number) => ({ fromSource: { ...source, approved: { ...approved, index } } });
  return <article className="mt-5 max-w-prose break-words">
      <Title className={standalone ? 'set-display text-4xl' : 'set-display text-2xl'}>{snapshot.title}</Title>
      {snapshot.description && <p className="mt-2 whitespace-pre-line leading-relaxed text-set-dim">{snapshot.description}</p>}
      {url && positions.length > 1 && <nav aria-label="Lessons from this page" ref={chooser} tabIndex={-1}
        className="mt-4 flex scroll-mt-4 flex-wrap items-center gap-x-4 text-sm">
        <span className="text-set-dim">Choose a lesson</span>
        {positions.map(i => <Link key={i} replace to={url} state={at(i)}
          aria-current={selected === i ? 'step' : undefined}
          className="inline-flex min-h-11 items-center font-medium text-set-accent underline underline-offset-4">
          {position(i)}
        </Link>)}
      </nav>}
      {snapshot.lessons.map((lesson, index) => {
        const receipt = edition?.receipts.find(r => r.index === index);
        return <section key={index} className="mt-5 border-t border-set-border pt-4">
          {selected === index && source ? <div className="flex flex-wrap items-center justify-between gap-x-4">
            <Heading tabIndex={-1} ref={heading} className="min-w-0 scroll-mt-4 text-base font-semibold">
              {position(index)} · {lesson.title}
            </Heading>
            {approved?.issueId && <Link className={action + ' text-sm text-set-accent'}
              to={'/app/space/' + source.space + '/work/' + approved.issueId} state={at(index)}>
              Open issue in Work <ChevronRight size={16} aria-hidden />
            </Link>}
          </div> : (snapshot.lessons.length > 1 || lesson.title.trim() !== snapshot.title.trim()) &&
            <Heading className="text-base font-semibold">{index + 1}. {lesson.title}</Heading>}
          {lesson.note && <p className="mt-2 whitespace-pre-line text-set-dim">{lesson.note}</p>}
          <div className="prose-set my-3 min-w-0 text-base leading-relaxed">{lessonBody(lesson.markdown,lesson.content)}</div>
          {!edition && <details>
            <summary className="min-h-11 cursor-pointer py-3 text-set-dim">View Markdown</summary>
            <pre className="whitespace-pre-wrap pb-3 text-sm">{lesson.markdown}</pre>
          </details>}
          {lesson.recall && <details className="mb-2">
            <summary className="min-h-11 cursor-pointer py-3 font-medium">{lesson.recall.question}</summary>
            <p className="whitespace-pre-line pb-3">{lesson.recall.answer}</p>
          </details>}
          {edition && (receipt ? <p className="flex min-h-11 items-center gap-2 text-set-ok">
            {edition.procedureState ? <span className="text-set-dim">Edition receipt · {date(receipt.completedAt)}. See My Tasks for release progress.</span>
              : <><Check aria-hidden size={16} /> Acknowledged {date(receipt.completedAt)}</>}
          </p> : !edition.procedureState && <button className="set-btn min-h-11" disabled={saving} onClick={() => void acknowledge(index)}>
            Acknowledge lesson {index + 1}
          </button>)}
        </section>;
      })}
    </article>;
}

function download({ snapshot, number }: Edition, formatted = false) {
  const { title, description, lessons } = snapshot;
  const course = { title, description, lessons: lessons.map(({ title, markdown, note, recall, content }) =>
    ({ title, markdown, note, recall, ...(formatted && {content}) })) };
  const format = formatted ? 'set-course-rich/1' : 'set-course-text/1';
  const file = new Blob([JSON.stringify({ format, course }, null, 2)], { type: 'application/json' });
  saveFile(file, 'edition-' + number + (formatted ? '-formatted' : '') + '.json');
}

function saveFile(file: Blob, filename: string) {
  const anchor = document.createElement('a');
  anchor.href = URL.createObjectURL(file);
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
}
