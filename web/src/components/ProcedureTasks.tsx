import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { CalendarDays, Check as CheckIcon, ChevronDown } from 'lucide-react';
import './procedureReader.css';
import { DecisionQueue, draftMessage, type DecisionForm } from '../lib/decisionDraft';
import { api, ApiError, getToken } from '../lib/api';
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
  form?: DecisionForm;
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
  return <div className="procedure-correction">
    <p>{index}. {item.question}</p>
    <p className={'font-semibold '+(item.correct?'text-set-ok':'text-set-warn')}>{item.correct ? 'Correct' : 'Review this action'} · {item.action}</p>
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

function DecisionFields({url,form,session,busy,send,reload}:{
  url:string;form:DecisionForm;session:string;busy:boolean;send:(body:object)=>void;reload:()=>void;
}) {
  const [,render]=useState(0);
  const [queue]=useState(()=>new DecisionQueue(form,async input=>{
    if(!session||session!==getToken()) throw new ApiError(403,'Session changed.');
    return api.put(url,input);
  },()=>render(i=>i+1)));
  const {state,choices,complete}=queue.read();
  const answered=choices.filter(c=>c!==null).length;
  return <form className="procedure-check" aria-label={labels[form.stage]} onSubmit={event => { event.preventDefault();
      const body=queue.submission();
      if(body&&!busy) send(body); }}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 tabIndex={-1} className="text-xl font-semibold">{labels[form.stage]}</h2>
        <span className="text-sm tabular-nums text-set-dim">{answered} of {form.items.length} answered</span>
      </div>
      <p className="mt-1 text-sm text-set-dim">
        {state==='restored' && <span role="status">{draftMessage.restored} </span>}
        {form.stage === 'practice'
        ? form.focused ? 'Revisit the decisions you missed. Your first score stays the same.'
          : 'Try the decisions again. Practice leaves your first score unchanged.'
        : 'Your first submission is final.'}</p>
      {form.items.map((item, i) => <fieldset className="mt-6 min-w-0" key={i} disabled={busy||state==='conflict'}>
        <legend className="mb-1.5 text-base font-semibold">{i + 1}. {item.question}</legend>
        {item.options.map((option, n) => <label key={n} className="procedure-option" data-picked={choices[i]===n}>
          <input type="radio" name={'decision-' + i} checked={choices[i] === n} required
            onChange={() => void queue.pick(i,n)} />{option}
        </label>)}
      </fieldset>)}
      <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <span role="status" className="text-set-dim">{state!=='restored' && draftMessage[state]}</span>
        {state==='failed'&&<button type="button" className="min-h-11 underline" onClick={()=>void queue.flush()}>Retry draft</button>}
        {state==='conflict'&&<button type="button" className="min-h-11 underline" onClick={reload}>Reopen check</button>}
      </div>
      <button className="set-btn-primary mt-3 min-h-11 max-sm:w-full" type="submit"
        disabled={busy||!complete}>
        {busy ? 'Saving…' : form.stage === 'practice' ? 'Check practice' : 'Submit decisions'}
      </button>
    </form>;
}

function ReadTask({ url, onChange, spaceId, stage }: {
  url: string; onChange: () => void; spaceId: string; stage: ReturnType<typeof taskWindowKey>;
}) {
  const { data, error, loading, update, reload } = useApiResource<{ task: Detail }>(url);
  const [session]=useState(()=>typeof window==='undefined'?'':getToken());
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const task = data?.task;
  const form = task?.form;
  const body = useRef<HTMLDivElement>(null);
  const advance = useRef(false);
  const previousStage = useRef(stage);
  // A submission already returned the next window. Remounting here would
  // discard focus and fetch the same result a second time. A change from
  // another device or a new practice window still needs a fresh detail.
  useLayoutEffect(() => {
    if (previousStage.current === stage) return;
    previousStage.current = stage;
    if (!task || taskWindowKey(task.checks) !== stage) reload();
  }, [stage, task, reload]);
  useLayoutEffect(()=>{
    if (!advance.current || !task) return;
    advance.current=false;
    const heading = body.current?.querySelector<HTMLElement>('h2[tabindex="-1"]');
    if (!heading) return;
    heading.focus({ preventScroll: true });
    const reader = heading.closest('.procedure-reader');
    const nearTitle = reader && heading.getBoundingClientRect().top - reader.getBoundingClientRect().top < window.innerHeight / 2;
    (nearTitle ? reader : heading).scrollIntoView({ block: 'start' });
  },[task]);
  if (error) return <p role="alert">Could not open the task. <button className="set-btn" onClick={reload}>Retry</button></p>;
  if (!task || loading) return <p role="status">Loading procedure…</p>;
  if (!task.active) return <p>This assignment is closed. Open the current procedure before acting.</p>;
  async function submit(index?:number,decisions?:object) {
    if (busy) return;
    setBusy(true);
    setProblem('');
    try {
      if(!session||session!==getToken()) throw new ApiError(403,'Reopen the assignment in your session.');
      const result = await api.put<{ task: Detail }>(url,decisions??{stage:'ack',index});
      if(session!==getToken()) return;
      advance.current=true;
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
  return <div ref={body} className="mt-2 max-w-prose space-y-3">
    {!form && task.markdown && <ReadLessons task={task} busy={busy} acknowledge={submit} />}
    {problem && <p className="text-set-err" role="alert">{problem}</p>}
    {form&&<DecisionFields key={task.releaseId+form.stage} url={url} form={form} session={session}
      busy={busy} send={body=>void submit(undefined,body)} reload={reload}/>}
    {task.feedback && <div role="status" className="space-y-3">
      <h2 tabIndex={-1} className="text-xl font-semibold">{labels[task.feedback.stage]} recorded</h2>
      <p>{task.feedback.items.filter(item=>item.correct).length} of {task.feedback.items.length} correct</p>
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

// A direct assignment link keeps the learner on one release. The task list
// still shows every assignment and its full schedule when comparing deadlines.
export function ProcedureAssignment({spaceId,releaseId}:{spaceId:string;releaseId:string}) {
  const schedule=useProcedureSchedule(spaceId);
  const task=schedule.data?.tasks?.find(t=>t.releaseId===releaseId);
  const next=task?.checks.find(c=>c.state==='open')??task?.checks.find(c=>c.state==='upcoming');
  const current=task&&!task.active?schedule.data?.tasks?.find(t=>t.active&&t.pathId===task.pathId):undefined;
  const tasks='/app/space/'+spaceId+'/tasks';
  return <section className="procedure-reader" aria-label="Procedure updates">
    {schedule.error?<p role="alert">Couldn’t check this assignment. <button className="set-btn" onClick={schedule.reload}>Retry</button></p>:
      !task ? schedule.loading ? <p role="status">Opening assignment…</p> :
        <p>This assignment is unavailable. Check My Tasks for your current assignments.</p> :
      <article>
        <header>
          <h1 className="set-display">{task.title}</h1>
          {!task.active?<p>This assignment is closed. These results belong to a previous release.</p>:
            <div className="procedure-status">
              <span>{task.acknowledgedAt?<><CheckIcon size={16} aria-hidden/>Acknowledged</>:
                (task.lessonCount??1)>1?'Assigned lessons':'Read and acknowledge'}</span>
              {next&&<span>{next.state==='open'?'Due '+date(next.closesAt):labels[next.stage]+' · '+status(next)}</span>}
            </div>}
        </header>
        {task.active?<ReadTask key={task.releaseId} stage={taskWindowKey(task.checks)} spaceId={spaceId}
          url={base(spaceId)+'/'+releaseId} onChange={schedule.reload}/>:
          current&&<Link to={tasks+'?release='+current.releaseId} className="set-btn-primary my-4 inline-flex min-h-11 items-center">
            Open current assignment
          </Link>}
        <details className="procedure-dates" open={!task.active}>
          <summary><CalendarDays size={17} aria-hidden/>Assignment and check dates<ChevronDown size={16} aria-hidden/></summary>
          <p>Assigned {date(task.assignedAt)}</p>
          {task.acknowledgedAt&&<p>Acknowledged {date(task.acknowledgedAt)}</p>}
          {task.checks.map(c=><p key={c.stage}>{labels[c.stage]} · {status(c)}</p>)}
          {!(task.active&&task.acknowledgedAt&&next?.state==='open')&&
            <Link to={editionUrl(spaceId,task.pathId,task.editionId)} className="inline-flex min-h-11 items-center underline">
              {task.active?'View approved edition':'View earlier edition'}</Link>}
        </details>
      </article>}
  </section>;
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
      {open === t.releaseId && <ReadTask key={t.releaseId} stage={taskWindowKey(t.checks)} spaceId={spaceId}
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
