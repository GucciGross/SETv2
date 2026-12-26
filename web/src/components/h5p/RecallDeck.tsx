import { useId, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Plus, RotateCw, Trash2, Undo2 } from 'lucide-react';
import { activeBot } from '../../lib/botLooks';
import { useApp } from '../../stores/app';
import Mascot from '../Mascot';
import { useHomeScene } from '../scenery/Landscape';
import './recallDeck.css';

export type Card = { question: string; answer: string };
type Side = keyof Card;
type Props = { cards: Card[]; onChange: (cards: Card[]) => void };

export function RecallDeck({ cards, onChange }: Props) {
  const [current, select] = useState(0);
  const [side, turn] = useState<Side>('question');
  const [removed, remember] = useState<{ card: Card; at: number }>();
  const field = useRef<HTMLTextAreaElement>(null);
  const bot = useApp(activeBot);
  const userId = useApp(s => s.user?.id);
  const spaceId = useApp(s => s.currentSpaceId);
  const { scene } = useHomeScene(userId ?? '', spaceId ?? '');
  const copy = useId();
  const index = Math.min(current, cards.length - 1);
  const card = cards[index];
  if (!card) return null;
  const number = index + 1;
  const back = side === 'answer';
  const incomplete = cards.findIndex(c => !c.question.trim() || !c.answer.trim());
  const jump = (to: number, focus = false) => {
    select(to);
    turn('question');
    if (focus) requestAnimationFrame(() => field.current?.focus());
  };

  function edit(face: Side, value: string) {
    turn(face);
    onChange(cards.map((c, i) => i === index ? { ...c, [face]: value } : c));
  }

  return <div className="set-recall" role="group" aria-label="Recall cards">
    <div className="set-recall-layout">
      <div className="min-w-0">
        <div className="mb-2 flex items-center justify-between gap-1">
          <button type="button" className="set-btn-ghost grid size-11 place-items-center" aria-label="Previous card"
            disabled={!index} onClick={() => jump(index - 1)}><ChevronLeft size={18} aria-hidden/></button>
          <select className="set-input min-h-11 !w-auto !bg-transparent font-medium" aria-label="Go to card"
            value={index} onChange={e => jump(Number(e.currentTarget.value))}>
            {cards.map((c, i) => <option value={i} key={i}>
              Card {i + 1} of {cards.length}{(!c.question.trim() || !c.answer.trim()) ? ' · Incomplete' : ''}
            </option>)}
          </select>
          <button type="button" className="set-btn-ghost grid size-11 place-items-center" aria-label="Next card"
            disabled={number === cards.length} onClick={() => jump(index + 1)}><ChevronRight size={18} aria-hidden/></button>
        </div>
        <button type="button" className="set-recall-card" data-side={side} data-scenery={scene !== 'off'}
          aria-label={back ? 'Show question' : 'Show answer'} aria-describedby={copy}
          onClick={() => turn(back ? 'question' : 'answer')}>
          <span className="set-recall-land" aria-hidden>
            {bot.enabled !== false && <Mascot config={bot} size={40} still mood={back ? 'idle' : 'thinking'}/>}
            <span>{back ? 'Answer' : 'Question'}</span>
          </span>
          <span id={copy} className="set-recall-copy">{card[side].trim() || (back ? 'Add an answer' : 'Add a question')}</span>
          <span className="set-recall-turn"><RotateCw size={16} aria-hidden/>{back ? 'Show question' : 'Show answer'}</span>
        </button>
        <span className="sr-only" aria-live="polite">Card {number} of {cards.length}, {side}</span>
      </div>
      <div className="min-w-0 space-y-3">
        {(['question', 'answer'] as const).map(face => <label key={face} className="block min-w-0 font-medium">
          {face === 'question' ? 'Question' : 'Answer'} {number}
          <textarea ref={face === 'question' ? field : undefined} rows={3} required
            className="set-input mt-1.5 block w-full !text-base font-normal leading-relaxed"
            maxLength={face === 'question' ? 500 : 1000} value={card[face]}
            onChange={e => edit(face, e.target.value)} onFocus={() => turn(face)}/>
        </label>)}
        <div className="flex flex-wrap items-center gap-x-4">
          {cards.length < 12 && <button className="set-btn inline-flex min-h-11 items-center gap-1.5" type="button"
            onClick={() => { onChange([...cards, { question: '', answer: '' }]); jump(cards.length, true); }}>
            <Plus size={15} aria-hidden/> Add card
          </button>}
          {cards.length > 1 && <button type="button" className="inline-flex min-h-11 items-center gap-1.5 text-set-dim hover:text-set-err"
            aria-label={'Remove card ' + number} onClick={() => {
              remember({ card, at: index });
              onChange(cards.filter((_, i) => i !== index));
              jump(Math.min(index, cards.length - 2));
            }}><Trash2 size={15} aria-hidden/> Remove</button>}
          {removed && cards.length < 12 && <button className="inline-flex min-h-11 items-center gap-1.5 text-set-accent"
            type="button" onClick={() => {
              onChange([...cards.slice(0, removed.at), removed.card, ...cards.slice(removed.at)]);
              jump(removed.at);
              remember(undefined);
            }}><Undo2 size={15} aria-hidden/>Undo remove</button>}
        </div>
        {incomplete !== -1 && index !== incomplete && <button className="min-h-11 text-set-warn underline"
          type="button" onClick={() => jump(incomplete, true)}>Finish card {incomplete + 1}</button>}
      </div>
    </div>
  </div>;
}
