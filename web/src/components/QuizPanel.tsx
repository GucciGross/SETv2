import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { useApp } from '../stores/app';
import { type AttemptSummary, type Attempt, type Question, type Session, quizClock, scoreLabel } from '../lib/quiz';
import type { StudyDeck } from '../lib/useCurrentDeck';
import { InlineQuiz } from './A2UI';
import QuizRun from './QuizRun';
import { GradingPanel, QuizSettings } from './QuizTeaching';

type Screen = { kind: 'lobby' | 'practice' } | { kind: 'running'; attempt: Session } | { kind: 'review'; result: Attempt };

export default function QuizPanel({ deck, attempts, refresh }: { deck: StudyDeck; attempts: AttemptSummary[]; refresh: () => void }) {
  const space = useApp(state => state.spaces.find(s => s.id === state.currentSpaceId));
  const editor = space?.role === 'owner' || space?.role === 'editor';
  const [screen, setScreen] = useState<Screen>({ kind: 'lobby' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const content = useRef<HTMLDivElement>(null);
  const last = useRef(screen.kind);
  const settings = deck.settings ?? {};
  const bank: Question[] = Array.isArray(deck.items) ? deck.items : deck.items?.items ?? [];
  const practice = bank.length > 0 && bank.every(q => Array.isArray(q.options) && Number.isInteger(q.answerIndex));
  const assessed = !!(settings.shuffle || settings.shuffleOptions || settings.timeLimitSec || settings.attemptLimit || settings.drawCount);
  const active = attempts.find(a => a.status === 'in_progress');
  const completed = attempts.filter(a => a.status !== 'in_progress');
  const left = settings.attemptLimit ? Math.max(0, settings.attemptLimit - completed.length) : null;
  const count = Math.min(bank.length, settings.drawCount || bank.length);

  useEffect(() => {
    if (last.current === screen.kind) return;
    last.current = screen.kind;
    const first = content.current;
    first?.focus({ preventScroll: true });
    first?.scrollIntoView({ block: 'start' });
  }, [screen.kind]);

  async function open(id?: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      if (id) {
        const { attempt } = await api.get<{ attempt: Attempt }>('/attempts/' + id);
        setScreen(attempt.status === 'in_progress' ? { kind: 'running', attempt } : { kind: 'review', result: attempt });
      } else {
        const { attempt } = await api.post<{ attempt: Session }>('/decks/' + deck.id + '/attempts');
        setScreen({ kind: 'running', attempt });
      }
    } catch (reason) {
      setError(reason instanceof ApiError && reason.status < 500 ? reason.message : 'Couldn’t open the attempt. Check your connection and try again.');
      refresh();
    } finally { setBusy(false); }
  }

  function lobby() {
    setScreen({ kind: 'lobby' });
    setError('');
    refresh();
  }

  return <div ref={content} tabIndex={-1} className="scroll-mt-24 space-y-5 focus:outline-none">
    {screen.kind === 'lobby' && <>
      <section className="set-card p-4 sm:p-5">
        <h2 className="text-lg font-semibold">{deck.practiceOnly ? 'Private practice' : assessed ? 'Assessed quiz' : 'Quiz'}</h2>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-set-dim">
          <span>{count} {count === 1 ? 'question' : 'questions'}{count < bank.length && ' from a bank of ' + bank.length}</span>
          {!!settings.timeLimitSec && <span>{quizClock(settings.timeLimitSec * 1000)} time limit</span>}
          {left !== null && !active && <span>{left} {left === 1 ? 'attempt' : 'attempts'} left</span>}
          {settings.shuffle && <span>Shuffled questions</span>}
          {settings.shuffleOptions && <span>Shuffled options</span>}
        </div>
        <p className="my-3 text-sm leading-relaxed text-set-dim">
          {active ? 'Your saved answers are ready to resume.' : deck.practiceOnly
            ? 'Your answers and score stay in this tab.' : 'SET records your answers and score.'}
          {active?.deadline && ' Deadline: ' + new Date(active.deadline).toLocaleString()}
          {!deck.practiceOnly && bank.some(q => q.type === 'open') && ' An instructor grades written answers.'}
        </p>
        <div className="flex flex-wrap gap-2">
          <button className="set-btn-primary min-h-11" disabled={busy || !count || (!active && left === 0)}
            onClick={() => deck.practiceOnly ? setScreen({ kind: 'practice' }) : open()}>
            {active ? 'Resume attempt' : left === 0 ? 'Attempt limit reached' : deck.practiceOnly ? 'Start practice'
              : assessed ? 'Start attempt' : 'Start recorded attempt'}
          </button>
          {!deck.practiceOnly && practice && (!assessed || editor) &&
            <button className="set-btn min-h-11" onClick={() => setScreen({ kind: 'practice' })} disabled={busy}>Instant-feedback practice</button>}
        </div>
        {busy && <p role="status" className="mt-2 text-sm">Opening attempt…</p>}
        {error && <p role="alert" className="mt-2 text-sm text-set-err">{error}</p>}
        {!!completed.length && <section className="mt-5">
          <h3 className="mb-2 text-sm font-semibold">My attempts</h3>
          <ul className="divide-y divide-set-border border-t border-set-border">
            {completed.map(a => <li key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1 text-sm">
              <span className="min-w-32 flex-1 text-set-dim">{new Date(a.started_at).toLocaleString()}</span>
              <span>{scoreLabel(a)}{a.late && ' · Late'}</span>
              <button className="min-h-11 text-set-accent underline" disabled={busy} onClick={() => open(a.id)}>Review</button>
            </li>)}
          </ul>
        </section>}
      </section>
      {!deck.practiceOnly && (editor || space?.permissions?.includes('decks')) &&
        <QuizSettings deckId={deck.id} settings={settings} onChanged={refresh}/>}
      {!deck.practiceOnly && (editor || space?.permissions?.includes('grading')) && <GradingPanel deckId={deck.id} />}
    </>}
    {screen.kind === 'practice' && <>
      <button className="set-btn-ghost min-h-11" onClick={lobby}>Leave practice</button>
      <InlineQuiz lessons={deck.procedure?.lessons} props={{ title: 'Practice', items: bank }}/>
    </>}
    {screen.kind === 'running' && <QuizRun session={screen.attempt} review={result => setScreen({ kind: 'review', result })}/>}
    {screen.kind === 'review' && <Results result={screen.result} back={lobby}/>}
  </div>;
}

function Results({ result, back }: { result: Attempt; back: () => void }) {
  return <section aria-label="Quiz results">
    <header className="mb-4 flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-xl font-semibold">Results</h2>
      <button className="set-btn min-h-11" onClick={back}>Back to quiz</button>
    </header>
    <p role="status" className="mb-3 text-lg font-semibold tabular-nums">
      {scoreLabel(result)}
      {result.final_score == null ? <span className="ml-2 text-sm font-normal text-set-dim">
        {Number(result.auto_score)} automatic points
      </span> : result.total_points > 0 &&
        <span className="ml-2 text-sm text-set-dim">{Math.round(result.final_score / result.total_points * 100)}%</span>}
      {result.late && <span className="ml-2 text-sm text-set-warn">Submitted late</span>}
    </p>
    <ol className="divide-y divide-set-border border-y border-set-border">
      {result.items.map((item, i) => {
        const value = result.answers?.[i];
        const grade = result.manual?.find(g => g.index === i);
        const written = item.type === 'open';
        const correct = !written && value === item.answerIndex;
        const choice = typeof value === 'number' ? item.options?.[value] : value;
        return <li key={i} className="space-y-2 py-4 text-sm">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="min-w-36 flex-1 text-base font-semibold">{i + 1}. {item.question}</h3>
            {written ? <span className="text-set-dim">{grade ? grade.score + ' / ' + item.points : 'Awaiting grading'}</span>
              : <span className={correct ? 'text-set-ok' : 'text-set-err'}>{correct ? 'Correct' : 'Incorrect'}</span>}
          </div>
          <p className="whitespace-pre-wrap"><strong>Your answer</strong> · {choice || 'Unanswered'}</p>
          {written && item.answerReference && <p><strong>Expected</strong> · {item.answerReference}</p>}
          {!written && !correct && item.answerIndex != null && <p><strong>Correct answer</strong> · {item.options?.[item.answerIndex]}</p>}
          {item.explanation && <p className="text-set-dim">{item.explanation}</p>}
          {grade?.feedback && <p className="whitespace-pre-wrap border-l-2 border-set-accent pl-3"><strong>Instructor feedback</strong> · {grade.feedback}</p>}
        </li>;
      })}
    </ol>
  </section>;
}
