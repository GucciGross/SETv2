import { useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check, Loader2, Undo2 } from 'lucide-react';
import { ApiError } from '../lib/api';
import { lessonUrl, nextLesson, pathUrl, practiceUrl, saveStep, type LearningPath, type PageLesson } from '../lib/learningPaths';
import { useApiResource } from '../lib/useApiResource';
import { useApp } from '../stores/app';

interface LessonProps {
  spaceId: string;
  pageId: string;
  progressRevision?: number;
  lessons?: PageLesson[];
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

function LessonLinks({ spaceId, pageId, lessons }: LessonProps) {
  if (!lessons?.length) return null;
  const links = lessons.map(({ pathId, index, total, title, assigned, done }) =>
    <Link key={pathId + ':' + index} to={lessonUrl(spaceId, pathId, pageId, index)}
      className="group flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1 py-2">
      <span className="min-w-0 flex-1 basis-48 break-words">
        <span className="block font-medium">{title}</span>
        <span className="text-xs text-set-dim">
          Step {index + 1} of {total}{assigned && ' · Assigned to you'}{done && ' · Complete'}
        </span>
      </span>
      <span className="inline-flex items-center gap-1.5 font-medium underline-offset-4 group-hover:underline">
        Open lesson <ArrowRight aria-hidden size={15} />
      </span>
    </Link>);
  return <nav aria-label="Lessons on this page" className="mb-5 border-b border-set-border pb-2 text-sm">
    {links.length === 1 ? links : <details>
      <summary className="cursor-pointer py-3 font-medium">Choose a lesson ({links.length})</summary>
      <div className="max-h-64 divide-y divide-set-border overflow-y-auto overscroll-contain px-1">{links}</div>
    </details>}
  </nav>;
}

export default function PathLessonBar({ spaceId, pageId, progressRevision = 0, lessons, onProgress }: LessonProps) {
  const { search } = useLocation();
  const lesson = readLessonLink(search);
  const userId = useApp(s => s.user?.id);
  const currentSpaceId = useApp(s => s.currentSpaceId);
  if (!userId || spaceId !== currentSpaceId) return null;
  if (!lesson) return <LessonLinks spaceId={spaceId} pageId={pageId} lessons={lessons} />;

  // Repeated pages are distinct steps. Discard an old read or save when the
  // learner moves on, changes accounts, or completes a checkpoint.
  const key = [userId, spaceId, pageId, lesson.pathId, lesson.index, progressRevision].join(':');
  return <LessonProgress key={key} spaceId={spaceId} pageId={pageId} onProgress={onProgress} {...lesson} />;
}

function LessonProgress({ spaceId, pageId, pathId, index, onProgress }: LessonProps & { pathId: string; index: number }) {
  const { data, loading, error, reload, update } = useApiResource<PathDetail>(`/paths/${pathId}`);
  const pages = useApp(s => s.pages);
  const titles = useMemo(() => new Map(pages.map(p => [p.id, p.title || 'Untitled'])), [pages]);
  const [save, setSave] = useState<'idle' | 'saving' | 'failed' | 'changed'>('idle');
  const inFlight = useRef(false);

  if (loading) return <p role="status" className="mb-5 py-3 text-sm text-set-dim">Loading lesson progress…</p>;
  if (error || save === 'changed') return (
    <div role="alert" className="mb-5 flex flex-wrap items-center gap-x-3 text-sm">
      {error ? 'Could not load lesson progress.' : 'This step has changed. Refresh the path to continue.'}
      <button type="button" className="min-h-11 underline underline-offset-4" onClick={() => { setSave('idle'); reload(); }}>
        {error ? 'Retry' : 'Refresh path'}
      </button>
    </div>
  );
  const path = data?.path;
  if (!path || path.id !== pathId || path.space_id !== spaceId || path.items[index]?.pageId !== pageId) return null;

  const done = new Set(data.progress.filter(p => p.done).map(p => p.item_index));
  const completed = done.has(index);
  const next = completed ? nextLesson(path.items, done, titles) : -1;
  const finished = path.items.every((_, i) => done.has(i));
  const busy = save === 'saving';
  const action = completed ? 'Undo completion' : 'Mark complete';

  async function toggle() {
    if (inFlight.current) return;
    inFlight.current = true;
    setSave('saving');
    try {
      await saveStep(pathId, index, pageId, !completed);
      onProgress?.(pathId, index, !completed);
      update(current => ({
        ...current,
        progress: [...current.progress.filter(p => p.item_index !== index), { item_index: index, done: !completed }],
      }));
      setSave('idle');
    } catch (reason) {
      setSave(reason instanceof ApiError && reason.status === 409 ? 'changed' : 'failed');
    } finally {
      inFlight.current = false;
    }
  }

  const Icon = busy ? Loader2 : completed ? Undo2 : Check;
  return (
    <section aria-label="Learning path" className="mb-5 min-w-0 border-b border-set-border pb-3 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-[min(100%,14rem)] flex-1">
          <div className="flex items-center gap-3">
            <Link to={pathUrl(spaceId, pathId)} className="inline-flex min-h-11 min-w-0 items-center gap-1.5 font-medium hover:underline underline-offset-4">
              <ArrowLeft size={15} className="shrink-0" aria-hidden />
              <span className="break-words min-w-0">Back to {path.title}</span>
            </Link>
            <span className="shrink-0 text-xs tabular-nums text-set-dim">Step {index + 1} of {path.items.length}</span>
          </div>
          {path.items[index].note && <p className="whitespace-pre-line break-words text-set-dim">{path.items[index].note}</p>}
        </div>
        <button type="button" disabled={busy} aria-busy={busy} onClick={() => void toggle()}
          className={`inline-flex min-h-11 min-w-[10.5rem] items-center justify-center gap-2 rounded-lg border px-3 font-medium disabled:cursor-wait ${completed
            ? 'border-set-border bg-set-panel2 text-set-text enabled:hover:border-set-accent'
            : 'border-set-accent bg-set-accent text-slate-950 enabled:hover:brightness-110'}`}>
          <Icon size={16} className={busy ? 'motion-safe:animate-spin' : undefined} aria-hidden />
          {save === 'failed' ? 'Retry' : action}
        </button>
      </div>
      {save === 'failed' && <p role="alert" className="mt-2">Could not confirm progress. Retry to {action.toLowerCase()}.</p>}
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <span role="status" className="text-set-dim">
          {busy ? 'Saving progress…' : finished ? 'Path complete' : completed ? 'Step complete' : ''}
        </span>
        {completed && path.items[index].recall && !busy && <Link
          className="inline-flex min-h-11 items-center gap-1.5 font-medium hover:underline underline-offset-4"
          to={practiceUrl(spaceId, pathId)}>Open practice <ArrowRight size={15} aria-hidden /></Link>}
        {next >= 0 && !busy && <Link to={lessonUrl(spaceId, pathId, path.items[next].pageId, next)}
          className="inline-flex min-h-11 min-w-0 items-center gap-1.5 font-medium hover:underline underline-offset-4">
          <span className="shrink-0 font-normal text-set-dim">Next lesson</span>
          <ArrowRight size={15} className="shrink-0" aria-hidden />
          <span className="min-w-0 break-words">{titles.get(path.items[next].pageId)}</span>
        </Link>}
      </div>
    </section>
  );
}
