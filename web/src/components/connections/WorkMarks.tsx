import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Bookmark, BookmarkCheck, CheckCheck } from 'lucide-react';
import { api, ApiError } from '../../lib/api';
import { inboxChanged } from '../../lib/notifications';
import type { InboxWork, Work } from './useAssignments';

const marks = (space: string, id: string) => '/spaces/' + space + '/mcp/mine/handoffs/' + id + '/marks';
const stale = (e: unknown) => e instanceof ApiError && [401, 403, 404, 409].includes(e.status);

// Only acknowledge an answer in an open, visible detail view. Home, collapsed
// histories, preloads and background tabs must leave new replies alone.
export function VisibleReply({ spaceId, item, refresh, children }: {
  spaceId: string; item: Work; refresh: () => void; children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  const { id, version, unread } = item;
  const reload = useRef(refresh);
  reload.current = refresh;
  useEffect(() => {
    if (!unread || !box.current) return;
    let active = true, visible = false, sent = false;
    function read() {
      if (!active || !visible || document.hidden || sent) return;
      sent = true;
      void api.put(marks(spaceId, id), { version, seen: true }).then(() => {
        window.dispatchEvent(new Event(inboxChanged));
      }).catch(e => {
        if (!active) return;
        if (stale(e)) reload.current();
        else setFailed(true);
      });
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      read();
    });
    observer.observe(box.current);
    document.addEventListener('visibilitychange', read);
    return () => {
      active = false;
      observer.disconnect();
      document.removeEventListener('visibilitychange', read);
    };
  }, [spaceId, id, version, unread, attempt]);
  return <div ref={box}>
    {children}
    {unread && failed && <p role="alert" className="text-sm text-set-err">Couldn’t mark as read.{' '}
      <button type="button" className="min-h-11 font-semibold underline" onClick={() => {
        setFailed(false); retry(n => n + 1);
      }}>Retry</button>
    </p>}
  </div>;
}

export function EarlierUpdates({ item, spaceId, refresh }: {
  item: Work; spaceId: string; refresh: () => void;
}) {
  const [status, setStatus] = useState<'idle' | 'busy' | 'done' | 'failed'>('idle');
  const count = item.watch?.earlierUnread;
  const current = status === 'done' || (status !== 'idle' && count === 0);
  if (!count && !current) return null;

  async function read() {
    if (status === 'busy' || !count) return;
    setStatus('busy');
    try {
      await api.put(marks(spaceId, item.id), { version: item.version, earlierUpdates: true });
      setStatus('done');
    } catch {
      setStatus('failed');
    } finally {
      // Both reads resolve a dropped acknowledgement. No write is replayed.
      window.dispatchEvent(new Event(inboxChanged));
      refresh();
    }
  }

  return <div className="w-full border-t border-set-border">
    {current ? <p role="status" className="flex min-h-11 items-center gap-1.5 text-set-dim">
      <CheckCheck size={15} aria-hidden/>Earlier updates marked as read
    </p> : <>
      {status === 'failed' && <p role="alert" className="pt-2 text-set-err">Couldn’t confirm. Try again.</p>}
      <button type="button" className="flex min-h-11 items-center gap-1.5 text-left font-medium text-set-accent hover:underline"
        onClick={read} disabled={status === 'busy'}>
        <CheckCheck size={15} aria-hidden className="shrink-0"/>
        {status === 'busy' ? 'Marking as read…' : count === 1 ? 'Mark 1 earlier update as read' : `Mark ${count} earlier updates as read`}
      </button>
    </>}
  </div>;
}

export function SaveAssignment({ spaceId, item, refresh, compact = false }: {
  spaceId: string; item: InboxWork; refresh: () => void; compact?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (item.saved === undefined) return null;
  const Icon = item.saved ? BookmarkCheck : Bookmark;
  const action = item.saved ? 'Saved · Remove from saved' : 'Save for later';
  async function toggle() {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await api.put(marks(spaceId, item.id), { version: item.version, saved: !item.saved });
      refresh();
    } catch (error) {
      setFailed(true);
      if (stale(error)) refresh();
    } finally { setBusy(false); }
  }
  return <div className={compact ? 'max-w-24 text-right' : 'flex flex-wrap items-center gap-x-2'}>
    <button type="button" onClick={toggle} disabled={busy} aria-pressed={item.saved}
      aria-label={compact ? action + ' · ' + item.summary : action} title={action}
      className={'inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 text-sm font-medium hover:text-set-accent '
        + (item.saved || !compact ? 'text-set-accent' : 'text-set-dim')}>
      <Icon size={18} aria-hidden/>
      {!compact && (busy ? 'Updating…' : item.saved ? 'Saved' : 'Save for later')}
    </button>
    {failed && <p role="alert" className="text-xs text-set-err">Update failed. Try again.</p>}
  </div>;
}
