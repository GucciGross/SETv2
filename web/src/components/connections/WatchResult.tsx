import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Bell, BellOff, Pin, PinOff, RefreshCw } from 'lucide-react';
import { api, ApiError } from '../../lib/api';
import { useApp } from '../../stores/app';
import { inboxChanged } from '../../lib/notifications';
import WatchHistory from './WatchHistory';
import { action, agentWatches, type InboxWork, type Work } from './useAssignments';

type Change = 'check' | 'toggle' | 'home';
type Props = { spaceId: string; refresh: () => void } & (
  | { item: Work; panel?: false }
  | { item: InboxWork; panel: true; stopped: (item: InboxWork) => void }
);
const when = (stamp: string) => new Date(stamp).toLocaleString(undefined, { month: 'short', day: 'numeric',
  hour: 'numeric', minute: '2-digit' });

export default function WatchResult(props: Props) {
  const { item, spaceId, refresh, panel } = props;
  const control = panel ? props.item.watchControl : undefined;
  const watch = panel ? control && { ...control, enabled: true, latestRequest: null } : props.item.watch;
  const lock = useRef(false);
  const [busy, setBusy] = useState<Change>();
  const [error, warn] = useState('');
  const [receipt, report] = useState<{ text: string; stamp?: string }>();
  // Server reads settle a lost toggle response or a change in another tab.
  useEffect(() => { warn(''); report(undefined); }, [watch?.generation, watch?.pickupId, watch?.home?.version]);
  if (!watch) return null;
  const enabled = watch.enabled;
  const newer = enabled && watch.latestRequest && watch.latestRequest !== item.requestId ? watch.latestRequest : null;
  const name = panel ? '' : props.item.sourceWatch ? 'Watch changes' : props.item.searchIn ? 'Watch search'
    : props.item.results?.tool === 'prepare_my_tasks' ? 'Watch task brief'
    : props.item.results?.tool === 'list_my_tasks' ? 'Watch priorities' : 'Watch next lesson';
  const root = '/app/space/' + spaceId + '/inbox?view=agents';
  const home = enabled && !newer && watch.home;
  const pinText = home && home.pinned ? 'Unpin from Home' : 'Pin watch to Home';
  async function save(method: Change) {
    if (!watch || lock.current || useApp.getState().currentSpaceId !== spaceId) return;
    lock.current = true;
    setBusy(method);
    warn('');
    report(undefined);
    const url = '/spaces/' + spaceId + '/mcp/mine/handoffs/' + item.id + '/watch';
    try {
      if (method === 'home') {
        if (!home) return;
        await api.put(url, { generation: watch.generation, homeVersion: home.version, pinned: !home.pinned });
      } else if (method === 'toggle') {
        await api.put(url, { version: item.version, previous: watch.generation, pickupId: watch.pickupId, enabled: !enabled });
        if (panel) props.stopped(props.item);
      } else {
        const result = await api.post<{ enabled: boolean; changed: boolean; checkedAt: string }>(url,
          { generation: watch.generation });
        if (!result.enabled) warn('Watching stopped. Check agent access.');
        else {
          report({ text: result.changed ? 'New update in Inbox.' : 'No changes.', stamp: result.checkedAt });
          if (result.changed) window.dispatchEvent(new Event(inboxChanged));
        }
      }
    } catch (e) {
      warn(e instanceof ApiError && [403,404,409].includes(e.status) ? e.message
        : method === 'home' ? 'Couldn’t confirm the pin. Refresh and try again.'
        : method === 'check' ? 'Couldn’t check for changes. Try again.' : 'Couldn’t confirm this change. Check Watching in Agent work.');
    } finally {
      refresh();
      lock.current = false;
      setBusy(undefined);
    }
  }

  const pinButton = home && <button type="button" disabled={!!busy} onClick={() => save('home')}
    aria-label={panel ? pinText + ' · ' + item.summary : undefined} title={panel ? pinText : undefined}
    className={panel ? 'inline-grid size-11 shrink-0 place-items-center rounded-lg hover:bg-set-panel2 ' +
      (home.pinned ? 'text-set-accent' : 'text-set-dim') : action}>
    {home.pinned && !panel ? <PinOff size={15} aria-hidden/> :
      <Pin size={panel ? 17 : 15} aria-hidden fill={home.pinned ? 'currentColor' : 'none'}/>}
    {!panel && (busy === 'home' ? home.pinned ? 'Unpinning…' : 'Pinning…' : pinText)}
  </button>;
  const checkButton = enabled && <button type="button" className={action} disabled={!!busy} onClick={() => save('check')}
    aria-label={panel ? 'Check now · ' + item.summary : undefined}>
    <RefreshCw size={15} aria-hidden/>{busy === 'check' ? 'Checking…' : 'Check now'}
  </button>;
  const stamp = <span aria-live={panel ? undefined : 'polite'} className={panel ? 'basis-full text-xs text-set-dim' : 'text-set-dim'}>{enabled
    ? watch.checkedAt ? <time dateTime={watch.checkedAt}>Checked {when(watch.checkedAt)}</time> : 'First check pending'
    : 'Get an Inbox update when the result changes.'}</span>;
  return <div className={panel ? 'set-watch-actions text-sm' : 'mt-2 border-t border-dashed border-set-border pt-2 text-sm'}>
    {newer && <Link className={action} to={root + '&requestId=' + encodeURIComponent(newer) + '&filter=watching'}>
      Open latest update <ArrowRight size={16} aria-hidden/>
    </Link>}
    <div className="flex flex-wrap items-center gap-x-4">
      {panel && <><div className="flex w-full items-center justify-between gap-1">{stamp}{pinButton}</div>{checkButton}</>}
      <button className={panel ? 'inline-flex min-h-11 items-center gap-1.5 text-set-dim hover:text-set-text hover:underline' :
        enabled ? 'set-btn inline-flex min-h-11 items-center gap-2' : action} disabled={!!busy}
        aria-label={panel ? 'Stop watching · ' + item.summary : undefined}
        type="button" onClick={() => save('toggle')}>
        {enabled ? <BellOff size={16} aria-hidden/> : <Bell size={16} aria-hidden/>}
        {busy === 'toggle' ? enabled ? 'Stopping…' : 'Starting…' : enabled ? 'Stop watching' : name}
      </button>
      {!panel && <>{checkButton}{pinButton}{stamp}</>}
      {!panel && !item.watchUpdate && newer && <WatchHistory key={item.id} item={props.item} spaceId={spaceId}/>}
    </div>
    {home && <span role="status" className="sr-only">{home.pinned ? 'Pinned to Home.' : ''}</span>}
    {receipt && (!receipt.stamp || !watch.checkedAt || Date.parse(receipt.stamp) >= Date.parse(watch.checkedAt)) &&
      <p role="status" className="text-set-dim">{receipt.text}</p>}
    {error && <p role="alert" className="mt-1 text-set-err">{error}
      {!enabled && <>{' '}<Link className={action} to={agentWatches(spaceId, item.agentId)}>Open Watching</Link></>}
    </p>}
  </div>;
}
