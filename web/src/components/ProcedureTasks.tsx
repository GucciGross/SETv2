import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import { editionUrl } from '../lib/learningPaths';
import { useApiResource } from '../lib/useApiResource';
import { lessonBody } from './TrainingPreview';
import { LessonPicker } from './LessonPicker';
import { StudyLinks } from './ProcedureStudy';
import type { StudyLink } from '../lib/learningPaths';
import type { ProcedureLesson } from '../lib/procedureUpdate';

import {
  checkLabels as labels, localTime as date, procedureApi as base, useProcedureSchedule,
  type ProcedureCheck as Check, type ProcedureTask as Task, type Stage,
} from '../lib/procedureSchedule';

type Feedback = { question: string; correct: boolean; action: string; explanation: string; retryOptions?: string[] };
type Detail = Task & {
  markdown?: string;
  lessons?: ProcedureLesson[];
  study?:StudyLink[];
  form?: { stage: Stage; focused?: boolean; items: { question: string; options: string[] }[] };
  feedback?: { stage: Stage; items: Feedback[] };
};
type Report = {
  assigned: number; acknowledged: number;
  checks: { stage: Stage; completed: number; missing: number; correct?: number; total?: number; misses?: number[] }[];
};
export function ProcedureReport({ spaceId, releaseId }: { spaceId: string; releaseId: string }) {
  const { data, error, reload } = useApiResource<{ report: Report }>(base(spaceId) + '/' + releaseId + '/report');
  if (error) return <p role="alert">Could not load results. <button className="set-btn" onClick={reload}>Retry</button></p>;
  const report = data?.report;
  if (!report) return <p role="status">Loading results…</p>;
  return <section className="mt-4 border-t border-set-border pt-3 text-sm tabular-nums" aria-label="Release results">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">Release results</h3>
      <button type="button" className="set-btn-ghost" onClick={reload}>Refresh results</button>
    </div>
    <p>{report.acknowledged} of {report.assigned} acknowledged</p>
    {!!report.checks.length && <p className="text-set-dim">Each learner’s deadlines run from their assignment.</p>}
    {report.checks.map(c => {
      const most = Math.max(0, ...(c.misses ?? []));
      return <div key={c.stage} className="mt-2">
        <p>{labels[c.stage]} · {c.completed} of {report.assigned} submitted
          {c.missing > 0 && <> · {c.missing} missed</>}</p>
        {!!c.total && <p className="text-set-dim">{c.correct} of {c.total} first decisions correct
          {most > 0 && <> · Most missed was question {c.misses!.indexOf(most) + 1} ({most} missed)</>}</p>}
      </div>;
    })}
  </section>;
}

function status(c: Check) {
  if (c.state === 'upcoming') return 'opens ' + date(c.opensAt);
  if (c.state === 'open') return 'due by ' + date(c.closesAt);
  if (c.state === 'done') return c.total ? c.correct + ' of ' + c.total + ' correct' : 'completed';
  return c.state;
}

// This local rehearsal is only offered after a committed practice attempt.
// It never submits a second score or requests answers from a future check.
function Correction({ item, index }: { item: Feedback; index: number }) {
  const [retry, setRetry] = useState(false);
  const [choice, setChoice] = useState('');
  if (retry && item.retryOptions) return <fieldset className="space-y-1">
    <legend className="font-semibold">{index}. {item.question}</legend>
    <p className="text-set-dim">Try again for yourself. This won’t change your scores.</p>
    {item.retryOptions.map(option => <button key={option} type="button"
      className="set-btn mr-2 min-h-11" onClick={() => setChoice(option)}>{option}</button>)}
    {choice && <p role="status">{choice === item.action ? 'Correct' : 'Review this action'} · {item.action}. {item.explanation}</p>}
  </fieldset>;
  return <div>
    <p>{index}. {item.question}</p>
    <p className="font-semibold">{item.correct ? 'Correct' : 'Review this action'} · {item.action}</p>
    <p>{item.explanation}</p>
    {item.retryOptions && <button type="button" className="set-btn min-h-11" onClick={() => setRetry(true)}>
      Practice this decision again
    </button>}
  </div>;
}

// Refocusing a tab refreshes the list. Reopen the detail when the server
// advances the window, preserving in-progress choices on ordinary refreshes.
export function taskWindowKey(checks: Pick<Check, 'stage' | 'state'>[]) {
  return checks.find(c => c.state === 'open')?.stage ?? 'review';
}

function ReadLessons({task,busy,acknowledge}: {task:Detail; busy:boolean; acknowledge:(index?:number)=>void}) {
  const [earlier, setEarlier] = useState<number>();
  const lessons = task.lessons ?? [];
  const multi = lessons.length > 1;
  const completed = task.lessonsDone ?? 0;
  const next = Math.min(completed, lessons.length - 1);
  const index = earlier ?? next;
  const lesson = lessons[index];
  const heading = useRef<HTMLHeadingElement>(null);
  const prior = useRef(index);
  useLayoutEffect(() => {
    if (prior.current !== index) heading.current?.focus();
    prior.current = index;
  },[index]);
  return <section className="min-w-0 space-y-3">
    {multi && <>
      <LessonPicker lessons={lessons} index={index} completed={completed} disabled={busy} select={setEarlier} />
      <h3 ref={heading} tabIndex={-1} className="set-display scroll-mt-16 text-2xl focus:outline-none">
        {lesson.title}
      </h3>
    </>}
    <div key={index} className="prose-set min-w-0 text-base leading-relaxed">
      {lessonBody(lesson?.markdown ?? task.markdown ?? '',lesson?.content)}
    </div>
    {!task.acknowledgedAt && (index < next
      ? <button className="set-btn min-h-11" disabled={busy} onClick={()=>setEarlier(undefined)}>Resume lesson {next+1}</button>
      : <button className="set-btn-primary min-h-11" disabled={busy} onClick={()=>{
        setEarlier(undefined);
        acknowledge(multi ? index : undefined);
      }}>{busy ? 'Saving…' : multi ? 'Acknowledge lesson '+(index+1) : 'Acknowledge this update'}</button>)}
  </section>;
}

function ReadTask({ url, onChange,spaceId }: { url: string; onChange: () => void; spaceId:string }) {
  const { data, error, loading, update, reload } = useApiResource<{ task: Detail }>(url);
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const task = data?.task;
  const form = task?.form;
  useEffect(() => { setAnswers({}); }, [form?.stage]);
  if (error) return <p role="alert">Could not open the task. <button className="set-btn" onClick={reload}>Retry</button></p>;
  if (!task || loading) return <p role="status">Loading procedure…</p>;
  if (!task.active) return <p>This assignment is closed. Open the current procedure before acting.</p>;
  async function submit(index?:number) {
    if (busy) return;
    setBusy(true);
    setProblem('');
    try {
      const result = await api.put<{ task: Detail }>(url, form
        ? { stage: form.stage, answers: form.items.map((_, i) => answers[i]) } : { stage: 'ack',index });
      update(() => result);
      onChange();
    } catch (e) {
      if (e instanceof ApiError && [403, 404, 409].includes(e.status)) {
        setProblem(e.message);
        reload();
        onChange();
      } else setProblem('Could not confirm your response. Submit the same choices again.');
    } finally { setBusy(false); }
  }
  return <div className="mt-2 max-w-prose space-y-3">
    {!form && task.markdown && <ReadLessons task={task} busy={busy} acknowledge={submit} />}
    {problem && <p className="text-set-err" role="alert">{problem}</p>}
    {form && <form aria-label={labels[form.stage]} onSubmit={event => { event.preventDefault(); void submit(); }}>
      <h4 className="font-semibold">{labels[form.stage]}</h4>
      <p className="mt-1 text-set-dim">{form.stage === 'practice'
        ? form.focused ? 'Revisit the decisions you missed. Your first score stays the same.'
          : 'Try the decisions again. Practice leaves your first score unchanged.'
        : 'Choose one action for each situation. Your first submission is final.'}</p>
      {form.items.map((item, i) => <fieldset className="mt-4 min-w-0" key={i} disabled={busy}>
        <legend className="font-medium">{i + 1}. {item.question}</legend>
        {item.options.map((option, n) => <label key={n} className="flex min-h-11 cursor-pointer items-center gap-3 py-1">
          <input type="radio" name={'decision-' + i} checked={answers[i] === n} required
            onChange={() => setAnswers(current => ({ ...current, [i]: n }))} />{option}
        </label>)}
      </fieldset>)}
      <button className="set-btn-primary mt-3 min-h-11" type="submit"
        disabled={busy || form.items.some((_, i) => answers[i] === undefined)}>
        {busy ? 'Saving…' : form.stage === 'practice' ? 'Check practice' : 'Submit decisions'}
      </button>
    </form>}
    {task.feedback && <div role="status" className="space-y-3">
      <h4 className="font-semibold">{labels[task.feedback.stage]} recorded</h4>
      {task.feedback.items.map((item, i) =>
        <Correction key={task.feedback!.stage + i} item={item} index={i + 1} />)}
    </div>}
    {task.acknowledgedAt && !form && !task.feedback &&
      <p role="status">Acknowledged {date(task.acknowledgedAt)}</p>}
    {!form && task.acknowledgedAt && <StudyLinks spaceId={spaceId} study={task.study} />}
  </div>;
}

export default function ProcedureTasks({ spaceId }: { spaceId: string }) {
  const schedule = useProcedureSchedule(spaceId);
  return <ProcedureTaskList spaceId={spaceId} schedule={schedule} />;
}

export function ProcedureTaskList({ spaceId, schedule }: {
  spaceId: string; schedule: ReturnType<typeof useProcedureSchedule>;
}) {
  const { search } = useLocation();
  const requested = new URLSearchParams(search).get('release');
  const [open, setOpen] = useState(requested);
  const { data, error, reload } = schedule;
  useEffect(() => { setOpen(requested); }, [requested]);
  useEffect(() => {
    function changed(event: Event) {
      const pathId = (event as CustomEvent).detail?.pathId;
      if (pathId && data?.tasks?.some(t => t.pathId === pathId && t.releaseId === open)) setOpen(null);
    }
    window.addEventListener('set:remote-page-update', changed);
    return () => window.removeEventListener('set:remote-page-update', changed);
  }, [data, open]);
  if (schedule.loading && !data) return <p role="status">Loading procedure updates…</p>;
  if (error) return <p role="alert">Could not load procedure updates. <button className="set-btn" onClick={reload}>Retry</button></p>;
  const tasks = data?.tasks?.filter(t => t.releaseId);
  if (!tasks?.length) return null;
  const current = tasks.filter(t => t.active).sort((a,b) =>
    Number(b.releaseId === requested) - Number(a.releaseId === requested));
  const history = tasks.filter(t => !t.active);
  return <section aria-label="Procedure updates" className="mb-6 text-sm [overflow-wrap:anywhere]">
    <h2 className="text-lg font-semibold">Procedure updates</h2>
    {current.map(t => <article key={t.releaseId} className="border-b border-set-border py-3">
      <button className="min-h-11 text-left text-base font-semibold underline underline-offset-4"
        aria-expanded={open === t.releaseId} onClick={() => setOpen(open === t.releaseId ? null : t.releaseId)}>
        {t.title}
      </button>
      <p className="text-set-dim">{t.acknowledgedAt ? 'Acknowledged' : (t.lessonCount ?? 1)>1
        ? (t.lessonsDone ?? 0)+' of '+t.lessonCount+' lessons acknowledged' : 'Read and acknowledge'} · Assigned {date(t.assignedAt)}</p>
      {t.checks.map(c => <p key={c.stage}>{labels[c.stage]} · {status(c)}</p>)}
      {open === t.releaseId && <ReadTask key={taskWindowKey(t.checks)} spaceId={spaceId}
        url={base(spaceId) + '/' + t.releaseId} onChange={reload} />}
      {!(open === t.releaseId && t.acknowledgedAt && t.checks.some(c => c.state === 'open')) &&
        <Link to={editionUrl(spaceId, t.pathId, t.editionId)} className="inline-flex min-h-11 items-center underline">View approved edition</Link>}
    </article>)}
    {!!history.length && <details className="mt-3" open={new URLSearchParams(search).get('history') === 'procedures' || history.some(t => t.releaseId === requested)}>
      <summary className="min-h-11 cursor-pointer">Previous assignments ({history.length})</summary>
      <p className="mb-3 text-set-dim">These results belong to earlier releases. Each new release has its own checks.</p>
      {history.map(t => <div className="mb-3" key={t.releaseId}>
        <Link className="underline" to={editionUrl(spaceId, t.pathId, t.editionId)}>History · {t.title}</Link>
        <p>Assigned {date(t.assignedAt)} · {t.acknowledgedAt ? 'Acknowledged' : 'Closed'}
          {(t.lessonCount ?? 1)>1 && <> · {t.lessonsDone} of {t.lessonCount} lessons</>}</p>
        {t.checks.map(c => <p key={c.stage}>{labels[c.stage]} · {status(c)}</p>)}
      </div>)}
    </details>}
  </section>;
}
