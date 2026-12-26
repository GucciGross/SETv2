import { watchSummary, type WatchCounts } from '../../lib/watchSummary';

export default function WatchSummary({ changes }: { changes?: WatchCounts }) {
  if (!changes) return null;
  const text = watchSummary(changes);
  if (!text) return null;
  return <span className="mt-1 flex items-baseline gap-1.5 text-[13px] font-medium leading-snug text-set-accent">
    <svg aria-hidden width="15" height="11" viewBox="0 0 15 11" className="shrink-0" shapeRendering="crispEdges">
      <path fill="currentColor" d="M0 5h3V3h1V1h2v2h1v3h1v2h1V6h1V4h2v1h3v2h-4v2h-1v2H8V9H7V7H6V5H5V4H4v3H0Z"/>
    </svg>
    <span><span className="sr-only">Latest update. </span>{text}</span>
  </span>;
}
