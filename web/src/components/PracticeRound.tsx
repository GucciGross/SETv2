import { useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, BookOpen, Check, RotateCcw } from 'lucide-react';
import { sameTerm } from '../lib/DailyRound';
import { activeBot } from '../lib/botLooks';
import type { PracticeCard, RoundTarget } from '../lib/sourceRound';
import { usePracticeExit } from './usePracticeExit';
import { useApp } from '../stores/app';
import Mascot from './Mascot';
import { useHomeScene } from './scenery/Landscape';
import './h5p/recallDeck.css';
import './sourceRound.css';

type Props = { cards: PracticeCard[]; target?: RoundTarget; saved: () => void; finish: () => void };

// An optional, ungraded exercise. Answers live only for the current card.
// Repeating a card places it at the end without changing scheduled reviews.
export default function PracticeRound({ cards, target, saved, finish }: Props) {
  const bot = useApp(activeBot);
  const userId = useApp(s => s.user?.id);
  const spaceId = useApp(s => s.currentSpaceId);
  const { scene } = useHomeScene(userId ?? '', spaceId ?? '');
  const resumed = target && 'revision' in target;
  const [queue, change] = useState(() => resumed ? target.remaining.map(i => cards[i]) : cards);
  const [turn, next] = useState(0);
  const [current, ...rest] = queue;
  const [guess, type] = useState('');
  const [open, reveal] = useState(false);
  const [hint, showHint] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const focus = useRef<HTMLParagraphElement>(null);
  const clue = useId();
  useLayoutEffect(() => {
    const target = current ? focus.current : title.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'nearest' });
  }, [turn, open, current]);

  function advance(items: PracticeCard[]) {
    change(items);
    next(t => t + 1);
    type('');
    reveal(false);
    showHint(false);
  }

  function check(event: FormEvent) {
    event.preventDefault();
    if (!open && guess.trim()) reveal(true);
  }

  const exit = usePracticeExit(spaceId, target, saved, () => advance([]), finish);
  if (exit.notice) return exit.notice;
  if (!current) return <div className="mt-4 text-center">
    {bot.enabled !== false && <div className="flex justify-center">
      <Mascot config={bot} size={72} still={bot.animate === false} mood="celebrating"/>
    </div>}
    <h3 ref={title} tabIndex={-1} className="set-display mt-3 text-2xl focus:outline-none">
      {cards.length} {cards.length === 1 ? 'card' : 'cards'} reviewed
    </h3>
    <p className="mt-2 text-set-dim">No score or course progress recorded.</p>
    <div className="mt-6 flex flex-wrap justify-center gap-2">
      {!resumed && <button type="button" className="set-btn inline-flex min-h-11 items-center gap-2"
        onClick={() => advance(cards)}><RotateCcw size={15} aria-hidden/>Practice again</button>}
      <button type="button" className="set-btn-primary min-h-11" onClick={finish}>Done</button>
    </div>
  </div>;

  const match = sameTerm(guess, current.word);
  const letters = Array.from(current.word);
  const left = cards.length - queue.length;
  return <div className="set-source-round">
    <div className="mb-2 flex items-center gap-3">
      <div aria-hidden className="flex flex-1 gap-1.5">
        {cards.map((_, i) => <span key={i} className={'h-1.5 flex-1 rounded-full ' +
          (i < left ? 'bg-set-ok' : i === left ? 'bg-set-accent' : 'bg-set-border')}/>)}
      </div>
      <span role="status" className="text-set-dim tabular-nums">{queue.length} left</span>
    </div>
    <div className="set-recall-card" data-side={open ? 'answer' : 'question'} data-scenery={scene !== 'off'}>
      <div className="set-recall-land">
        {bot.enabled !== false && <Mascot config={bot} size={42} still mood={open ? (match ? 'celebrating' : 'idle') : 'thinking'}/>}
        <span>{open ? 'Source' : 'Recall'}</span>
      </div>
      <p id={clue} ref={focus} tabIndex={-1} className="set-recall-copy focus:outline-none">
        <span>{current.before}{open ? <strong>{current.word}</strong> :
          <span className="set-round-blank" role="img" aria-label="missing word"/>}{current.after}</span>
      </p>
      {open && <Link to={current.to} className="set-recall-turn font-medium underline-offset-4 hover:underline">
        <BookOpen size={16} aria-hidden className="shrink-0"/>
        <span><span className="sr-only">Open source </span>{current.label}</span>
      </Link>}
    </div>
    {open ? <>
      <p role="status" className="mt-5 flex items-baseline gap-2 font-medium">
        {match ? <><Check size={16} className="shrink-0 text-set-ok" aria-hidden/>Exact match</> :
          guess.trim() ? <span>You wrote “{guess.trim()}”. The source uses “{current.word}”.</span> :
          <span>The missing word is “{current.word}”.</span>}
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className="set-btn min-h-11 flex-1" onClick={() => advance([...rest, current])}>
          {rest.length ? 'Repeat later' : 'Try again'}
        </button>
        <button type="button" className="set-btn-primary inline-flex min-h-11 flex-1 items-center justify-center gap-1"
          onClick={() => resumed && !rest.length ? exit.stop() : advance(rest)}>
          {rest.length ? 'Next card' : 'Finish'}<ArrowRight size={15} aria-hidden/>
        </button>
      </div>
    </> : <form onSubmit={check} className="mt-4">
      <label className="block font-medium">Missing word
        <input type="text" value={guess} onChange={e => type(e.currentTarget.value)} maxLength={80}
          aria-describedby={clue} autoComplete="off" autoCapitalize="off" spellCheck={false}
          className="set-input mt-1 block min-h-11 w-full text-base"/>
      </label>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3">
        {hint ? <span role="status" className="text-set-dim">Starts with {letters[0]} · {letters.length} letters</span>
          : <button type="button" className="min-h-11 text-set-accent hover:underline" onClick={() => showHint(true)}>Hint</button>}
        <button type="button" className="min-h-11 hover:underline" onClick={() => reveal(true)}>Show word</button>
        <button type="submit" className="set-btn-primary min-h-11" disabled={!guess.trim()}>Check word</button>
      </div>
      <p className="mt-3 text-set-dim">Your answer stays on this device. No score is saved.</p>
    </form>}
    {exit.pause(queue.map(card => cards.indexOf(card)))}
  </div>;
}
