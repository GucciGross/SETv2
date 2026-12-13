import { useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import PracticeQuestion from './PracticeQuestion';
import type { PracticePrompt } from '../lib/extraPractice';

interface Props {
  spaceId: string;
  questions: (PracticePrompt & { guided?: boolean })[];
  onEnd: () => void;
}

/** A voluntary pass through completed lessons. No scheduled-card versions,
 * interval controls or writes. Returning refreshes the real review queue. */
export default function ExtraPractice({ spaceId, questions, onEnd }: Props) {
  const [queue, setQueue] = useState(questions);
  const [turn, setTurn] = useState(0);
  const [card, ...rest] = queue;

  function next(repeat: boolean) {
    if (!repeat && !rest.length) { onEnd(); return; }
    setTurn(n => n + 1);
    setQueue(repeat ? [...rest, card] : rest);
  }

  return <div className="mx-auto w-full max-w-2xl p-4 sm:p-8 text-set-text">
    <button type="button" className="inline-flex min-h-11 items-center gap-1.5 text-sm text-set-dim hover:text-set-text" onClick={onEnd}>
      <ArrowLeft size={15} aria-hidden /> End session
    </button>
    <header className="mt-4 border-b border-set-border pb-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-2xl font-bold">Extra practice</h1>
        <span role="status" className="tabular-nums text-sm text-set-dim">{queue.length} left</span>
      </div>
      <p className="mt-2 text-sm text-set-dim">Your scheduled reviews stay the same.</p>
    </header>
    <PracticeQuestion key={turn} card={card} spaceId={spaceId} mode={card.guided ? 'guided' : undefined}>
      <div className="mt-5 flex flex-wrap gap-2">
        <button type="button" className="set-btn min-h-11 flex-1" onClick={() => next(true)}>
          {rest.length ? 'Repeat later' : 'Try again'}
        </button>
        <button type="button" className="set-btn-primary min-h-11 flex-1" onClick={() => next(false)}>Got it</button>
      </div>
    </PracticeQuestion>
  </div>;
}
