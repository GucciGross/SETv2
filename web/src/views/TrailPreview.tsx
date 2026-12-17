import { LookoutPrint } from '../components/LookoutPrint';
import { useState } from 'react';
import { ArrowRight, BookOpen, RotateCcw } from 'lucide-react';
import { TwoWayChoice } from './PublicEntry';

export default function TrailPreview() {
  const [stage, setStage] = useState<'lesson' | 'question' | 'answer'>('lesson');
  const lesson = stage === 'lesson';
  return (
    <section aria-label="Interactive learning example" className="overflow-hidden rounded-2xl border border-set-border bg-set-panel shadow-[0_10px_30px_-14px_rgb(var(--set-shadow)/0.24)]">
      <LookoutPrint />
      <div className="p-4 sm:p-6 lg:p-7">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
          <span className="set-kicker flex items-center gap-2">
            <BookOpen size={16} aria-hidden /><span className="hidden min-[390px]:inline">Field guide demo</span><span className="min-[390px]:hidden">Demo</span>
          </span>
          <div className="w-44 text-[.8125rem]">
            <TwoWayChoice label="Example view" options={['Lesson', 'Practice']} second={!lesson}
              onSelect={practice => setStage(practice ? 'question' : 'lesson')} />
          </div>
        </div>
        <div aria-live="polite" aria-atomic="true" className="min-h-[8rem] sm:min-h-[7.25rem]">
          <h2 className="set-display text-[1.85rem] sm:text-[2rem]">{lesson ? 'The trail log' : 'What goes in the log?'}</h2>
          <p className="mt-2 max-w-[46ch] text-[.965rem] leading-relaxed text-set-dim">
            {lesson ? 'Before you leave the lookout, write your route and expected return time in the trail log.'
              : stage === 'question' ? 'Try to remember both details before you check your answer.'
              : 'Your route and your expected return time.'}
          </p>
        </div>
        <button type="button" className="set-btn mt-1 inline-flex min-h-11 items-center gap-2"
          onClick={() => setStage(lesson ? 'question' : stage === 'question' ? 'answer' : 'lesson')}>
          {lesson ? 'Try a question' : stage === 'question' ? 'Show answer' : 'Read again'}
          {stage === 'answer' ? <RotateCcw size={15} aria-hidden /> : <ArrowRight size={15} aria-hidden />}
        </button>
      </div>
    </section>
  );
}
