/** The folds echo the SET mark. Decorative, so the lesson can use the full
 * width on small screens and at high zoom. */
export default function LessonIllustration() {
  return (
    <svg aria-hidden="true" viewBox="0 0 250 170" fill="none" stroke="currentColor" strokeLinejoin="round"
      strokeLinecap="round" strokeWidth="1.9" className="hidden w-[32%] max-w-52 shrink-0 text-set-text sm:block">
      <circle cx="134" cy="67" r="43" className="fill-set-accent" stroke="none" />
      <path d="M139 7l-1 9m-29-5 4 9m-31 9 7 6M70 54l9 1m85-34 6-9m12 29 9-5m-1 26 13-1" />
      <path d="M19 143h47m100 0h65M14 153h5m6 0h78m37 0h62m6 0h6" opacity=".45" strokeWidth="1.2" />
      <path d="M15 91q69-27 110 7 40-32 110-6l-18 55q-43-14-81 3c-6 7-16 7-22 0q-35-17-81-4Z" fill="currentColor" />
      <g className="fill-set-panel">
        <path d="M19 84q63-25 106 14 44-38 106-13l-17 55q-48-13-89 8-41-22-89-8Z" />
        <path d="M26 75q65-22 99 23 36-44 99-22l-16 57q-46-13-83 15-37-28-83-15Z" />
        <path d="M125 148Q95 112 48 126L34 63q53-11 91 35 40-47 91-33l-14 61q-44-14-77 22Z" />
        <path d="M125 98v50" />
      </g>
      <g opacity=".72" strokeWidth="1.15">
        <path d="M53 77q33-3 56 21M56 85q30-3 53 20M58 93q29-2 51 19M60 101q15-2 28 3" />
        <path d="M196 78q-31-4-56 21m54-13q-31-3-54 20m37-10q-20 3-37 17" />
        <path d="M108 135q-29-17-63-11m96 11q27-16 64-11" />
      </g>
      <path d="M171 104q7-3 14-3l-7 41-6-9-9 7Z" className="fill-set-accent" />
      <path d="m32 34 2 7 6 2-6 2-2 7-2-7-6-2 6-2Zm185-13 2 5 5 2-5 1-2 6-2-6-5-1 5-2Z" fill="currentColor" strokeWidth=".7" />
    </svg>
  );
}
