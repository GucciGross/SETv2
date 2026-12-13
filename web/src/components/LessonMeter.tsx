import './learningMotion.css';

interface Props {
  title: string;
  count: number;
  total: number;
}

/** Use the same confirmed step count on the path and inside a lesson. */
export default function LessonMeter({ title, count, total }: Props) {
  if (!total) return null;
  return (
    <div role="progressbar" aria-label={title} aria-valuemin={0} aria-valuemax={total}
      aria-valuenow={count} aria-valuetext={`${count} of ${total} lessons complete`}
      className="h-1 flex-1 overflow-hidden rounded-full bg-set-border">
      <div className="set-lesson-fill h-full origin-left rounded-full bg-set-accent"
        style={{ transform: `scaleX(${count / total})` }} />
    </div>
  );
}
