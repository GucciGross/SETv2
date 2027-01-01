import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowLeft, ArrowRight, BookOpen, Check, ChevronDown, Loader2, Map as MapIcon, Undo2 } from 'lucide-react';
import { ApiError } from '../lib/api';
import { lessonUrl, nextLesson, pathUrl, practiceUrl, saveStep, type LearningPath, type PageLesson } from '../lib/learningPaths';
import { useApiResource } from '../lib/useApiResource';
import { useApp } from '../stores/app';
import LessonMeter from './LessonMeter';
import LessonMap from './LessonMap';
import { LessonCheer, PathMilestone } from './LearningMilestone';
import { StudyNote, type NoteGuard } from './StudyNotes';

interface LessonProps {
  spaceId: string;
  pageId: string;
  progressRevision?: number;
  lessons?: PageLesson[];
  noteGuard: NoteGuard;
  onProgress?: (pathId: string, index: number, done: boolean) => void;
}

interface PathDetail {
  path: LearningPath;
  progress: { item_index: number; done: boolean }[];
}

export function readLessonLink(search: string) {
  const params = new URLSearchParams(search);
  const paths = params.getAll('path');
  const steps = params.getAll('step');
  if (paths.length !== 1 || steps.length !== 1) return null;
  if (!/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(paths[0])) return null;
  if (!/^(0|[1-9]\d*)$/.test(steps[0]) || Number(steps[0]) > 2147483647) return null;
  return { pathId: paths[0].toLowerCase(), index: Number(steps[0]) };
}

function TrainingImpact({ spaceId, pageId }: Pick<LessonProps, 'spaceId' | 'pageId'>) {
  const role = useApp(s => s.spaces.find(space => space.id === spaceId)?.role);
  const [open, setOpen] = useState(false);
  const editor = role === 'editor' || role === 'owner';
  const { data, error, loading, reload } = useApiResource<{
    courses: { id: string; title: string; latest: number | null; changed: boolean | null }[];
    activities: { id: string; title: string }[]; truncated: boolean;
  }>(open && editor ? '/v1/spaces/' + spaceId + '/documents/' + pageId + '/impact' : null);
  if (!editor) return null;
  return <div className="pb-1">
    <button className="min-h-11 font-medium text-set-accent hover:underline" aria-expanded={open}
      onClick={() => setOpen(!open)}>{open ? 'Hide training impact' : 'Check training impact'}</button>
    {open && <div className="pb-2 leading-relaxed">
      {loading && <p role="status">Checking saved text…</p>}
      {error && <p role="alert">Could not check saved text.</p>}
      {data && <>
        <ul>{data.courses.map(c => <li key={c.id} className="break-words">
          <Link className="inline-block py-2 underline underline-offset-4" to={pathUrl(spaceId, c.id)}>{c.title}</Link>
          <span className="text-set-dim">{' · '}{c.latest
            ? (c.changed ? 'Saved text differs from edition ' : 'Saved text matches edition ') + c.latest
            : 'No text edition yet'}</span>
        </li>)}</ul>
        {!!data.activities.length && <p className="mt-1 break-words">Review related activities in H5P Studio. {data.activities.map(a => a.title).join(', ')}</p>}
        {data.truncated && <p>Showing up to 100 paths and 100 activities.</p>}
      </>}
      <button className="min-h-11 underline underline-offset-4" disabled={loading} onClick={reload}>Refresh saved text</button>
    </div>}
  </div>;
}

function LessonLinks({ spaceId, pageId, lessons }: Pick<LessonProps, 'spaceId' | 'pageId' | 'lessons'>) {
  const { state } = useLocation();
  const step = state?.returnStep;
  const previous = useRef<HTMLAnchorElement>(null);
  useLayoutEffect(() => {
    const anchor = previous.current;
    if (!anchor) return;
    const group = anchor.closest('details');
    if (group) group.open = true;
    anchor.focus();
  }, [step]);
  if (!lessons?.length) return null;
  const links = lessons.map(({ pathId, index, total, title, assigned, done }) =>
    <Link key={pathId + ':' + index} to={lessonUrl(spaceId, pathId, pageId, index)}
      ref={pathId === step?.pathId && index === step.index ? previous : undefined}
      className="group flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 py-2">
      <BookOpen size={17} className="shrink-0 text-set-dim" aria-hidden />
      <span className="min-w-0 flex-1 basis-36 [overflow-wrap:anywhere]">
        <span className="block font-medium">{title}</span>
        <span className="block tabular-nums text-set-dim">
          Step {index + 1} of {total}{assigned && ' · Assigned to you'}{done && ' · Complete'}
        </span>
      </span>
      <span className="ml-auto inline-flex items-center gap-1.5 font-medium text-set-accent underline-offset-4 group-hover:underline">
        Open lesson <ArrowRight aria-hidden size={15} />
      </span>
    </Link>);
  return <nav aria-label="Lessons on this page" className="border-b border-set-border text-sm">
    {links.length === 1 ? links : <details>
      <summary className="min-h-11 cursor-pointer py-3 font-medium">Choose a lesson ({links.length})</summary>
      <div className="max-h-64 divide-y divide-set-border overflow-y-auto overscroll-contain px-1">{links}</div>
    </details>}
    <TrainingImpact spaceId={spaceId} pageId={pageId} />
  </nav>;
}

export default function PathLessonBar({ spaceId, pageId, progressRevision = 0, lessons, onProgress, noteGuard }: LessonProps) {
  const { search } = useLocation();
  const lesson = readLessonLink(search);
  const userId = useApp(s => s.user?.id);
  const currentSpaceId = useApp(s => s.currentSpaceId);
  if (!userId || spaceId !== currentSpaceId) return null;
  if (!lesson) return <LessonLinks spaceId={spaceId} pageId={pageId} lessons={lessons} />;

  // Repeated pages are distinct steps. Discard an old read or save when the
  // learner moves on, changes accounts, or completes a checkpoint.
  const key = [userId, spaceId, pageId, lesson.pathId, lesson.index, progressRevision].join(':');
  return <LessonProgress key={key} spaceId={spaceId} pageId={pageId} onProgress={onProgress} noteGuard={noteGuard} {...lesson} />;
}

function LessonProgress({ spaceId, pageId, pathId, index, onProgress, noteGuard }: LessonProps & { pathId: string; index: number }) {
  const { data, loading, error, reload, update } = useApiResource<PathDetail>(`/paths/${pathId}`);
  const pages = useApp(s => s.pages);
  const pathsEnabled = useApp(s => s.surfaces.paths);
  const titles = useMemo(() => new Map(pages.map(p => [p.id, p.title || 'Untitled'])), [pages]);
  const [save, setSave] = useState<'idle' | 'saving' | 'completed' | 'failed' | 'changed'>('idle');
  const inFlight = useRef(false);
  const [motion, setMotion] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const mapId = useId();
  const mapButton = useRef<HTMLButtonElement>(null);
  const bar = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (data && !loading && !error && document.activeElement === document.body) bar.current?.focus();
  }, [data, loading, error]);

  if (loading) return <p role="status" className="mb-5 py-3 text-sm text-set-dim">Loading lesson progress…</p>;
  if (error || save === 'changed') return (
    <div role="alert" className="mb-5 flex flex-wrap items-center gap-x-3 text-sm">
      {error instanceof ApiError && [401, 402, 403, 404].includes(error.status) ? 'This lesson is unavailable to this account.'
        : error instanceof TypeError ? 'Can’t reach SET to check lesson progress.'
        : error ? 'Could not load lesson progress.' : 'This step has changed. Refresh the path to continue.'}
      <button type="button" className="min-h-11 underline underline-offset-4" onClick={() => { setSave('idle'); reload(); }}>
        {error ? 'Retry' : 'Refresh path'}
      </button>
    </div>
  );
  const path = data?.path;
  if (!path || path.id !== pathId || path.space_id !== spaceId || path.items[index]?.pageId !== pageId)
    return <p role="alert" className="py-3 text-sm">This step no longer matches the page.{' '}
      <Link className="underline" to={pathUrl(spaceId)}>Open Learning Paths</Link></p>;

  const done = new Set(data.progress.filter(p => p.done).map(p => p.item_index));
  const completed = done.has(index);
  const next = completed ? nextLesson(path.items, done, titles) : -1;
  const count = path.items.filter((_, i) => done.has(i)).length;
  const finished = count === path.items.length;
  const busy = save === 'saving';
  const action = completed ? 'Undo completion' : 'Mark complete';

  async function toggle(pointer: boolean) {
    if (inFlight.current) return;
    inFlight.current = true;
    setMotion(pointer);
    setSave('saving');
    try {
      await saveStep(pathId, index, pageId, !completed);
      onProgress?.(pathId, index, !completed);
      update(current => ({
        ...current,
        progress: [...current.progress.filter(p => p.item_index !== index), { item_index: index, done: !completed }],
      }));
      setSave(completed ? 'idle' : 'completed');
    } catch (reason) {
      if (reason instanceof ApiError && [401, 402, 403, 404].includes(reason.status)) {
        setSave('idle');
        reload();
      } else setSave(reason instanceof ApiError && reason.status === 409 ? 'changed' : 'failed');
    } finally {
      inFlight.current = false;
    }
  }

  const Icon = busy ? Loader2 : completed ? Undo2 : Check;
  return (
    <section aria-label="Learning path" ref={bar} tabIndex={-1} data-lesson-motion={motion}
      className="min-w-0 border-b border-set-border py-2 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-x-5 gap-y-3">
        <div className="min-w-[min(100%,14rem)] flex-1">
          <div className="flex items-center justify-between gap-3 sm:justify-start">
            <Link to={pathUrl(spaceId, pathId)} className="inline-flex min-h-11 min-w-0 items-center gap-1.5 font-semibold underline-offset-4 hover:underline">
              <ArrowLeft size={15} className="shrink-0" aria-hidden />
              <span className="break-words min-w-0">Back to {path.title}</span>
            </Link>
          </div>
          {path.items[index].note && <p className="mt-1 max-w-prose whitespace-pre-line break-words border-l-2 border-set-accent pl-3 leading-relaxed text-set-dim">{path.items[index].note}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <button type="button" disabled={busy} aria-busy={busy} onClick={event => void toggle(event.detail > 0)}
            className={`inline-flex min-h-11 min-w-[10.5rem] items-center justify-center gap-1.5 disabled:cursor-wait ${completed ? 'set-btn' : 'set-btn-primary'}`}>
            <Icon size={16} className={busy ? 'motion-safe:animate-spin' : undefined} aria-hidden />
            {save === 'failed' ? 'Retry' : action}
          </button>
          {pathsEnabled && <StudyNote spaceId={spaceId} pathId={pathId} index={index} pageId={pageId}
            pathTitle={path.title} pageTitle={titles.get(pageId)} guard={noteGuard} disabled={busy} />}
        </div>
      </div>
      <div className="mt-3" onKeyDown={event => {
        if (mapOpen && event.key === 'Escape') {
          event.stopPropagation();
          setMapOpen(false);
          mapButton.current?.focus();
        }
      }}>
        <div className="flex flex-wrap items-center gap-x-3">
          {path.items.length > 1 && <button ref={mapButton} type="button"
            className="inline-flex min-h-11 items-center gap-1.5 rounded-md font-semibold tabular-nums hover:underline aria-expanded:text-set-accent"
            aria-expanded={mapOpen} aria-controls={mapId} title="Lesson map" onClick={() => setMapOpen(open => !open)}>
            <MapIcon size={16} aria-hidden/>
            <span>Step {index + 1} of {path.items.length}</span>
            <span className="sr-only">Lesson map</span>
            <ChevronDown size={14} aria-hidden className={mapOpen ? 'rotate-180' : undefined}/>
          </button>}
          <LessonMeter title={path.title} count={count} total={path.items.length} />
          <span className="text-xs tabular-nums text-set-dim">{count}/{path.items.length} complete</span>
        </div>
        <div id={mapId} hidden={!mapOpen}>
          {mapOpen && <LessonMap path={path} index={index} done={done} titles={titles}/>}
        </div>
      </div>
      {save === 'failed' && <p role="alert" className="mt-2">Could not confirm progress. Retry to {action.toLowerCase()}.</p>}
      <div className="flex flex-wrap items-center gap-x-5">
        <span role="status" className="mr-auto inline-flex items-center gap-1.5 font-medium text-set-dim">
          {completed && !busy && <Check size={16} className="set-lesson-check text-set-ok" aria-hidden />}
          {busy ? 'Saving progress…' : finished ? 'Path complete' : completed ? 'Step complete' : ''}
        </span>
        {completed && path.items[index].recall && !busy && <Link
          className="inline-flex min-h-11 items-center gap-1.5 font-medium hover:underline underline-offset-4"
          to={practiceUrl(spaceId, pathId)}>Practice this path <ArrowRight size={15} aria-hidden /></Link>}
        {next >= 0 && !busy && <Link to={lessonUrl(spaceId, pathId, path.items[next].pageId, next)}
          className="set-lesson-next inline-flex min-h-11 min-w-0 items-center gap-1.5 font-semibold underline-offset-4 hover:underline">
          {save === 'completed' && <LessonCheer spaceId={spaceId}/>}
          <span className="shrink-0 font-normal text-set-dim">Next lesson</span>
          <ArrowRight size={15} className="shrink-0 text-set-accent" aria-hidden />
          <span className="min-w-0 break-words">{titles.get(path.items[next].pageId)}</span>
        </Link>}
      </div>
      {finished && save === 'completed' && <PathMilestone spaceId={spaceId} pathId={pathId} count={count}/>}
    </section>
  );
}
