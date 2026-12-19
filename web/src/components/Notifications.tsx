import { useEffect, useId, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Bell, Users, CalendarClock, MessageSquare, CheckCheck } from 'lucide-react';
import { api } from '../lib/api';
import { assignmentUrl, dueInfo } from '../lib/learningPaths';
import { useApiResource } from '../lib/useApiResource';

interface Notification {
  id: string;
  type: string;
  payload: {
    spaceId?: string;
    pathId?: string;
    editionId?: string;
    releaseId?: string;
    pageId?: string;
    fromName?: string;
    pageTitle?: string;
    title?: string;
    dueDate?: string;
    done?: number;
    total?: number;
  };
  spaceName: string;
  read: boolean;
}

const icons: Record<string, typeof Bell> = {
  assigned: Users,
  due_soon: CalendarClock,
  comment: MessageSquare,
  mention: MessageSquare,
};

export default function Notifications() {
  const { spaceId } = useParams();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [marking, setMarking] = useState(false);
  const [markFailed, setMarkFailed] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const { data, error, loading, reload, update } = useApiResource<{ notifications: Notification[]; unread: number }>('/notifications');
  const unread = data?.unread ?? 0;
  const items = data?.notifications ?? [];

  useEffect(() => {
    if (marking) return;
    const timer = window.setInterval(reload, 30000);
    return () => window.clearInterval(timer);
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
      update(current => ({ unread: 0, notifications: current.notifications.map(n => ({ ...n, read: true })) }));
      trigger.current?.focus();
    } catch {
      setMarkFailed(true);
    } finally { setMarking(false); }
  };

  function openTarget(n: Notification) {
    const target = n.payload.spaceId ?? spaceId;
    if (!target) return;
    if (n.type === 'assigned' || n.type === 'due_soon') navigate(assignmentUrl(target, n.payload));
    else if (n.type === 'procedure_review' && n.payload.pathId) navigate(`/app/space/${target}/paths?procedure=${n.payload.pathId}`);
    else if (n.payload.pageId) navigate(`/app/space/${target}/page/${n.payload.pageId}`);
    setOpen(false);
  }

  return (
    <div ref={root} className="relative" onKeyDown={e => {
      if (open && e.key === 'Escape') { setOpen(false); trigger.current?.focus(); }
    }}>
      <button ref={trigger} type="button" className="set-btn-ghost grid size-11 place-items-center p-0 relative md:size-9" aria-label="Notifications"
        aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={() => setOpen(value => !value)}>
        <Bell size={16} aria-hidden="true" />
        {unread > 0 && (
          <span className="absolute top-0 right-0 bg-set-accent text-set-on-accent text-[10px] font-bold rounded-full min-w-4 h-4 flex items-center justify-center px-1 tabular-nums">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>
      {open && (
        <section id={panelId} aria-label="Notifications" className="set-card set-notifications origin-top-right p-2 max-h-[min(24rem,75dvh)] overflow-auto overscroll-contain shadow-pop z-[70] max-md:fixed max-md:left-3 max-md:right-3 max-md:top-[calc(var(--set-safe-top)+3.75rem)] md:absolute md:right-0 md:top-12 md:w-80">
          <div className="flex items-center justify-between px-2 min-h-10">
            <h2 className="text-sm font-semibold">Notifications</h2>
            {unread > 0 && (
              <button className="set-btn-ghost text-xs inline-flex gap-1.5 items-center min-h-11" onClick={markAll} disabled={loading || marking}>
                <CheckCheck size={14} /> {marking ? 'Saving…' : 'Mark all read'}
              </button>
            )}
          </div>
          {markFailed && <p role="alert" className="p-2 text-sm">Could not mark notifications as read. Try again.</p>}
          {loading && !data && <p role="status" className="p-2 text-sm text-set-dim">Loading notifications…</p>}
          {error && <p role="alert" className="p-2 text-sm">Could not load notifications.
            <button className="set-btn-ghost min-h-11 underline" disabled={loading} onClick={reload}>Retry</button>
          </p>}
          {data && !items.length && <p className="text-sm text-set-dim p-2">No notifications yet.</p>}
          {items.map(n => {
            const Icon = icons[n.type] ?? Bell;
            const p = n.payload;
            const label = n.type === 'procedure_review'
              ? `Review procedure · ${p.title}`
              : n.type === 'assigned' && p.releaseId
              ? `Procedure update · ${p.title}`
              : n.type === 'assigned'
              ? `${p.fromName ?? 'Someone'} assigned you “${p.title}”`
              : n.type === 'due_soon'
                ? `${p.title} · ${p.done}/${p.total} complete`
                : `${p.fromName ?? 'Someone'} ${n.type === 'mention' ? 'mentioned you on' : 'commented on'} “${p.pageTitle ?? 'a page'}”`;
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
