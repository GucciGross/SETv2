import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Bell, BellOff, RefreshCw } from 'lucide-react';
import { api, ApiError } from '../../lib/api';
import { useApp } from '../../stores/app';
import { action, type Work } from './useAssignments';

type Props = { item: Work; spaceId: string; refresh: () => void };
const when = (stamp: string) => new Date(stamp).toLocaleString(undefined, { month: 'short', day: 'numeric',
  hour: 'numeric', minute: '2-digit' });

export default function WatchResult({ item, spaceId, refresh }: Props) {
  const watch = item.watch;
  const lock = useRef(false);
  const [busy, setBusy] = useState<'toggle' | 'check'>();
  const [error, warn] = useState('');
  const [receipt, report] = useState<{ text: string; stamp?: string }>();
  // Server reads settle a lost toggle response or a change in another tab.
  useEffect(() => { warn(''); report(undefined); }, [watch?.generation, watch?.pickupId]);
  if (!watch) return null;
  const enabled = watch.enabled;
  const newer = enabled && watch.latestRequest && watch.latestRequest !== item.requestId ? watch.latestRequest : null;
  const name = item.sourceWatch ? 'Watch changes' : item.searchIn ? 'Watch search' : item.results?.tool === 'list_my_tasks' ? 'Watch priorities' : 'Watch next lesson';
  const root = '/app/space/' + spaceId + '/inbox?view=agents';
  async function save(method: 'toggle' | 'check') {
    if (!watch || lock.current || useApp.getState().currentSpaceId !== spaceId) return;
    lock.current = true;
    setBusy(method);
    warn('');
    report(undefined);
    const url = '/spaces/' + spaceId + '/mcp/mine/handoffs/' + item.id + '/watch';
    try {
      if (method === 'toggle') {
        await api.put(url, { version: item.version, previous: watch.generation, pickupId: watch.pickupId, enabled: !enabled });
      } else {
        const result = await api.post<{ enabled: boolean; changed: boolean; checkedAt: string }>(url,
          { generation: watch.generation });
        if (!result.enabled) warn('Watching stopped. Check agent access.');
        else report({ text: result.changed ? 'New update in Inbox.' : 'No changes.', stamp: result.checkedAt });
      }
    } catch (e) {
      warn(e instanceof ApiError && [403,404,409].includes(e.status) ? e.message
        : method === 'check' ? 'Couldn’t check for changes. Try again.' : 'Couldn’t confirm this change. Check Watching in Agent work.');
    } finally {
      refresh();
      lock.current = false;
      setBusy(undefined);
    }
  }

  return <div className="mt-2 border-t border-dashed border-set-border pt-2 text-sm">
    {newer && <Link className={action} to={root + '&requestId=' + encodeURIComponent(newer) + '&filter=watching'}>
      Open latest update <ArrowRight size={16} aria-hidden/>
    </Link>}
    <div className="flex flex-wrap items-center gap-x-4">
      <button className={enabled ? 'set-btn inline-flex min-h-11 items-center gap-2' : action} disabled={!!busy}
        type="button" onClick={() => save('toggle')}>
        {enabled ? <BellOff size={16} aria-hidden/> : <Bell size={16} aria-hidden/>}
        {busy === 'toggle' ? enabled ? 'Stopping…' : 'Starting…' : enabled ? 'Stop watching' : name}
      </button>
      {enabled && <button type="button" className={action} disabled={!!busy} onClick={() => save('check')}>
        <RefreshCw size={15} aria-hidden/>{busy === 'check' ? 'Checking…' : 'Check now'}
      </button>}
      <span aria-live="polite" className="text-set-dim">{enabled
        ? watch.checkedAt ? <time dateTime={watch.checkedAt}>Checked {when(watch.checkedAt)}</time> : 'First check pending'
        : 'Get an Inbox update when the result changes.'}</span>
    </div>
    {receipt && (!receipt.stamp || !watch.checkedAt || Date.parse(receipt.stamp) >= Date.parse(watch.checkedAt)) &&
      <p role="status" className="text-set-dim">{receipt.text}</p>}
    {error && <p role="alert" className="mt-1 text-set-err">{error}</p>}
  </div>;
}
