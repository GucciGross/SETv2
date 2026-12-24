import { useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check, ListOrdered, Repeat2 } from 'lucide-react';
import { dailyRound, ratedAgain, sequenceSteps, type PlanHint, type Rating, type ScheduledCard } from '../lib/DailyRound';
import { lessonUrl, practiceTime, practiceUrl, reviewPlanUrl } from '../lib/learningPaths';
import ExtraPractice from './ExtraPractice';
import LearningMilestone from './LearningMilestone';
import { ScheduledQuestion } from './PracticeQuestion';

interface Props {
  spaceId: string;
  pathId?: string;
  cards: ScheduledCard[];
  hints?: PlanHint[];
  onStale: () => void;
  message: string;
}
type Result = { rating: Rating; dueAt: string };

export default function DailyChallenge({ spaceId, pathId, cards, hints, onStale, message }: Props) {
  // Freeze the selection until the learner leaves or a stale rating invalidates it.
  const [round] = useState(() => dailyRound(cards, hints, pathId));
  const [results, setResults] = useState<Result[]>([]);
  const [mode, setMode] = useState<'scheduled' | 'repeat' | 'sequence'>('scheduled');
  const [motion, setMotion] = useState(false);
  const [finished, setFinished] = useState(false);
  const summary = useRef<HTMLHeadingElement>(null);
  const current = round.at(results.length);
  const last = results.at(-1);
  const back = practiceUrl(spaceId, pathId);
  useLayoutEffect(() => {
    if (!current && mode === 'scheduled') summary.current?.focus();
  }, [current, mode]);

  function advance(dueAt?: string, rating?: Rating, pointer = false) {
    if (!dueAt || !rating) { onStale(); return; }
    setMotion(pointer);
    setFinished(results.length + 1 === round.length);
    setResults(previous => [...previous, { rating, dueAt }]);
  }

  // Bonus rounds are local and only available after every rating is confirmed.
  const misses = round.filter((_, index) => results[index]?.rating === 'again');
  const replay = !current && [...misses, ...round].map(card => ({
    question: card.question, steps: sequenceSteps(card.answer),
  })).find(item => item.steps);
  if (mode === 'repeat') return <ExtraPractice spaceId={spaceId}
    questions={misses.map(({ version, intervals, mode, ...prompt }) => ({
      ...prompt, guided: mode === 'retry' || mode === 'guided',
    }))} onEnd={() => { setFinished(false); setMode('scheduled'); }} />;
  if (mode === 'sequence' && replay && replay.steps) return <Sequence steps={replay.steps}
    question={replay.question} onEnd={() => { setFinished(false); setMode('scheduled'); }} />;

  return <div className="set-view !max-w-[47rem] text-set-text">
    <Link className="inline-flex min-h-11 items-center gap-1.5 text-sm text-set-dim hover:text-set-text" to={back}>
      <ArrowLeft size={15} aria-hidden />Back to practice
    </Link>
    <header className="mt-3 sm:mt-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h1 className="set-display text-4xl sm:text-[2.625rem]">Daily challenge</h1>
        <span className="set-kicker tabular-nums" role="status">
          {current ? `Question ${results.length + 1} of ${round.length}` : `${results.length} of ${round.length} reviewed`}
        </span>
      </div>
      <div aria-hidden className="mt-4 flex gap-1.5">
        {round.map((card, i) => <div key={card.version} className="relative h-1 flex-1 overflow-hidden rounded-full bg-set-border">
          <span className={`absolute inset-0 ${results[i] ? 'bg-set-ok' : 'bg-set-accent'} ${motion ? 'motion-safe:transition-[clip-path] ease-out' : ''}`}
            style={{ clipPath: i <= results.length ? 'inset(0)' : 'inset(0 100% 0 0)' }} />
        </div>)}
      </div>
      {current && <p className="mt-3 text-sm text-set-dim" role="status">
        {last ? <>Review saved · Returns <time dateTime={last.dueAt}>{practiceTime(last.dueAt)}</time>
          {last.rating === 'again' && '. You can retry it at the end.'}</>
          : message || <>{ratedAgain(current, hints) ? 'You rated this one Again last time.' : 'Try each question from memory.'}
            {' '}Your ratings set the next review.</>}
      </p>}
    </header>
    {current ? <ScheduledQuestion key={current.version} card={current} spaceId={spaceId} advance={advance} /> :
      <section className="mt-7" data-lesson-motion={motion}>
        <h2 ref={summary} tabIndex={-1} className="text-2xl font-semibold focus:outline-none">Round complete</h2>
        {finished && <LearningMilestone spaceId={spaceId} message="You finished your daily challenge!"/>}
        <p className="mt-2 text-set-dim">
          {misses.length ? 'Give the questions you rated Again another try. Your review times will stay the same.'
            : 'All reviews saved. Check your next review times below.'}
        </p>
        <div className="mt-5 flex flex-wrap items-center gap-3 text-sm">
          {!!misses.length && <button type="button" className="set-btn-primary inline-flex min-h-11 items-center gap-2"
            onClick={() => setMode('repeat')}><Repeat2 size={16} aria-hidden />
            Retry {misses.length} {misses.length === 1 ? 'question' : 'questions'}
          </button>}
          {replay && <button type="button" className="set-btn inline-flex min-h-11 items-center gap-2"
            onClick={() => setMode('sequence')}><ListOrdered size={16} aria-hidden />Rebuild the steps</button>}
          <Link to={back} className={`inline-flex min-h-11 items-center gap-2 ${misses.length ? 'font-medium hover:underline' : 'set-btn-primary'}`}>
            Continue practice<ArrowRight size={16} aria-hidden />
          </Link>
        </div>
        <h3 className="set-kicker mt-7">Next reviews</h3>
        <ul className="mt-2 divide-y divide-set-border border-y border-set-border text-sm">
          {round.map((card, i) => <li key={card.version} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3">
            <Link className="min-w-0 flex-1 basis-64 break-words font-medium underline-offset-4 hover:underline"
              to={lessonUrl(spaceId, card.pathId, card.pageId, card.index)}>
              {!pathId && card.pathTitle + ' · '}Step {card.index + 1} · {card.pageTitle}
            </Link>
            <span className="text-set-dim"><span className="capitalize">{results[i].rating}</span> ·{' '}
              <time dateTime={results[i].dueAt}>{practiceTime(results[i].dueAt)}</time>
            </span>
          </li>)}
        </ul>
        <Link to={reviewPlanUrl(spaceId, pathId)} className="mt-2 inline-flex min-h-11 items-center text-sm underline underline-offset-4">Review plan</Link>
      </section>}
  </div>;
}

function Sequence({ steps, question, onEnd }: { steps: string[]; question: string; onEnd: () => void }) {
  const [order] = useState(() => {
    const indices = steps.map((_, index) => index);
    for (let i = indices.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [indices[i], indices[j]] = [indices[j], indices[i]];
    }
    if (indices.every((item, index) => item === index)) indices.reverse();
    return indices;
  });
  const [next, setNext] = useState(0);
  const [miss, setMiss] = useState<number>();
  const done = next === steps.length;
  const title = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => { title.current?.focus(); }, []);
  return <div className="set-view !max-w-[47rem] text-set-text">
    <p className="set-kicker">Daily challenge · Bonus round</p>
    <h1 ref={title} tabIndex={-1} className="set-display mt-2 text-4xl focus:outline-none">Rebuild the steps</h1>
    <p className="mt-4 break-words">{question}</p>
    <p className="mt-2 text-sm text-set-dim">Choose the steps in the order shown in the lesson. Review times stay the same.</p>
    <p role="status" className="mt-5 font-semibold">{done ? 'Sequence complete' :
      <>{miss != null && 'That step comes later. '}Choose step {next + 1} of {steps.length}</>}</p>
    <div className="mt-3 grid gap-2">
      {(done ? steps.map((_, i) => i) : order).map(i =>
        <button key={i} type="button" aria-disabled={i < next}
          className={`set-btn flex min-h-12 items-center gap-3 !whitespace-normal !text-left aria-disabled:cursor-default aria-disabled:!bg-transparent ${miss === i ? '!border-set-warn' : ''}`}
          onClick={() => {
            if (i < next) return;
            if (i > next) { setMiss(i); return; }
            setMiss(undefined);
            setNext(next + 1);
          }}>
          <span className="flex w-9 shrink-0 items-center gap-1 text-set-ok">{i < next && <><Check size={15} aria-hidden />{i + 1}.</>}</span>
          <span className="min-w-0 break-words">{steps[i]}</span>
        </button>)}
    </div>
    <button type="button" onClick={onEnd} className="set-btn-primary mt-5 min-h-11">Back to results</button>
  </div>;
}
