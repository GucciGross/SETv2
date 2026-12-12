import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, Check } from 'lucide-react';
import type { Recall } from '../lib/learningPaths';
import type { Lesson } from '../lib/trainingImport';
import { QuestionInputs } from './RecallFields';

export interface Suggestion {
  index: number;
  value: Recall;
}

interface Props {
  lessons: Lesson[];
  suggestions: Suggestion[];
  onKeep: (index: number, value: Recall) => void;
  onExit: (index: number) => void;
}

/** A suggestion stays out of the import payload until explicitly accepted.
 * The lesson order stays fixed during this review. */
export default function RecallReview({ lessons, suggestions, onKeep, onExit }: Props) {
  const [position, setPosition] = useState(0);
  const [value, setValue] = useState(suggestions[0].value);
  const heading = useRef<HTMLHeadingElement>(null);
  const current = suggestions[position];
  const lesson = lessons[current.index];

  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: 'start' });
  }, [position]);

  function advance(keep: boolean) {
    if (keep) onKeep(current.index, { question: value.question.trim(), answer: value.answer.trim() });
    const next = suggestions[position + 1];
    if (!next) return onExit(current.index);
    setPosition(position + 1);
    setValue(next.value);
  }

  return <section aria-labelledby="review-heading" className="pb-4">
    <button type="button" className="mb-2 inline-flex min-h-11 items-center gap-2 text-set-dim hover:text-set-text"
      onClick={() => onExit(current.index)}>
      <ArrowLeft size={16} aria-hidden /> Back to lessons
    </button>
    <h1 tabIndex={-1} ref={heading} id="review-heading"
      className="scroll-mt-16 text-xl font-semibold tabular-nums focus:outline-none">
      Review question {position + 1} of {suggestions.length}
    </h1>
    <p className="mt-1 text-sm text-set-dim">Check the wording against the lesson. Only questions you keep are added to the path.</p>
    <div className="mt-5 grid gap-5 border-y border-set-border py-5 md:grid-cols-2 md:gap-7">
      <div className="min-w-0">
        <h2 className="break-words font-medium">
          <span className="mr-2 text-set-dim">Lesson {current.index + 1}</span>{lesson.title}
        </h2>
        <div key={position} tabIndex={0} role="region" aria-label="Source text"
          className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words pr-2 leading-relaxed md:max-h-80">
          {lesson.markdown}
        </div>
      </div>
      <div className="min-w-0">
        <QuestionInputs value={value} onChange={setValue} />
        <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
          <button type="button" className="set-btn-ghost min-h-11 px-3" onClick={() => advance(false)}>Skip</button>
          <button type="button" className="set-btn-primary inline-flex min-h-11 items-center gap-2"
            disabled={!value.question.trim() || !value.answer.trim()} onClick={() => advance(true)}>
            <Check size={16} aria-hidden /> Keep question
          </button>
        </div>
      </div>
    </div>
  </section>;
}
