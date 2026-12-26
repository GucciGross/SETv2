import { ArrowLeft, Plus, RefreshCw } from 'lucide-react';
import { Link } from 'react-router-dom';
import { EarlierUpdates } from './WorkMarks';
import WatchHistory from './WatchHistory';
import type { WatchDiff, Work } from './useAssignments';

function summary(diff: WatchDiff) {
  if (diff.kind === 'sources') {
    const count = diff.changes.filter(Boolean).length;
    return count === 1 ? '1 source changed' : count + ' sources changed';
  }
  if (diff.kind === 'lesson') return {
    next: 'Next step changed', details: 'Learning details changed', none: 'No next step in this update',
  }[diff.step];
  if (diff.kind === 'priorities') {
    const count = diff.changes.filter(Boolean).length;
    return [count && `${count} new or updated`, diff.fewer && `${diff.fewer} fewer`].filter(Boolean).join(' · ') ||
      'Priority order changed';
  }
  const added = diff.changes.filter(c => c === 'new').length;
  const updated = diff.changes.filter(c => c === 'updated').length;
  return [added && `${added} new`, updated && `${updated} updated`, diff.gone && `${diff.gone} no longer listed`]
    .filter(Boolean).join(' · ') || 'Match order changed';
}

export function WatchChanges({ diff, item, spaceId, refresh }: {
  diff: WatchDiff; item: Work; spaceId: string; refresh: () => void;
}) {
  return <div className="mb-2 flex flex-wrap items-center justify-between gap-x-3 rounded-lg bg-set-panel px-3 text-[13px]">
    <p className="py-2 font-semibold">{summary(diff)}</p>
    <Link className="inline-flex min-h-11 items-center gap-1.5 font-medium text-set-accent hover:underline"
      to={'/app/space/' + spaceId + '/inbox?view=agents&requestId=' + encodeURIComponent(diff.previousRequest)}>
      <ArrowLeft size={15} aria-hidden/>Previous reply
    </Link>
    <WatchHistory key={item.id} item={item} spaceId={spaceId}/>
    <EarlierUpdates item={item} spaceId={spaceId} refresh={refresh}/>
  </div>;
}

export function ChangeMark({ value }: { value?: 'new' | 'updated' | 'different' | 'reference' | null }) {
  if (!value) return null;
  const Icon = value === 'new' ? Plus : RefreshCw;
  return <span className="inline-flex items-center gap-1 text-xs font-semibold text-set-accent">
    <Icon size={13} aria-hidden/>{value === 'reference' ? 'Reference changed' : value === 'new' ? 'New match' : value === 'updated' ? 'Updated' : 'New or updated'}
  </span>;
}
