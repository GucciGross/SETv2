import { useEffect, useRef, useState } from 'react';
import { Bold, Heading2, Highlighter, ListChecks, Paperclip, Quote, Table2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { Recall } from '../lib/learningPaths';
import {
  editWording,
  reusePractice,
  type DraftLesson,
  type ImpactPreview,
  type Procedure,
  type UpdatePlan,
} from '../lib/procedureUpdate';
import AddProcedureLesson from './AddProcedureLesson';
import { LessonPicker } from './LessonPicker';
import LessonMediaPicker from './LessonMediaPicker';
import { lessonBody } from './TrainingPreview';
import { Passage } from './SopChanges';

type EditProps = {
  data: Procedure;
  spaceId: string;
  plan: UpdatePlan;
  change: (plan: UpdatePlan) => void;
  selectSource: (id: string) => void;
  endpoint: string;
  added: Record<string, DraftLesson>;
  remember: (lesson: DraftLesson) => void;
};
const actions = [
  { name: 'Heading', Icon: Heading2, prefix: '## ', example: 'Heading', block: true },
  { name: 'Bold', Icon: Bold, prefix: '**', example: 'Important', suffix: '**' },
  { name: 'Highlight', Icon: Highlighter, prefix: '==', example: 'Remember', suffix: '==' },
  { name: 'Quote', Icon: Quote, prefix: '> ', example: 'Note', block: true },
  {
    name: 'Checklist',
    Icon: ListChecks,
    prefix: '- [ ] ',
    example: 'First step',
    suffix: '\n- [ ] Next step',
    block: true,
  },
  {
    name: 'Table',
    Icon: Table2,
    prefix: '| ',
    example: 'Item',
    suffix: ' | Action |\n| --- | --- |\n| Example | Step |',
    block: true,
  },
];

export function ProcedureLessons({
  data,
  spaceId,
  plan,
  change,
  selectSource,
  endpoint,
  added,
  remember,
}: EditProps) {
  const { source, editions } = data;
  const original: DraftLesson[] = source.lessons ?? [source];
  const lessons = [...original, ...(plan.lessons?.slice(original.length).map((l) => added[l.pageId]) ?? [])];
  const [index, select] = useState(() => {
    const suggestion = data.suggestions?.find(s => s.id === plan.suggestionId);
    return Math.max(0, original.findIndex(l => l.pageId === suggestion?.pageId));
  });
  const lesson = lessons[index];
  const [media, showMedia] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (plan.suggestionId) input.current?.focus(); }, [plan.suggestionId]);
  const wording = plan.lessons?.[index]?.markdown ?? plan.markdown ?? '';
  const multiple = lessons.length > 1;
  const repeated = lessons.filter((l) => l.pageId === lesson.pageId).length > 1;
  const native = lesson?.native;
  const practice = plan.lessons?.[index]?.recall;
  const reuse = reusePractice(plan, data);
  function navigate(i: number) {
    select(i);
    showMedia(false);
  }
  function add(selected: DraftLesson) {
    remember(selected);
    const steps = plan.lessons ?? [{ pageId: original[0].pageId, markdown: plan.markdown! }];
    const duplicate = steps.find((step) => step.pageId === selected.pageId);
    change({
      ...plan,
      append: true,
      markdown: undefined,
      excludeIds: [],
      lessons: [...steps, { pageId: selected.pageId, markdown: duplicate?.markdown ?? selected.markdown }],
    });
    navigate(steps.length);
  }
  function move(to?: number) {
    const steps = [...plan.lessons!];
    const [moved] = steps.splice(index, 1);
    if (to !== undefined) steps.splice(to, 0, moved);
    change({ ...plan, lessons: steps, append: steps.length > original.length ? true : undefined, excludeIds: [] });
    navigate(to ?? Math.min(index, steps.length - 1));
  }
  function setPractice(recall?: Recall) {
    const steps = plan.lessons ?? [{ pageId: lesson.pageId, markdown: wording }];
    change({ ...plan, markdown: undefined, lessons: steps.map((s, i) => (i === index ? { ...s, recall } : s)) });
  }
  function setText(value: string) {
    change(editWording(plan, lesson.pageId, value));
  }
  function insert(prefix: string, example = '', suffix = '', block = false) {
    const el = input.current;
    if (!el) return;
    const left = wording.slice(0, el.selectionStart);
    const right = wording.slice(el.selectionEnd);
    const selection = example ? wording.slice(el.selectionStart, el.selectionEnd) || example : '';
    const start = left + (block && left.trim() && !left.endsWith('\n\n') ? '\n\n' : '') + prefix;
    const end = suffix + (block && right.trim() && !right.startsWith('\n\n') ? '\n\n' : '') + right;
    setText(start + selection + end);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start.length, start.length + selection.length);
    });
  }
  return (
    <section className="min-w-0 space-y-3">
      {!!editions?.length && (
        <label className="block font-medium">
          Source for this update
          <select
            className="set-input mt-1 min-h-11 max-w-full truncate max-md:text-base"
            value={plan.restoreEditionId ?? ''}
            onChange={(event) => {
              navigate(0);
              selectSource(event.target.value);
            }}
          >
            <option value="">Current page drafts</option>
            {editions.map((e) => (
              <option key={e.id} value={e.id}>
                Reissue edition {e.number} · {new Date(e.publishedAt).toLocaleDateString()}
                {e.lessonCount ? ` · ${e.lessonCount} ${e.lessonCount === 1 ? 'lesson' : 'lessons'}` : ''}
                {data.active?.editionId === e.id ? ' (current)' : ''}
              </option>
            ))}
          </select>
        </label>
      )}
      {plan.restoreEditionId ? (
        <p className="border-l-2 border-set-accent pl-3">
          Preview the saved lessons before approval. A reissue keeps current drafts and creates new assignments.
          Choose any decision checks for this release below.
        </p>
      ) : (
        <>
          <div>
            <h2 className="text-base font-semibold">Proposed procedure</h2>
            <p className="mt-1 max-w-prose text-set-dim">
              {multiple
                ? 'Review the lessons in order. Approval publishes them together. Each learner acknowledges one lesson at a time.'
                : 'Preview the lesson before publishing. Only an owner can approve an update.'}
            </p>
          </div>
          {reuse && (
            <div className="border-l-2 border-set-border pl-3">
              <button
                type="button"
                className="min-h-11 text-left font-medium underline underline-offset-4"
                onClick={() => change(reuse.plan)}
              >
                Copy {reuse.count} approved practice {reuse.count === 1 ? 'question' : 'questions'}
              </button>
              <p className="text-set-dim">
                Check each answer against the updated lesson. Your new questions stay in place.
              </p>
            </div>
          )}
          {data.active && <AddProcedureLesson endpoint={endpoint} lessons={lessons} add={add} />}
          <LessonPicker index={index} lessons={lessons} select={navigate} />
          {index >= original.length && (
            <div className="flex flex-wrap items-center gap-x-3">
              <span className="mr-auto font-medium text-set-accent">New lesson</span>
              {index > original.length && (
                <button className="set-btn-ghost min-h-11" type="button" onClick={() => move(index - 1)}>
                  Move earlier
                </button>
              )}
              {index < lessons.length - 1 && (
                <button className="set-btn-ghost min-h-11" type="button" onClick={() => move(index + 1)}>
                  Move later
                </button>
              )}
              <button className="set-btn-ghost min-h-11" type="button" onClick={() => move()}>
                Remove new lesson
              </button>
            </div>
          )}
          {repeated && (
            <p className="text-set-dim">This page appears more than once. Edits apply to every occurrence.</p>
          )}
          {native && (
            <p className="border-l-2 border-set-accent pl-3">
              This lesson uses the page editor’s formatting.{' '}
              <Link
                to={`/app/space/${spaceId}/page/${lesson.pageId}`}
                className="font-medium underline"
                target="_blank"
                rel="noopener noreferrer"
              >
                Edit the source page
              </Link>{' '}
              in a new tab, then reopen this update to load your changes.
            </p>
          )}
          {!native && (
            <div
              role="group"
              aria-label="Lesson formatting"
              className="flex flex-wrap items-center border-y border-set-border"
            >
              {actions.map(({ name, Icon, prefix, example, suffix, block }) => (
                <button
                  key={name}
                  type="button"
                  title={name}
                  aria-label={name}
                  onClick={() => insert(prefix, example, suffix, block)}
                  className="set-btn-ghost min-h-11 min-w-11 justify-center"
                >
                  <Icon size={17} aria-hidden />
                </button>
              ))}
              <button
                type="button"
                className="set-btn-ghost inline-flex min-h-11 items-center gap-1.5"
                aria-expanded={media}
                onClick={() => showMedia(!media)}
              >
                <Paperclip size={16} aria-hidden />
                Media
              </button>
            </div>
          )}
          {media && (
            <LessonMediaPicker
              key={'media-'+index}
              spaceId={spaceId}
              insert={(value) => insert(value, '', '', true)}
              close={() => showMedia(false)}
            />
          )}
          <textarea
            ref={input}
            key={index}
            className="set-input block w-full resize-y text-base leading-relaxed"
            rows={9}
            aria-label={multiple ? 'Proposed lesson ' + (index + 1) : 'Proposed procedure'}
            maxLength={200000}
            readOnly={native}
            value={wording}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="flex flex-wrap items-center justify-between gap-2 text-set-dim">
            <span>
              {native
                ? 'Preview the formatted lesson below.'
                : 'Markdown supported. Preview the update to check formatting and media.'}
            </span>
            {wording !== lesson.markdown && (
              <button type="button" className="min-h-11 underline" onClick={() => setText(lesson.markdown)}>
                Reset lesson
              </button>
            )}
          </div>
          <label className="flex min-h-11 items-center gap-2 font-medium">
            <input
              type="checkbox"
              className="size-4 accent-set-accent"
              checked={!!practice}
              onChange={(e) => setPractice(e.target.checked ? { question: '', answer: '' } : undefined)}
            />
            Add a practice question for this lesson
          </label>
          {practice && (
            <div className="space-y-3 border-l-2 border-set-accent pl-4">
              <p className="text-set-dim">
                The question and answer are visible in the edition and can be used for cards, games and a practice
                quiz. Keep decision checks separate.
              </p>
              <label className="block">
                Practice question
                <input
                  className="set-input mt-1 max-md:text-base"
                  maxLength={400}
                  value={practice.question}
                  onChange={(e) => setPractice({ ...practice, question: e.target.value })}
                />
              </label>
              <label className="block">
                Practice answer
                <textarea
                  className="set-input mt-1 max-md:text-base"
                  rows={2}
                  maxLength={1500}
                  value={practice.answer}
                  onChange={(e) => setPractice({ ...practice, answer: e.target.value })}
                />
              </label>
            </div>
          )}
        </>
      )}
    </section>
  );
}

export function LessonComparison({
  preview,
  plan,
  source,
}: {
  preview: ImpactPreview;
  plan: UpdatePlan;
  source: Procedure['source'];
}) {
  const lessons = preview.lessons ?? [];
  const multi = lessons.length > 1;
  const [index, select] = useState(0);
  const lesson = lessons[index];
  const before = lesson?.before ?? preview.before;
  const after = lesson?.markdown ?? plan.markdown ?? '';
  const live =
    lesson?.liveMarkdown ??
    (multi ? source.lessons?.[index]?.markdown : (preview.liveMarkdown ?? source.markdown));
  const formatted = multi || !!lesson?.content || !!lesson?.previousContent;
  const replacing =
    lesson?.changesSource !== false &&
    !plan.restoreEditionId &&
    live !== undefined &&
    live !== before &&
    live !== after;
  const difference = <Passage field={multi ? 'lesson' : 'procedure'} before={before} after={after} />;
  return (
    <section className="min-w-0 space-y-3">
      <LessonPicker lessons={lessons} index={index} select={select} />
      {replacing && (
        <section className="space-y-2">
          <h3 className="text-base font-semibold">This will also replace a live edit</h3>
          <Passage field="lesson" before={live} after={after} />
        </section>
      )}
      {formatted ? (
        <article
          aria-label="Learner preview"
          key={index}
          className="rounded-xl border border-set-border bg-set-panel px-4 py-5 sm:px-6"
        >
          <p className="set-kicker mb-2">Learner preview</p>
          <h2 className="set-display text-2xl">{lesson.title}</h2>
          <div className="prose-set text-base leading-relaxed">{lessonBody(after, lesson.content)}</div>
        </article>
      ) : (
        <>
          {difference}
          <details key={'after' + index} open={!!plan.restoreEditionId}>
            <summary className="min-h-11 cursor-pointer py-2 font-medium">Full proposed procedure</summary>
            <div className="prose-set text-base">{lessonBody(after)}</div>
          </details>
        </>
      )}
      {lesson?.recall && (
        <div>
          <h3 className="font-semibold">Practice question</h3>
          <p>{lesson.recall.question}</p>
          <p className="text-set-dim">{lesson.recall.answer}</p>
        </div>
      )}
      {formatted && (
        <details key={'before' + index} className="border-y border-set-border">
          <summary className="min-h-11 cursor-pointer py-2.5 font-medium">Compare with previous lesson</summary>
          {lesson.previousContent && (
            <div className="prose-set mb-3 text-base">{lessonBody(before, lesson.previousContent)}</div>
          )}
          {difference}
          {multi && (
            <ul className="my-3 list-disc space-y-1 pl-5">
              {lesson.changes.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ul>
          )}
        </details>
      )}
      <ul className="list-disc space-y-1 pl-5">
        {preview.changes.map((change, i) => (
          <li key={i}>{change}</li>
        ))}
      </ul>
      {!!preview.conflicts?.length && (
        <div className="border-l-2 border-set-err pl-3 text-set-err" role="alert">
          <h3 className="font-semibold">Resolve conflicting lessons before approval</h3>
          {preview.conflicts.map((c, i) => (
            <p key={i}>
              {c.title} and {c.otherTitle} · {c.reason}
            </p>
          ))}
        </div>
      )}
    </section>
  );
}
