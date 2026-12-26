import type { WatchUsage } from './useAssignments';

export default function WatchGauge({ usage }: { usage: WatchUsage }) {
  const { watching, queued, limit } = usage;
  const used = watching + queued;
  return <span className="inline-flex flex-wrap items-center gap-x-2 text-sm tabular-nums">
    <span aria-hidden className="inline-flex gap-0.5">
      {Array.from({ length: limit }, (_, i) => <span key={i} className={'h-3 w-1.5 rounded-sm border '
        + (i < watching ? 'border-set-accent bg-set-accent' : i < used ? 'border-set-accent' : 'border-set-dim/50')}/>)}
    </span>
    <span>{used} of {limit} watches{queued > 0 && ' · ' + queued + ' queued'}</span>
  </span>;
}
