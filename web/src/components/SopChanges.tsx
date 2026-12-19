import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, ChevronDown } from 'lucide-react';
import { changedPassage, compareLessons } from '../lib/sopChanges';
import type { Lesson, TrainingDraft, TrainingPreview } from '../lib/trainingImport';
import { appendSourceLabels } from '../lib/trainingSources';
import TrainingSources from './TrainingSources';

interface Replacement {
  draft: TrainingDraft;
  warnings: string[];
  labels: (string | undefined)[];
}

interface Props {
  endpoint: string;
  original: TrainingPreview;
  name: string;
  title: string;
  onChange: (selecting: boolean) => void;
  onCancel: () => void;
  onReview: (result: Replacement) => void;
}

export function Passage({ field, before = '', after = '' }: { field: string; before?: string; after?: string }) {
  if (before === after) return null;
  const range = changedPassage(before, after);
  return <div className="grid gap-3 sm:grid-cols-2 sm:gap-6">
    {(['before', 'after'] as const).map(side => (
      <div key={side} className="min-w-0">
        <p className="mb-1 text-xs font-semibold text-set-dim">{side === 'before' ? 'Current' : 'Replacement'} {field}</p>
        <p className="whitespace-pre-wrap">{range.lead}<mark className="bg-set-accent/15 text-set-text">{range[side]}</mark>{range.tail}
          {!(side === 'before' ? before : after) && <span className="text-set-dim">None supplied</span>}
        </p>
      </div>
    ))}
  </div>;
}

function LessonChanges({ current, incoming }: { current: Lesson; incoming: Lesson }) {
  return <>
    <Passage field="title" before={current.title} after={incoming.title} />
    <Passage field="text" before={current.markdown.replace(/\r\n?/g, '\n')} after={incoming.markdown} />
    <Passage field="note" before={current.note} after={incoming.note} />
    <Passage field="question" before={current.recall?.question} after={incoming.recall?.question} />
    <Passage field="answer" before={current.recall?.answer} after={incoming.recall?.answer} />
  </>;
}

export default function SopChanges({ endpoint, original, name, title, onChange, onCancel, onReview }: Props) {
  const [upload, setUpload] = useState<Replacement>();
  const [excluded, setExcluded] = useState(new Set<number>());
  const heading = useRef<HTMLHeadingElement>(null);
  const { lessons, removed } = useMemo(() => compareLessons(original.lessons, upload?.draft.lessons ?? []), [original, upload]);
  const candidates = lessons.filter(row => row.kind !== 'unchanged');
  const changed = candidates.filter(row => row.kind === 'changed').length;
  const selected = candidates.filter(row => !excluded.has(row.index));
  useLayoutEffect(() => {
    if (!upload) return;
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: 'start' });
  }, [upload]);

  if (!upload) return <form aria-label="Compare versions" className="mx-auto max-w-3xl text-sm text-set-text" onSubmit={e => e.preventDefault()}>
    <h1 className="set-display text-4xl sm:text-[2.625rem]">Compare versions</h1>
    <p className="mt-2 max-w-prose break-words text-[0.9375rem] leading-relaxed text-set-dim">
      Upload the full replacement for <strong className="font-medium text-set-text">{name}</strong> to compare it with the current lessons.
      You can make a separate refresher from the changes. The original pages and progress stay unchanged.
    </p>
    <TrainingSources endpoint={endpoint} onChange={onChange} onCancel={onCancel} onReady={(result, sources) => {
      onChange(false);
      setUpload({ ...result, labels: appendSourceLabels([], sources) });
    }} />
  </form>;

  return <section aria-labelledby="changes-title" className="mx-auto max-w-3xl text-sm leading-relaxed text-set-text [overflow-wrap:anywhere]">
    <p className="set-kicker mb-1">{name}</p>
    <h1 ref={heading} tabIndex={-1} id="changes-title" className="set-display scroll-mt-14 text-4xl focus:outline-none sm:text-[2.625rem]">
      {candidates.length || removed.length ? 'Review changes' : 'No lesson changes'}
    </h1>
    <p className="mt-3 text-balance text-base font-medium tabular-nums" role="status">
      {changed} changed · {candidates.length - changed} new · {removed.length} removed · {lessons.length - candidates.length} unchanged
    </p>
    <p className="mt-2 max-w-prose text-set-dim">
      We match lessons by title or text. A lesson with both changed appears as new.
      Missing notes or questions alone don’t count as changes.
    </p>
    {upload.warnings.length > 0 && <ul className="mt-4 list-disc border-l-2 border-set-warn pl-6 text-set-warn">
      {upload.warnings.map(warning => <li key={warning}>{warning}</li>)}
    </ul>}
    {candidates.length > 0 && <>
      <div className="mt-5 flex flex-wrap items-center justify-between gap-x-2">
        <h2 className="text-base font-semibold">Include in refresher</h2>
        {candidates.length > 1 && <button type="button" className="min-h-11 underline underline-offset-4"
          onClick={() => setExcluded(new Set(excluded.size ? [] : candidates.map(row => row.index)))}>
          {excluded.size ? 'Select all' : 'Clear selection'}
        </button>}
      </div>
      <ol className="mt-1 divide-y divide-set-border border-y border-set-border">
        {candidates.map(({ lesson, index, from, reordered }, n) => <li key={index} className="flex items-start py-1.5">
          <label className="grid size-11 shrink-0 cursor-pointer place-items-center">
            <input type="checkbox" className="size-4 cursor-pointer accent-set-accent" checked={!excluded.has(index)}
              aria-label={'Include ' + (index + 1) + '. ' + lesson.title}
              onChange={() => {
                const next = new Set(excluded);
                if (next.has(index)) next.delete(index); else next.add(index);
                setExcluded(next);
              }} />
          </label>
          <details open={n === 0} className="group min-w-0 flex-1">
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded pr-1 font-medium [&::-webkit-details-marker]:hidden">
              <span className="min-w-0 flex-1">{index + 1}. {lesson.title}</span>
              <span className="text-xs text-set-accent">{from === undefined ? 'New' : 'Changed'}</span>
              <ChevronDown size={16} aria-hidden className="shrink-0 text-set-dim group-open:rotate-180 motion-safe:transition-transform" />
            </summary>
            <div className="space-y-3 pb-4 pr-1">
              {from !== undefined && reordered && <p className="text-set-dim">Order changed · Previously lesson {from + 1}</p>}
              {from === undefined ? <p className="whitespace-pre-wrap">{lesson.markdown}</p>
                : <LessonChanges current={original.lessons[from]} incoming={lesson} />}
            </div>
          </details>
        </li>)}
      </ol>
    </>}
    {removed.length > 0 && <div className="mt-5">
      <h2 className="font-semibold">Removed from the document</h2>
      <p className="text-set-dim">These lessons stay on the original path.</p>
      <ul className="mt-2 space-y-1">{removed.map(index => (
        <li key={index}>{index + 1}. {original.lessons[index].title}</li>
      ))}</ul>
    </div>}
    {!candidates.length ? <p className="mt-5">There are no new or changed lessons to include in a refresher.</p>
      : <p className="mt-4 text-set-dim">Only selected lessons from the replacement will carry over. Review the text and recall questions before creating the new path.</p>}
    <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-set-border pt-4">
      <button type="button" className="set-btn-ghost min-h-11" onClick={onCancel}>Cancel</button>
      <button type="button" className="set-btn min-h-11" onClick={() => { setExcluded(new Set()); setUpload(undefined); }}>
        Compare another document
      </button>
      {candidates.length > 0 && <button type="button" className="set-btn-primary inline-flex min-h-11 items-center gap-2 sm:ml-auto"
        disabled={!selected.length} onClick={() => onReview({
          draft: { ...upload.draft, title, lessons: selected.map(row => row.lesson) },
          warnings: upload.warnings, labels: selected.map(row => upload.labels[row.index]),
        })}>
        Review refresher ({selected.length}) <ArrowRight size={15} aria-hidden />
      </button>}
    </div>
  </section>;
}
