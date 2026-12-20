import { ChevronLeft, ChevronRight } from 'lucide-react';

type Props = {
  lessons: { title: string }[];
  index: number;
  select: (i: number) => void;
  completed?: number;
  disabled?: boolean;
};

export function LessonPicker({ lessons, index, select, completed, disabled }: Props) {
  if (lessons.length < 2) return null;
  const last = Math.min(completed ?? lessons.length - 1, lessons.length - 1);
  const button = 'set-btn-ghost shrink-0 min-h-11 min-w-11 justify-center';
  return (
    <nav aria-label="Lesson navigation" className="min-w-0">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-1 text-sm text-set-dim tabular-nums">
        <span>
          Lesson {index + 1} of {lessons.length}
        </span>
        {completed !== undefined && (
          <span role="status">
            {completed} of {lessons.length} acknowledged
          </span>
        )}
      </div>
      <div className="flex min-w-0 items-center gap-1">
        <button
          className={button}
          type="button"
          disabled={disabled || index === 0}
          aria-label="Previous lesson"
          onClick={() => select(index - 1)}
        >
          <ChevronLeft size={18} aria-hidden />
        </button>
        <select
          className="set-input min-h-11 min-w-0 flex-1 truncate font-medium max-md:text-base"
          aria-label="Choose lesson"
          disabled={disabled}
          value={index}
          onChange={(e) => select(Number(e.target.value))}
        >
          {lessons.map((l, i) => (
            <option key={i} value={i} disabled={i > last}>
              {i + 1}. {l.title}
              {completed !== undefined && i < completed ? ' ✓' : ''}
            </option>
          ))}
        </select>
        <button
          className={button}
          type="button"
          disabled={disabled || index >= last}
          aria-label="Next lesson"
          onClick={() => select(index + 1)}
        >
          <ChevronRight size={18} aria-hidden />
        </button>
      </div>
    </nav>
  );
}
