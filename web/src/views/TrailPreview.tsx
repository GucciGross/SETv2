import { useId, useState } from 'react';
import { ArrowRight, BookOpen, RotateCcw } from 'lucide-react';
import { TwoWayChoice } from './PublicEntry';

/** A two-ink field-guide print. Reference one hand-cut tree at different
 * scales, keeping the full scene vector-sharp without a canvas or WebGL. */
function LookoutPrint() {
  const id = useId();
  const paper = '#f3efdf';
  const ink = '#282a24';
  const dots = 'url(#' + id + '-dots)';
  const pine = (x: number, y: number, height: number) => (
    <use key={x} href={'#' + id + '-pine'} transform={`translate(${x} ${y}) scale(${height / 100})`} />
  );
  return (
    <svg viewBox="0 0 640 282" className="block w-full" fill={ink} aria-hidden="true">
      <defs>
        <pattern id={id + '-dots'} width="4" height="4" patternUnits="userSpaceOnUse">
          <path d="M0 0h1.65v1.65H0zM2 2h1.65v1.65H2z" />
        </pattern>
        <g id={id + '-pine'}>
          <path d="M-1 0v-14l-19 6 6-6-10 1 12-8-8 2 12-10-12 5 6-5-9 2 14-10-8 2 9-9-12 5 11-11-7 3 9-9-8 2 8-8-5 1 7-8-5 1 6-9-3 1 4-10-2 1 4-15 3 15-2-1 5 11-3-2 6 10-4-2 7 9-6-2 9 9-8-3 10 11-7-2 9 9-12-4 11 11-6-2 13 10-10-3 6 6-13-5 12 9-8-2 13 9-11-2 9 7-19-7V0z"/>
        </g>
      </defs>
      <path fill={paper} d="M0 0h640v282H0z" />
      <circle cx="381" cy="102" r="79" fill="rgb(var(--set-accent))" />
      <path fill={paper} d="M293 113h116l-118 3zm86 8h108l-105 4zm-88 7h54l-54 3zm41 10h165l-163 4z"/>
      <path d="M0 106 30 95l32 13 43-37 26 21 37-43 12 9 10-5 65 53 15-3 44 32 38-18 15 8 41-18 19 5 60-29 25 11 48-5 80-15v208H0z" fill={paper}/>
      <path d="M0 106 30 95l32 13 43-37 26 21 37-43 12 9 10-5 65 53 15-3 44 32 38-18 15 8 41-18 19 5 60-29 25 11 48-5 80-15v208H0z" fill={dots}/>
      {/* Snow cuts and cool faces on the main ridge. */}
      <path d="m0 119 59-23 15 5 47-38 10 5 38-32 17 10 6-5 43 38 20 7 42 37 33 11 35 29 51 20H0z" fill={paper}/>
      <path d="m0 119 59-23 15 5 47-38-9 13 10-6-17 19 26-21 38-32-14 20 5-3-24 29 13-8-25 30 26-20 10-18 9-5-1 9 5-12 3 12 1-15-8-19 17 10 6-5 43 38 20 7 42 37 33 11 35 29-67-30-15-12-9-1-23-20 6 10-21-12-19-15 9 17-10-4-25-24 12 22-10-8 19 29-22-14-5-10 1 12-7-12-29 39-1-9-26 18-18 4-5-13-19 14-41-13z"/>
      <path d="m189 47 16 26 17 10-9-10 23 15zM166 68l-17 27 4-3-8 15 17-19-1 5zM93 91l-22 22 30-16 13-17z" fill={paper}/>
      <path d="M0 136 42 113l33 11 19-7 41 19 12-1 13 13 16-8 18 5 19-13 34 8 30 14 68 16 76-26 20 4 28 8 50-4 45-21 76-13v99H0z"/>
      <path d="M0 140 42 121l38 12-16 2 57 15 18-2 53 27-46-17 32 20-83-26-41 1zm147 9 28-5 30 13-5-7 55 21-40-9 58 21-84-13zm184 24 59-21-15 10 52-13-7 12 100-10-69 18z" fill={paper}/>
      <path d="M0 133 40 117 76 130l16 4 81 30 62 6 94 16 73-26 109-28 129-14v88H0z" fill={dots}/>
      {/* A lake cut through the foothills. */}
      <path d="M0 175 134 183l151 4 66-3 123-30 166 31v97H0z" fill={paper}/>
      <path d="m74 188 239 5-190 1zm161 13 238-10-121 9zm-54 7 127 3-100 1zm111 10 155-7-75 8zm-107 6 101 3-45 2zm15 12 155-5-61 5zm36 10 128-1-115 5zm-20 14 93 3-91 2z" />
      <g stroke={ink} strokeWidth="1.5" fill="none" strokeLinecap="round">
        <path d="M249 39q8-3 15 4 3-9 12-11m-3 22q6-3 11 1 3-7 10-7m-67 4q5 0 9 4 4-7 10-6" />
      </g>
      {/* The observation cabin and its braced timber frame. */}
      <g transform="translate(484 0)">
        <path d="m-41 77 43-18 47 17-6 2-5 3h-69l-7-3zM2 61V30h2v31h-2z"/>
        <path fill="rgb(var(--set-accent))" d="M3 30q11-6 27 1l-8 4 7 7q-10-5-26 0z"/>
        <path d="M-31 77h69v40h-69zM-45 117h95v6h-95z"/>
        <path fill={paper} d="M-28 83h37v16h-37z"/>
        <path fill="rgb(var(--set-accent))" d="M12 83h23v16H12z"/>
        <path stroke={ink} strokeWidth="2.5" d="M-19 81v20m9-20v20m10-20v20m20-20v20m8-20v20"/>
        <path stroke={paper} strokeWidth="1.4" d="M-28 106H9m-37 4H9m-37 4H9"/>
        <path stroke={ink} fill="none" strokeWidth="2.4" d="M-43 119v-15h11m70 0h10v15"/>
        <path d="M-30 122h7l-10 92h-9zm54 0h7l14 93h-9zm-17 0h5l7 84h-6z"/>
        <path stroke={ink} strokeWidth="3.5" fill="none" d="m-28 123 59 39h-63l58-39m-57 40 65 40m0-40-68 41m47-79 21 37m-19 0 14-39"/>
        <path stroke={ink} strokeWidth="2" strokeDasharray="2 2" d="m-38 127 51 35-51 33"/>
      </g>
      <path d="M0 154 90 177l22 13 92 28-44-4 46 18 36 18 65 32H0zm271 128 56-34 54-19 50-28 31 1 25-15 34 6 63-29 56-3v121z"/>
      {Array.from({ length: 16 }, (_, i) => pine(15 + i * 11, 187 + i * 3.7, 36 + (i * 29 % 34)))}
      {Array.from({ length: 12 }, (_, i) => pine(352 + i * 8, 250 - i * 3, 22 + (i * 13 % 28)))}
      {Array.from({ length: 11 }, (_, i) => pine(533 + i * 10, 201 - i * 2, 40 + (i * 23 % 32)))}
      {pine(36, 248, 215)}{pine(94, 253, 126)}{pine(153, 282, 90)}
      {pine(565, 230, 133)}{pine(629, 241, 230)}
      <path fill={paper} d="M437 208l46-4-26 6-15 8-27 6zm25 6 42-12-27 14-36 11zm-81 33 48-17-11 8 19-4-40 14-31 13zm65-4 74-22-12 7-19 5 3 4-33 7zm2 11 25-4-18 7-37 5-22 8zm-332-31 76 12-44-3 32 11-39-7zm-36 16 76 12-15 1 47 15-53-12-29-1z"/>
    </svg>
  );
}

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
