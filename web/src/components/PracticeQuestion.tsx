import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen } from 'lucide-react';
import { lessonUrl } from '../lib/learningPaths';
import type { PracticePrompt } from '../lib/extraPractice';

interface Props {
  spaceId: string;
  card: PracticePrompt;
  children: ReactNode;
}

/** The answer is local to one prompt and is never passed to the controls. */
export default function PracticeQuestion({ spaceId, card, children }: Props) {
  const [draft, setDraft] = useState('');
  const [revealed, setRevealed] = useState(false);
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

  return <section className="min-w-0 pt-6 break-words" aria-labelledby="recall-question">
    <div className="text-sm text-set-dim">{card.pathTitle} <span aria-hidden> / </span> {card.pageTitle}</div>
    <h2 ref={question} tabIndex={-1} id="recall-question"
      className="mt-3 text-xl sm:text-2xl font-semibold leading-snug whitespace-pre-wrap focus:outline-none">
      {card.question}
    </h2>
    {!revealed ? <>
      <label className="mt-6 block text-sm font-medium">Your answer <span className="text-set-dim font-normal">(optional)</span>
        <textarea value={draft} onChange={e => setDraft(e.target.value)} rows={4} maxLength={4000}
          placeholder="Try answering from memory." autoComplete="off" spellCheck={false}
          className="set-input mt-2 block resize-y max-md:text-base" aria-describedby="practice-local" />
      </label>
      <p id="practice-local" className="mt-2 text-sm text-set-dim">Your notes stay here and clear when you move on.</p>
      <button type="button" className="set-btn-primary mt-5 min-h-11 w-full sm:w-auto"
        onClick={() => setRevealed(true)}>Show answer</button>
    </> : <>
      {draft.trim() && <div className="mt-5 text-sm">
        <p className="font-medium text-set-dim">Your answer</p>
        <p className="mt-1 whitespace-pre-wrap">{draft}</p>
      </div>}
      <div className="mt-5 border-l-2 border-set-accent pl-4">
        <h3 tabIndex={-1} ref={answer} className="text-sm font-medium text-set-dim focus:outline-none">Lesson answer</h3>
        <p className="mt-1 whitespace-pre-wrap leading-relaxed">{card.answer}</p>
      </div>
      <Link className="mt-2 inline-flex min-h-11 items-center gap-2 text-sm hover:underline underline-offset-4"
        to={lessonUrl(spaceId, card.pathId, card.pageId, card.index)}><BookOpen size={15} aria-hidden /> Review lesson</Link>
      <div ref={choices}>{children}</div>
    </>}
  </section>;
}
