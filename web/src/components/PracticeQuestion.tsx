import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { ratings, recallCue, sameTerm, type Rating, type ScheduledCard } from '../lib/DailyRound';
import './learningMotion.css';
import { lessonUrl } from '../lib/learningPaths';
import type { PracticePrompt } from '../lib/extraPractice';

interface Props {
  spaceId: string;
  card: PracticePrompt;
  mode?: ScheduledCard['mode'];
  children: ReactNode;
}

function GuidedRecall({ cue, finish, requested }: {
  cue: NonNullable<ReturnType<typeof recallCue>>;
  finish: (matched: boolean) => void;
  requested: boolean;
}) {
  const [guess, setGuess] = useState('');
  const [correction, setCorrection] = useState(false);
  const feedback = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => { if (correction) feedback.current?.focus(); }, [correction]);
  const { before, after, term } = cue;
  const letters = Array.from(term);
  const standalone = !/[\p{L}\p{N}]/u.test(before + after);

  return <form className="mt-6" onSubmit={event => {
    event.preventDefault();
    if (correction) finish(false);
    else if (sameTerm(guess, term)) finish(true);
    else if (guess.trim()) setCorrection(true);
  }}>
    <p className="set-kicker">Guided recall</p>
    <p id="practice-clue" className="mt-2 whitespace-pre-wrap border-l-2 border-set-accent pl-4 text-lg leading-relaxed">
      {correction ? <>{before}<strong>{term}</strong>{after}</> : standalone
        ? <>{letters.length > 2 && <>Starts with “{letters[0]}” · </>}{letters.length} {letters.length === 1 ? 'character' : 'characters'}</>
        : <>{before}<span aria-label="blank" role="img" className="inline-block w-16 border-b-2 border-set-accent" />{after}</>}
    </p>
    {correction ? <p ref={feedback} tabIndex={-1} className="mt-4 text-sm focus:outline-none">
      The lesson uses “{term}”. Read it once, then recall the answer without the cue.
    </p> : <label className="mt-5 block text-sm font-semibold">
      {standalone ? 'Which term fits?' : 'Fill the gap using the lesson’s wording'}
      <input className="set-input mt-2 block px-4 py-3 text-base" value={guess} maxLength={100}
        autoFocus={requested} autoComplete="off" autoCapitalize="none" spellCheck={false} aria-describedby="practice-clue"
        onChange={event => setGuess(event.target.value)} />
    </label>}
    <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
      <button type="submit" className="set-btn-primary min-h-11 max-sm:w-full" disabled={!correction && !guess.trim()}>
        {correction ? 'Try from memory' : 'Check wording'}
      </button>
      {!correction && <button type="button" className="min-h-11 underline underline-offset-4 max-sm:w-full"
        onClick={() => finish(false)}>Skip cue</button>}
    </div>
  </form>;
}

/** The answer is local to one prompt and is never passed to the controls. */
export default function PracticeQuestion({ spaceId, card, mode, children }: Props) {
  const [draft, setDraft] = useState('');
  const [cue] = useState(() => mode === 'guided' || mode === 'retry' ? recallCue(card) : undefined);
  const [stage, setStage] = useState<'cue' | 'start' | 'matched' | 'recall'>(cue && mode === 'guided' ? 'cue' : 'start');
  const [revealed, setRevealed] = useState<'keyboard' | 'pointer'>();
  const question = useRef<HTMLHeadingElement>(null);
  const answer = useRef<HTMLHeadingElement>(null);
  const choices = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const target = revealed ? answer.current : question.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'nearest' });
    if (revealed && answer.current && choices.current) {
      const root = answer.current.closest('[data-scroll-root]');
      const bottom = choices.current.getBoundingClientRect().bottom;
      if (root && bottom - answer.current.getBoundingClientRect().top < root.clientHeight - 8) {
        choices.current.scrollIntoView({ block: 'nearest' });
      }
    }
  }, [revealed]);

  return <section className="min-w-0 break-words pt-6 sm:pt-9" aria-labelledby="recall-question">
    <div className="set-kicker flex flex-wrap items-baseline gap-x-2">
      <span>{card.pathTitle}</span><span aria-hidden> / </span><span>{card.pageTitle}</span>
    </div>
    <h2 ref={question} tabIndex={-1} id="recall-question"
      className="set-display mt-3 max-w-prose whitespace-pre-wrap text-[1.75rem] !leading-[1.2] focus:outline-none sm:text-[2.25rem]">
      {card.question}
    </h2>
    {stage === 'cue' && cue ? <GuidedRecall cue={cue} requested={mode === 'retry'}
      finish={matched => setStage(matched ? 'matched' : 'recall')} />
    : !revealed ? <>
      {stage === 'matched' && <p className="mt-4 text-sm text-set-ok" role="status">
        That matches the lesson. Now recall the full answer.
      </p>}
      {mode === 'apply' && <p className="mt-4 border-l-2 border-set-accent pl-4">
        <strong>Put it to work.</strong> Give your answer, then describe a situation where you’d use it.
      </p>}
      {mode === 'retry' && stage === 'start' && cue && <button type="button"
        className="mt-2 min-h-11 text-sm underline underline-offset-4" onClick={() => setStage('cue')}>Show a cue</button>}
      <label className="mt-7 block text-sm font-semibold">Your answer <span className="text-set-dim font-normal">(optional)</span>
        <textarea value={draft} onChange={e => setDraft(e.target.value)} rows={4} maxLength={4000}
          autoFocus={stage === 'matched' || stage === 'recall'}
          placeholder="Try answering from memory." autoComplete="off" spellCheck={false}
          className="set-input mt-2 block resize-y px-4 py-3 text-base leading-relaxed" aria-describedby="practice-local" />
      </label>
      <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-4">
        <p id="practice-local" className="flex-1 basis-64 text-sm text-set-dim">Your notes stay here and clear when you move on.</p>
        <button type="button" className="set-btn-primary min-h-11 max-sm:w-full"
          onClick={event => setRevealed(event.detail > 0 ? 'pointer' : 'keyboard')}>Show answer</button>
      </div>
    </> : <>
      {draft.trim() && <div className="mt-6 text-sm">
        <p className="set-kicker">Your answer</p>
        <p className="mt-1 whitespace-pre-wrap text-base leading-relaxed">{draft}</p>
      </div>}
      <div data-lesson-motion={revealed === 'pointer'} className="set-lesson-answer relative mt-6 pl-4">
        <h3 tabIndex={-1} ref={answer} className="set-kicker focus:outline-none">Lesson answer</h3>
        <p className="mt-1.5 whitespace-pre-wrap text-[1.0625rem] leading-relaxed">{card.answer}</p>
      </div>
      {mode === 'apply' && <p className="mt-3 text-sm text-set-dim">Which detail from the lesson guided your example?</p>}
      <Link className="mt-2 inline-flex min-h-11 items-center gap-2 text-sm font-medium underline-offset-4 hover:underline"
        to={lessonUrl(spaceId, card.pathId, card.pageId, card.index)}><BookOpen size={15} aria-hidden /> Review lesson</Link>
      <div ref={choices} className="mt-3 border-t border-set-border">{children}</div>
    </>}
  </section>;
}

function interval(minutes: number) {
  if (minutes < 1440) return minutes + ' min';
  return minutes === 1440 ? '1 day' : minutes / 1440 + ' days';
}

export function ScheduledQuestion({ card, spaceId, advance }: { card: ScheduledCard; spaceId: string; advance: (next?: string, rating?: Rating, pointer?: boolean) => void }) {
  const [pending, setPending] = useState<Rating>();
  const [failed, setFailed] = useState<Rating>();
  const saving = useRef(false);
  const retry = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { if (failed) retry.current?.focus(); }, [failed]);

  async function rate(rating: Rating, pointer: boolean) {
    if (saving.current) return;
    saving.current = true;
    setPending(rating);
    try {
      const { index, pageId, version } = card;
      const { dueAt } = await api.post<{ dueAt: string }>('/paths/' + card.pathId + '/practice',
        { index, pageId, version, rating });
      advance(dueAt, rating, pointer);
    } catch (error) {
      if (error instanceof ApiError && [403, 404, 409].includes(error.status)) {
        advance();
        return;
      }
      saving.current = false;
      setPending(undefined);
      setFailed(rating);
    }
  }

  return <PracticeQuestion card={card} spaceId={spaceId} mode={card.mode}>
    <fieldset className="mt-5 min-w-0" disabled={!!pending || !!failed}>
      <legend className="font-semibold">How well did you remember?</legend>
      <p className="mt-1 text-sm text-set-dim">Choose when to practice this question again.</p>
      <div className="mt-4 grid grid-cols-3 gap-2 sm:gap-3">
        {ratings.map(rating => <button key={rating} type="button" aria-busy={pending === rating}
          className="set-btn group min-w-0 !px-1 !py-3 enabled:hover:!border-set-accent aria-busy:!border-set-accent aria-busy:!bg-set-accent/10"
          onClick={event => void rate(rating, event.detail > 0)}>
          <span className="font-semibold capitalize">{rating}</span>
          <span className="mt-1 block text-xs font-normal tabular-nums text-set-dim">{interval(card.intervals[rating])}</span>
        </button>)}
      </div>
    </fieldset>
    {pending && <p className="mt-3 text-sm" role="status">Saving review…</p>}
    {failed && !pending && <div className="mt-3 text-sm" role="alert">
      Could not confirm your review.
      <button ref={retry} className="ml-2 min-h-11 underline" onClick={event => void rate(failed, event.detail > 0)}>Retry review</button>
    </div>}
  </PracticeQuestion>;
}
