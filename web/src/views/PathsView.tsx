import { useLayoutEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ArrowRight, BarChart3, CalendarPlus, Check, ClipboardList, Copy, Download, FileDiff, FileUp, Files, Loader2, Pencil, Plus, Puzzle, Search, Users } from 'lucide-react';
import LearnerFollowUp from '../components/LearnerFollowUp';
import { GroupFollowUp, ProcedureGroups } from '../components/ProcedureGroups';
import { useScheduleRefresh } from '../lib/procedureSchedule';
import { StudyLinks } from '../components/ProcedureStudy';
import AlignmentOverview from '../components/AlignmentOverview';
import H5PCollection from '../components/h5p/H5PCollection';
import type { TrainingPreview } from '../lib/trainingImport';
import { refresherTitle } from '../lib/sopChanges';
import TrainingDrafts from '../components/TrainingDrafts';
import type { SavedTrainingDraft } from '../lib/trainingDrafts';
import { GameReceipt, type GameResult } from '../components/h5p/TrainingGame';
import TrainingImport from '../components/TrainingImport';
import LessonMeter from '../components/LessonMeter';
import { PathMilestone } from '../components/LearningMilestone';
import PathAssignment from '../components/PathAssignment';
import { TeamReport } from '../components/TeamProgress';
import ProcedureUpdate from '../components/ProcedureUpdate';
import PathEditions, { AssignedEdition } from '../components/PathEditions';
import { EditionAssignments, type EditionAssignment } from '../components/EditionAssignmentLink';
import PathEditor, { type PathDraft } from '../components/PathEditor';
import { toast } from '../components/Toast';
import { api, ApiError } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';
import { canImportTraining, dueInfo, editionUrl, lessonUrl, nextLesson, pathUrl, practiceUrl, saveStep, type LearningPath, type PathSummary } from '../lib/learningPaths';
import { useApp } from '../stores/app';

async function download(spaceId: string, file: 'gradebook.csv' | 'assignments.ics') {
  try {
    const result = await api.raw(`/spaces/${spaceId}/${file}`);
    if (!result.ok) throw new Error();
    const link = document.createElement('a');
    link.href = URL.createObjectURL(await result.blob());
    link.download = file === 'gradebook.csv' ? file : 'set-assignments.ics';
    link.click();
    URL.revokeObjectURL(link.href);
  } catch {
    toast('Could not download the file. Try again.', 'error');
  }
}

export default function PathsView() {
  const { spaceId } = useParams();
  const userId = useApp(s => s.user?.id);
  const space = useApp(s => s.spaces.find(item => item.id === spaceId));
  const role = space?.role;
  const pathsEnabled = useApp(s => s.currentSpaceId === spaceId && s.surfaces.paths);
  const params = new URLSearchParams(useLocation().search);
  if (!spaceId || !userId) return null;
  // An assigned task must never fall through to the current live path, even
  // if its link is incomplete or its edition has left the first history page.
  if (params.has('edition')) {
    const pathId = params.get('path') ?? '', editionId = params.get('edition') ?? '';
    if (![pathId, editionId].every(id => /^[0-9a-f-]{36}$/.test(id))) {
      return <div className="set-view"><p role="alert">This assignment link is incomplete.</p>
        <Link className="inline-flex min-h-11 items-center underline" to={`/app/space/${spaceId}/tasks`}>Back to My Tasks</Link></div>;
    }
    return <AssignedEdition key={spaceId + userId} spaceId={spaceId} pathId={pathId} editionId={editionId} />;
  }
  if (params.has('alignment') && pathsEnabled && (role === 'owner' || role === 'editor' || space?.procedureManager)) {
    const release = params.get('learners');
    if (role === 'owner' && params.get('alignment') === 'groups')
      return <ProcedureGroups key={spaceId + userId} spaceId={spaceId} />;
    if (release && /^[0-9a-f-]{36}$/i.test(release)) return <LearnerFollowUp
      key={spaceId + userId + role + release} spaceId={spaceId} releaseId={release} owner={role === 'owner'} />;
    if (role === 'viewer') return <GroupFollowUp key={spaceId + userId} spaceId={spaceId} />;
    return <AlignmentOverview key={spaceId + userId + role + (params.get('review') ?? '')} spaceId={spaceId} owner={role === 'owner'} />;
  }
  return <PathList key={spaceId + userId} spaceId={spaceId} userId={userId} pathsEnabled={pathsEnabled} />;
}

function PathList({ spaceId, userId, pathsEnabled }: { spaceId: string; userId: string; pathsEnabled: boolean }) {
  const location = useLocation();
  const navigate = useNavigate();
  const pages = useApp(s => s.pages);
  const titles = useMemo(() => new Map(pages.map(p => [p.id, p.title || 'Untitled'])), [pages]);
  const space = useApp(s => s.spaces.find(item => item.id === spaceId));
  const role = space?.role;
  const builtIn = role === 'owner' || role === 'editor';
  const manager = space?.procedureManager;
  const grants = space?.permissions;
  const canManage = builtIn || !!grants?.includes('paths');
  const canAssign = grants?.includes('assign') ?? canManage;
  const canReport = grants?.includes('progress') ?? canManage;
  const canTrain = canImportTraining(space);
  const access = { builtIn, canManage, canAssign, canReport, canPublish: grants?.includes('editions') ?? canManage };
  const { data, loading, error, reload, update } = useApiResource<{ paths: PathSummary[]; editionAssignments?: EditionAssignment[] }>(`/spaces/${spaceId}/paths`);
  useScheduleRefresh(reload);
  const [editing, setEditing] = useState<string | null>(null);
  const [gameResult, setGameResult] = useState<GameResult & { pathId: string }>();
  const [panel, setPanel] = useState<{ id: string; view: AssignmentView } | null>(null);
  const [finishedPath, setFinishedPath] = useState<string>();
  const [mineOnly, setMineOnly] = useState(false);
  const [query, setQuery] = useState('');
  const paths = data?.paths ?? [];
  const assigning = panel && (panel.view === 'assign' ? canAssign : canReport) &&
    paths.some(p => p.id === panel.id && !p.procedure) ? panel : null;
  const mine = paths.filter(p => p.assignees.includes(userId));
  const pool = mineOnly ? mine : paths;
  const term = query.trim().toLowerCase();
  const matches = (text?: string | null) => text?.toLowerCase().includes(term);
  const editions = (data?.editionAssignments ?? []).filter(e =>
    !term || matches(e.title) || matches(e.nextPageTitle) || matches('Edition ' + e.number));
  const visible = !term ? pool : pool.filter(p =>
    matches(p.title) || matches(p.description) || p.items.some(item => matches(titles.get(item.pageId)) || matches(item.note)));
  const targetId = location.hash.slice(1);
  const hasTarget = !!targetId && paths.some(p => p.id === targetId);
  const draft = paths.find(p => p.id === editing);

  // Wait for the anchor to exist, including after navigating here from a
  // notification or creating a copy. Saving a step must not move focus.
  useLayoutEffect(() => {
    if (!hasTarget) return;
    setMineOnly(false);
    setQuery('');
    const frame = requestAnimationFrame(() => {
      const card = document.getElementById(`path-${targetId}`);
      if (card?.contains(document.activeElement)) return;
      card?.focus({ preventScroll: true });
      card?.scrollIntoView({ block: 'start' });
    });
    return () => cancelAnimationFrame(frame);
  }, [targetId, hasTarget, location.key]);

  const changePath = (id: string, patch: Partial<PathSummary>) => {
    update(current => ({ ...current, paths: current.paths.map(p => p.id === id ? { ...p, ...patch } : p) }));
  };

  const params = new URLSearchParams(location.search);
  const draftId = canTrain ? params.get('draft') : null;
  const compareId = canTrain && draftId === null ? params.get('compare') : null;
  const sourceId = canTrain && draftId === null ? compareId ?? params.get('revision') : null;
  const importing = canTrain && (params.has('import') || sourceId !== null || draftId !== null);
  // Only fetch a draft from a path the current workspace actually listed.
  const source = sourceId && paths.find(path => path.id === sourceId);
  const procedure = builtIn && paths.find(path => path.id === params.get('procedure'));
  const revision = useApiResource<TrainingPreview>(source ? '/paths/' + source.id + '/revision-preview' : null);
  const saved = useApiResource<{ draft: SavedTrainingDraft }>(
    draftId && data ? '/spaces/' + spaceId + '/training/drafts/' + encodeURIComponent(draftId) : null
  );
  const showCreated = (path: LearningPath) => {
    update(current => current.paths.some(p => p.id === path.id) ? current :
      { ...current, paths: [...current.paths, { ...path, done_indices: [], can_edit_steps: true }] });
    setMineOnly(false);
    navigate(pathUrl(spaceId, path.id), { replace: importing });
  };

  const save = async (values: PathDraft) => {
    if (draft) {
      await api.patch(`/paths/${draft.id}`, values);
      changePath(draft.id, values);
      navigate(pathUrl(spaceId, draft.id));
    } else {
      const { path } = await api.post<{ path: LearningPath }>(`/spaces/${spaceId}/paths`, values);
      showCreated(path);
    }
    setEditing(null);
  };

  if (procedure) return <ProcedureUpdate key={procedure.id + role} path={procedure} onActivated={reload} />;

  if (importing && data) {
    const request = draftId !== null ? saved : revision;
    const pending = draftId !== null ? !saved.data?.draft : sourceId !== null && !revision.data;
    const available = draftId !== null ? !!draftId : !!source;
    return <div className="set-view">
      {pending ? <>
        <Link to={pathUrl(spaceId, source ? source.id : undefined)} replace
          className="inline-flex min-h-11 items-center text-sm underline underline-offset-4">Back to Learning Paths</Link>
        {request.loading && available ? <p role="status">Preparing lessons…</p> : <div role="alert" className="mt-4 text-sm">
          {!available ? 'These lessons are unavailable in this workspace.'
            : request.error instanceof ApiError && request.error.status < 500 ? request.error.message
            : draftId ? 'Could not load the draft.' : compareId ? 'Could not load the current lessons.' : 'Could not prepare the revision.'}
          {available && <button type="button" className="ml-2 min-h-11 underline" onClick={request.reload}>Retry</button>}
        </div>}
      </> : <TrainingImport key={location.search} spaceId={spaceId} revision={revision.data} saved={saved.data?.draft}
        canMakeGame={builtIn || !!grants?.includes('h5p')}
        compare={compareId && source ? { name: source.title, title: refresherTitle(source.title, paths.map(p => p.title)) } : undefined}
        onSaved={id => {
          navigate(pathUrl(spaceId) + '?saved=' + id, { replace: true });
          toast('Private draft saved.', 'ok');
        }}
        onCancel={() => navigate(pathUrl(spaceId, source ? source.id : undefined), { replace: true })}
        onCreated={(path, result) => {
          setGameResult({ pathId: path.id, ...result });
          showCreated(path);
          setPanel(canAssign ? { id: path.id, view: 'assign' } : null);
          toast(canAssign ? 'Path created. You can assign it now or later.' : 'Path created.', 'ok');
          void useApp.getState().loadPages(spaceId).catch(() => toast('Refresh to load lesson titles.', 'error'));
        }} />}
    </div>;
  }

  return (
    <div className="set-view">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 sm:mb-8">
        <h1 className="set-display text-4xl sm:text-[2.625rem]">Learning Paths</h1>
        <div className="flex flex-wrap items-center gap-2">
          {(builtIn || manager) && pathsEnabled && <Link className="set-btn-ghost inline-flex min-h-11 items-center gap-1.5 aria-disabled:opacity-50"
            aria-disabled={!!editing || !!assigning} tabIndex={editing || assigning ? -1 : undefined}
            onClick={event => { if (editing || assigning) event.preventDefault(); }} to={pathUrl(spaceId) + '?alignment'}>
            <ClipboardList size={16} aria-hidden /> {builtIn ? 'Alignment overview' : 'Team follow-up'}
          </Link>}
          {!!mine.length && <button className="set-btn-ghost inline-flex min-h-11 items-center gap-1.5 text-sm"
            onClick={() => void download(spaceId, 'assignments.ics')} title="Download due dates as an .ics file">
            <CalendarPlus size={15} /> Calendar
          </button>}
          {(builtIn || grants?.includes('grading')) && <button className="set-btn-ghost inline-flex min-h-11 items-center gap-1.5" onClick={() => void download(spaceId, 'gradebook.csv')}>
              <Download size={15} /> Gradebook
            </button>}
            {canManage && <button className={`${canTrain ? 'set-btn' : 'set-btn-primary'} inline-flex min-h-11 items-center gap-1.5`}
              disabled={!data || !!editing || !!assigning} onClick={() => setEditing('new')}>
              <Plus size={16} /> New path
            </button>}
            {canTrain && <button id="import-training" className="set-btn-primary inline-flex min-h-11 items-center gap-1.5"
              disabled={!data || !!editing || !!assigning} onClick={() => navigate(pathUrl(spaceId) + '?import')}>
              <FileUp size={16} aria-hidden /> Import training
            </button>}
        </div>
      </div>
      {loading && !data && <p role="status" className="text-sm text-set-dim">Loading learning paths…</p>}
      {error && <p role="alert" className="mb-4 text-sm">
        {error instanceof ApiError && [403, 404].includes(error.status) ? 'Learning paths are unavailable in this workspace.' : 'Could not load learning paths.'}
        <button className="set-btn-ghost ml-2 underline" disabled={loading} onClick={reload}>Retry</button>
      </p>}
      {canTrain && data && <TrainingDrafts spaceId={spaceId} disabled={!!editing || !!assigning || loading}
        highlightId={params.get('saved') ?? undefined} />}
      {canManage && editing && <PathEditor key={editing} pages={pages} initial={draft} onSave={save} onCancel={() => setEditing(null)} />}
      {!!paths.length && <div role="group" aria-label="Filter paths" className="mb-5 flex flex-wrap items-end gap-x-6 gap-y-2 border-b border-set-border text-sm">
        {(paths.length > 1 || data?.editionAssignments?.length || query) && (
          <div className="relative w-full sm:order-1 sm:mb-2 sm:ml-auto sm:max-w-72">
            <Search size={16} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-set-dim" />
            <input type="search" value={query} onChange={e => setQuery(e.target.value)} disabled={!!editing || !!assigning}
              aria-label="Filter by path or lesson" placeholder="Filter by path or lesson"
              className="set-input min-h-11 !pl-10 max-md:text-base" />
          </div>
        )}
        {[false, true].map(mine => (
          <button key={String(mine)} aria-pressed={mineOnly === mine}
            className="group relative min-h-11 font-medium text-set-dim enabled:hover:text-set-text aria-pressed:text-set-text"
            onClick={() => setMineOnly(mine)} disabled={!!assigning || !!editing}>
            {mine ? 'Assigned to me' : 'All paths'}
            <span aria-hidden className="absolute inset-x-0 -bottom-px h-0.5 bg-set-accent [clip-path:inset(0_100%_0_0)] group-aria-pressed:[clip-path:inset(0)] motion-safe:group-hover:transition-[clip-path] ease-out" />
          </button>
        ))}
      </div>}
      {data && targetId && !hasTarget && <p role="status" className="mb-3 text-set-dim text-sm">This path is no longer available.</p>}
      {!!editions.length && <div className="mb-6">
        <EditionAssignments assignments={editions} spaceId={spaceId} limit={mineOnly ? undefined : 3} />
        {!!visible.length && <h2 className="mt-5 text-lg font-semibold">Live paths</h2>}
      </div>}
      {data && !visible.length && !editions.length && !editing && (
        <div className="border-b border-set-border py-7 sm:py-10">
          <p role="status" className="text-lg font-medium">{term ? 'No paths match this filter.'
            : mineOnly ? 'No paths assigned to you.' : 'No learning paths yet.'}</p>
          {term || mineOnly ? (
            <button type="button" className="mt-2 min-h-11 text-sm font-medium underline underline-offset-4"
              onClick={() => { setMineOnly(false); setQuery(''); }}>Clear filters</button>
          ) : <p className="mt-2 max-w-lg text-sm leading-relaxed text-set-dim">
            {canTrain && 'Use Import training to turn documents, slides or pasted text into lessons.'}
            {canTrain && canManage && ' '}
            {canManage && 'Choose New path to arrange pages in lesson order.'}
            {!canTrain && !canManage && 'When a trainer adds a path, you can start lessons and track your progress here.'}
          </p>}
        </div>
      )}
      <div className="space-y-4">
        {visible.map(path => (
          <PathCard key={path.id} path={path} gameResult={gameResult?.pathId === path.id ? gameResult : undefined} titles={titles} assigned={path.assignees.includes(userId)}
            access={access} busy={!!editing || !!assigning || loading} assigning={assigning?.id === path.id ? assigning.view : null}
            onAssign={view => setPanel(view && { id: path.id, view })} onEdit={() => setEditing(path.id)}
            justFinished={finishedPath === path.id}
            onChange={patch => {
              setFinishedPath(patch.done_indices?.length === path.items.length ? path.id : undefined);
              changePath(path.id, patch);
            }} onClone={showCreated} reload={reload} />
        ))}
      </div>
    </div>
  );
}

type AssignmentView = 'assign' | 'progress';

interface CardProps {
  justFinished: boolean;
  gameResult?: GameResult;
  path: PathSummary;
  titles: Map<string, string>;
  assigned: boolean;
  access: { builtIn: boolean; canManage: boolean; canAssign: boolean; canReport: boolean; canPublish: boolean };
  busy: boolean;
  assigning: AssignmentView | null;
  onAssign: (view: AssignmentView | null) => void;
  onEdit: () => void;
  onChange: (patch: Partial<PathSummary>) => void;
  onClone: (copy: LearningPath) => void;
  reload: () => void;
}

function PathCard({ path, justFinished, gameResult, titles, assigned, access, busy, assigning, onAssign, onEdit, onChange, onClone, reload }: CardProps) {
  const [saving, setSaving] = useState<number | 'clone' | null>(null);
  const [motion, setMotion] = useState(false);
  const [activitiesOpen, setActivitiesOpen] = useState(false);
  const [error, setError] = useState('');
  const { id, space_id: spaceId, items, due_date: due } = path;
  const { builtIn, canManage, canAssign, canReport, canPublish } = access;
  const done = new Set(path.done_indices);
  const next = nextLesson(items, done, titles);
  const date = due && dueInfo(due, assigned && done.size < items.length);
  const disabled = busy || saving !== null;
  function closeAssignment() {
    onAssign(null);
    document.getElementById('path-' + id)?.focus();
  }
  // A newly created path or an older API may have no visibility hint.
  const showActivities = path.has_activities !== false || !items.length;

  async function toggle(i: number, pointer: boolean) {
    if (disabled) return;
    setMotion(pointer);
    const nextDone = !done.has(i);
    setSaving(i);
    setError('');
    try {
      await saveStep(id, i, items[i].pageId, nextDone);
      const confirmed = new Set(done);
      if (nextDone) confirmed.add(i);
      else confirmed.delete(i);
      onChange({ done_indices: [...confirmed], can_edit_steps: false });
    } catch (reason) {
      setError(reason instanceof ApiError && reason.status === 409
        ? 'This lesson changed. Refresh the path before marking it complete.'
        : 'Could not confirm progress. Try again or refresh the path.');
    } finally { setSaving(null); }
  }

  async function clone() {
    if (disabled) return;
    setSaving('clone');
    setError('');
    try {
      const copy = await api.post<{ path: LearningPath }>(`/paths/${id}/clone`);
      onClone(copy.path);
    } catch {
      setError('Could not confirm the copy. Refresh before trying again.');
    } finally { setSaving(null); }
  }

  return (
    <section data-lesson-motion={motion} id={`path-${id}`} aria-labelledby={`title-${id}`} tabIndex={-1}
      className="set-card min-w-0 scroll-mt-5 p-4 sm:px-6 sm:py-5">
      <header className="flex flex-wrap gap-3 justify-between items-start">
        <div className="flex-1 min-w-[min(100%,12rem)]">
          <h2 id={`title-${id}`} className="break-words text-xl font-semibold leading-snug">{path.title}</h2>
          {path.procedure ? <p className="mt-2 text-sm text-set-dim">
            {path.procedure.editionId ? 'Approved procedure. Acknowledge assigned updates in My Tasks.'
              : 'Paused after a procedure change. Check My Tasks for current instructions.'}
          </p> : path.description && <p className="mt-1.5 max-w-prose whitespace-pre-line break-words text-sm leading-relaxed text-set-dim">{path.description}</p>}
          {!path.procedure && (assigned || date) && <div className="mt-1.5 flex gap-x-3 gap-y-1 flex-wrap text-xs text-set-dim">
            {assigned && <span>Assigned to you</span>}
            {date && <time dateTime={due || ''} className={date.overdue ? 'font-medium text-set-err' : ''}>{date.label}</time>}
          </div>}
        </div>
        {path.procedure?.editionId && <Link className="set-btn inline-flex min-h-11 items-center gap-2"
          to={editionUrl(spaceId, id, path.procedure.editionId)}>Read approved edition <ArrowRight size={15} /></Link>}
        {!path.procedure && next >= 0 && <Link className="set-btn inline-flex min-h-11 items-center gap-2"
          aria-label={`${done.size ? 'Resume' : 'Start'} ${titles.get(items[next].pageId)}`}
          to={lessonUrl(spaceId, id, items[next].pageId, next)}>
          {done.size ? 'Resume' : 'Start'} <ArrowRight size={15} />
        </Link>}
      </header>
      {path.procedure?.editionId && <StudyLinks spaceId={spaceId} study={path.procedure.study}/>}
      {!path.procedure && items.length > 0 && (
        <div className="my-4 flex items-center gap-4">
          <LessonMeter title={path.title} count={done.size} total={items.length} />
          <span role="status" className="inline-flex items-center gap-1.5 text-xs tabular-nums text-set-dim">
            {done.size === items.length && <Check size={16} aria-hidden className="set-lesson-check text-set-ok" />}
            {canReport && path.assignees.length > 0 && 'You · '}{done.size}/{items.length} complete
          </span>
        </div>
      )}
      {error && <p role="alert" className="text-sm mb-2">{error}
        <button type="button" className="set-btn-ghost underline" disabled={disabled} onClick={() => { setError(''); reload(); }}>Refresh</button>
      </p>}
      {canManage && gameResult && <GameReceipt spaceId={spaceId} {...gameResult} />}
      {!path.procedure && <ol className="set-path-steps border-t border-set-border">
        {items.map((item, i) => {
          const title = titles.get(item.pageId);
          const completed = done.has(i);
          return (
            <li key={i} className="flex items-start gap-1.5 text-sm sm:gap-3"
              data-next={i === next} data-connected={completed && (done.has(i + 1) || next === i + 1)}>
              <button type="button" className="grid size-11 shrink-0 place-items-center rounded-lg motion-safe:active:scale-95"
                disabled={disabled || !title} aria-busy={saving === i} aria-pressed={completed}
                aria-label={`Step ${i + 1} complete, ${title ?? 'Page unavailable'}`}
                onClick={event => void toggle(i, event.detail > 0)}>
                <span aria-hidden className="set-step-marker">
                  <span>{i + 1}</span>
                  <Check size={15} strokeWidth={2.5} />
                </span>
              </button>
              <div className="min-w-0 flex-1">
                {title ? <Link aria-current={i === next ? 'step' : undefined} className="group flex min-h-11 items-center justify-between gap-3 py-1 text-[0.9375rem] underline-offset-4 hover:underline aria-[current=step]:font-semibold"
                  to={lessonUrl(spaceId, id, item.pageId, i)}>
                    <span className="min-w-0 break-words">{title}</span>
                    {i === next && <ArrowRight size={16} aria-hidden
                      className="shrink-0 text-set-accent motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5" />}
                  </Link>
                  : <span className="flex min-h-11 items-center text-set-dim">Page unavailable</span>}
                {item.note && <p className="max-w-prose break-words pb-2 text-sm leading-relaxed text-set-dim">{item.note}</p>}
              </div>
              {saving === i && <span role="status" className="absolute left-0 top-1.5 z-[2] grid size-11 place-items-center">
                <span className="grid size-7 place-items-center rounded-full bg-set-panel text-set-accent">
                  <Loader2 size={18} aria-hidden className="motion-safe:animate-spin" />
                  <span className="sr-only">Saving…</span>
                </span>
              </span>}
            </li>
          );
        })}
      </ol>}
      {justFinished && !path.procedure && saving === null && !error && items.length === done.size &&
        <PathMilestone spaceId={spaceId} pathId={id} count={done.size}/>}
      {items.some((step, index) => step.recall && done.has(index)) &&
        <Link className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium hover:underline underline-offset-4"
          to={practiceUrl(spaceId, id)}>Practice this path <ArrowRight size={14} aria-hidden /></Link>}
      {assigning === 'progress' ? <TeamReport path={path} onClose={closeAssignment} /> : (canAssign || canReport) && (
        <div className="mt-1 flex flex-wrap items-center gap-1 border-t border-set-border pt-2 text-sm">
          {path.procedure ? path.procedure.releaseId && builtIn &&
            <Link className="set-btn-ghost inline-flex min-h-11 items-center gap-1.5"
              to={pathUrl(spaceId) + '?alignment&learners=' + path.procedure.releaseId}>
              <Users size={15} aria-hidden />Follow up
            </Link> : <>
            {canAssign && <button className="set-btn-ghost flex items-center gap-1.5 min-h-11" disabled={disabled}
              aria-expanded={assigning === 'assign'} onClick={() => onAssign('assign')}>
              <Users size={15} aria-hidden /> Assign{path.assignees.length ? ` (${path.assignees.length})` : ''}
            </button>}
            {canReport && (!canAssign || path.assignees.length > 0) && assigning !== 'assign' &&
              <button className="set-btn-ghost flex items-center gap-1.5 min-h-11" disabled={disabled}
                onClick={() => onAssign('progress')}>
                <BarChart3 size={15} aria-hidden /> Team progress{!canAssign && path.assignees.length ? ` (${path.assignees.length})` : ''}
              </button>}
          </>}
          {canManage && <>
          {path.procedure?.editionId !== null && items.length >= 1 && items.length <= 40 && builtIn && <Link
            className="set-btn-ghost flex items-center gap-1.5 min-h-11 aria-disabled:opacity-50"
            aria-disabled={disabled} tabIndex={disabled ? -1 : undefined}
            onClick={e => { if (disabled) e.preventDefault(); }}
            to={pathUrl(spaceId) + '?procedure=' + id}>
            <FileDiff size={15} aria-hidden /> {path.has_suggestions ? 'Review SOP suggestions' : 'Prepare update'}
          </Link>}
          {path.can_edit_steps && <button className="set-btn-ghost flex items-center gap-1.5 min-h-11" disabled={disabled} onClick={onEdit}>
            <Pencil size={14} /> Edit steps
          </button>}
          {!path.procedure && <button className="set-btn-ghost flex items-center gap-1.5 min-h-11" disabled={disabled} onClick={() => void clone()}>
            <Copy size={14} aria-hidden /> {saving === 'clone' ? 'Cloning…' : 'Clone with shared pages'}
          </button>}
          {!path.procedure && !!items.length && <Link
            className="set-btn-ghost flex items-center gap-1.5 min-h-11 aria-disabled:opacity-50"
            aria-disabled={disabled} tabIndex={disabled ? -1 : undefined}
            onClick={e => { if (disabled) e.preventDefault(); }}
            to={pathUrl(spaceId) + '?revision=' + id}>
            <Files size={14} aria-hidden /> New revision
          </Link>}
          {!path.procedure && !!items.length && <Link
            className="set-btn-ghost flex items-center gap-1.5 min-h-11 aria-disabled:opacity-50"
            aria-disabled={disabled} tabIndex={disabled ? -1 : undefined}
            onClick={e => { if (disabled) e.preventDefault(); }}
            to={pathUrl(spaceId) + '?compare=' + id}>
            <FileDiff size={15} aria-hidden /> Compare versions
          </Link>}
          {!showActivities && <button type="button" className="set-btn-ghost flex items-center gap-1.5 min-h-11"
            aria-expanded={activitiesOpen} onClick={() => setActivitiesOpen(value => !value)}>
            <Puzzle size={14} /> Activities
          </button>}
          </>}
        </div>
      )}
      {(path.has_editions || (!path.procedure && canPublish && items.length > 0)) &&
        <PathEditions spaceId={spaceId} pathId={id} canManage={canPublish && !path.procedure}
          currentId={path.procedure?.editionId} onWorkChanged={reload} />}
      {assigning === 'assign' && (
        <PathAssignment canReport={canReport} path={path} onCancel={closeAssignment} onReload={() => {
          closeAssignment();
          reload();
        }} onSaved={(assignees, due_date) => {
          onChange({ assignees, due_date, can_edit_steps: false });
          closeAssignment();
          if (!assignees.length) reload();
          toast('Assignment saved.', 'ok');
        }} />
      )}
      {(showActivities || (canManage && activitiesOpen)) && <H5PCollection spaceId={spaceId} placement={{ kind: 'path', id }} />}
    </section>
  );
}
