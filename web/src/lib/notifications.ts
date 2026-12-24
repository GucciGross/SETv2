import { assignmentUrl } from './learningCalendar';

export interface Notification {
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
  createdAt?: string;
}

export const inboxChanged = 'set:inbox-changed';

export function notificationTarget(n: Notification, fallback?: string) {
  const target = n.payload.spaceId ?? fallback;
  if (!target) return;
  const root = '/app/space/' + encodeURIComponent(target);
  if (n.type === 'assigned' || n.type === 'due_soon') return assignmentUrl(target, n.payload);
  if (n.type === 'procedure_review' && n.payload.pathId) return root + '/paths?procedure=' + encodeURIComponent(n.payload.pathId);
  if (n.payload.pageId) return root + '/page/' + encodeURIComponent(n.payload.pageId);
}

export function notificationLabel(n: Notification) {
  const p = n.payload;
  return n.type === 'procedure_review'
    ? `Review procedure · ${p.title}`
    : n.type === 'assigned' && p.releaseId
    ? `Procedure update · ${p.title}`
    : n.type === 'assigned'
    ? `${p.fromName ?? 'Someone'} assigned you “${p.title}”`
    : n.type === 'due_soon'
      ? `${p.title} · ${p.done}/${p.total} complete`
      : `${p.fromName ?? 'Someone'} ${n.type === 'mention' ? 'mentioned you on' : 'commented on'} “${p.pageTitle ?? 'a page'}”`;
}
