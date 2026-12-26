import { useEffect, useId, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowRight, Bell, Mail, Users, CalendarClock, MessageSquare, CheckCheck, Settings2 } from 'lucide-react';
import { api } from '../lib/api';
import { hasAgentWork } from '../lib/inbox';
import { useInboxRefresh } from '../lib/useInboxRefresh';
import { useApp } from '../stores/app';
import { useHomeScene } from './scenery/Landscape';
import delivered from './scenery/delivered.png';
import { dueInfo } from '../lib/learningPaths';
import { inboxChanged, notificationLabel, notificationTarget, type Notification } from '../lib/notifications';
import { useApiResource } from '../lib/useApiResource';

const icons: Record<string, typeof Bell> = {
  assigned: Users,
  due_soon: CalendarClock,
  comment: MessageSquare,
  mention: MessageSquare,
};

type AgentUpdates = { unread: number; requestId: string | null };
type Feed = { notifications: Notification[]; unread: number; agents?: AgentUpdates };

function AgentLink({ spaceId, updates, close }: { spaceId: string; updates: AgentUpdates; close: () => void }) {
  const userId = useApp(s => s.user!.id);
  const { scene } = useHomeScene(userId, spaceId);
  const { unread, requestId } = updates;
  const filter = unread === 1 && requestId ? '&requestId=' + encodeURIComponent(requestId) : '&filter=unread';
  return <Link to={'/app/space/' + spaceId + '/inbox?view=agents' + filter} onClick={close}
    className="mt-1 flex items-center gap-2 rounded-lg bg-set-accent/10 p-2 text-sm font-semibold hover:bg-set-accent/20">
    {scene === 'off' ? <Mail size={18} aria-hidden/> :
      <img alt="" width={80} height={52} className="h-auto w-[min(56px,22%)] shrink-0 [image-rendering:pixelated]" src={delivered}/>}
    <span className="min-w-0 flex-1">{unread} unread agent {unread === 1 ? 'update' : 'updates'}</span>
    <ArrowRight size={16} aria-hidden className="shrink-0 text-set-accent"/>
  </Link>;
}

export default function Notifications() {
  const { spaceId } = useParams();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [marking, setMarking] = useState(false);
  const [markFailed, setMarkFailed] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const badgeId = useId();
  const canRead = useApp(s => s.currentSpaceId === spaceId && hasAgentWork(s.spaces.find(space => space.id === spaceId)));
  const query = spaceId && canRead ? '?agentSpaceId=' + encodeURIComponent(spaceId) : '';
  const { data, error, loading, reload, update } = useApiResource<Feed>('/notifications' + query);
  const agents = !error && query && data?.agents?.unread ? data.agents : undefined;
  const unread = (data?.unread ?? 0) + (agents?.unread ?? 0);
  const items = data?.notifications ?? [];

  useInboxRefresh(!marking, 30000, reload);
  useEffect(() => {
    if (marking) return;
    window.addEventListener(inboxChanged, reload);
    return () => window.removeEventListener(inboxChanged, reload);
  }, [marking, reload]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [open]);

  const markAll = async () => {
    setMarking(true);
    setMarkFailed(false);
    try {
      await api.post('/notifications/read');
      update(current => ({ ...current, unread: 0, notifications: current.notifications.map(n => ({ ...n, read: true })) }));
      window.dispatchEvent(new Event(inboxChanged));
      trigger.current?.focus();
    } catch {
      setMarkFailed(true);
    } finally { setMarking(false); }
  };

  function openTarget(n: Notification) {
    const url = notificationTarget(n, spaceId);
    if (url) navigate(url);
    setOpen(false);
  }

  return (
    <div ref={root} className="relative" onKeyDown={e => {
      if (open && e.key === 'Escape') { setOpen(false); trigger.current?.focus(); }
    }}>
      <span id={badgeId} className="sr-only" aria-live="polite" aria-atomic="true">{unread > 0 && `${unread} unread`}</span>
      <button ref={trigger} type="button" className="set-btn-ghost grid size-11 place-items-center p-0 relative md:size-9" aria-label="Notifications"
        aria-describedby={badgeId} aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={() => {
          if (!open && query && !loading) reload();
          setOpen(value => !value);
        }}>
        <Bell size={16} aria-hidden="true" />
        {unread > 0 && (
          <span className="absolute top-0 right-0 bg-set-accent text-set-on-accent text-[10px] font-bold rounded-full min-w-[1.6em] h-[1.6em] flex items-center justify-center px-[.4em] tabular-nums">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>
      {open && (
        <section id={panelId} aria-label="Notifications" className="set-card set-notifications origin-top-right p-2 max-h-[min(24rem,75dvh)] overflow-auto overscroll-contain shadow-pop z-[70] [overflow-wrap:anywhere] max-md:fixed md:absolute md:right-0 md:top-12 md:w-80">
          <div className="flex flex-wrap items-center justify-between px-2 min-h-10">
            <h2 className="text-sm font-semibold">Notifications</h2>
            {!!data?.unread && (
              <button className="set-btn-ghost text-xs inline-flex gap-1.5 items-center min-h-11" onClick={markAll} disabled={loading || marking}>
                <CheckCheck size={14} /> {marking ? 'Saving…' : agents ? 'Mark notices read' : 'Mark all read'}
              </button>
            )}
          </div>
          {spaceId && <div className="flex items-center justify-between border-b border-set-border">
            <Link to={'/app/space/' + spaceId + '/inbox'} onClick={() => setOpen(false)}
              className="flex min-h-11 items-center px-2 text-sm font-medium text-set-accent hover:underline">
              Open workspace inbox
            </Link>
            <Link to={'/app/space/' + spaceId + '/settings?tab=notifications'} onClick={() => setOpen(false)}
              aria-label="Notification settings" title="Notification settings" className="set-btn-ghost grid size-[44px] shrink-0 place-items-center p-0">
              <Settings2 size={17} aria-hidden />
            </Link>
          </div>}
          {agents && spaceId && <AgentLink key={spaceId} spaceId={spaceId} updates={agents} close={() => setOpen(false)}/>}
          {markFailed && <p role="alert" className="p-2 text-sm">Could not mark notifications as read. Try again.</p>}
          {loading && !data && <p role="status" className="p-2 text-sm text-set-dim">Loading notifications…</p>}
          {error && <p role="alert" className="p-2 text-sm">Could not load notifications.
            <button className="set-btn-ghost min-h-11 underline" disabled={loading} onClick={reload}>Retry</button>
          </p>}
          {!error && data && !agents && !items.length && <p className="text-sm text-set-dim p-2">No notifications yet.</p>}
          {items.map(n => {
            const Icon = icons[n.type] ?? Bell;
            const p = n.payload;
            const label = notificationLabel(n);
            // Assignment events describe a past action. Only a live reminder
            // knows whether this member still has lessons to finish.
            const date = n.type === 'due_soon' && p.dueDate && dueInfo(p.dueDate, (p.done ?? 0) < (p.total ?? 0));
            return (
              <button key={n.id} className={`w-full flex items-start gap-2 p-2 rounded-md text-left hover:bg-set-panel2 ${n.read ? '' : 'bg-set-accent/10'}`}
                onClick={() => openTarget(n)}>
                <Icon size={15} className="mt-0.5 shrink-0 text-set-dim" aria-hidden="true" />
                <span className="flex-1 min-w-0">
                  <span className="block text-sm text-set-text break-words">{label}</span>
                  <span className="block text-xs mt-1 text-set-dim break-words">{n.spaceName}{date && ` · ${date.label}`}</span>
                </span>
                {!n.read && <span className="size-1.5 mt-2 rounded-full bg-set-accent shrink-0"><span className="sr-only">Unread</span></span>}
              </button>
            );
          })}
        </section>
      )}
    </div>
  );
}
