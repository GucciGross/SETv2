import type { Space } from '../stores/app';
import type { Approval } from './approvals';
import { executionText } from './approvals';
import { homeAgenda, type AgendaItem } from './homeAgenda';
import { practiceUrl, type ProcedureTask, type TaskList } from './learningCalendar';
import type { Notification } from './notifications';

export const agentTaskPath = '/inbox?view=agents&new=1';

// This only controls discovery. The server checks each agent and grant
// again when the member sends work.
export function hasAgentWork(space?: Space) {
  return space?.role === 'owner' || space?.role === 'editor' && (!space.permissions || space.permissions.includes('mcpUse'));
}

export type ActionReceipt = Pick<Approval, 'tool' | 'callId' | 'runId' | 'status' | 'execution' | 'expiresAt'> & { requestedAt: number };

export function receiptText(r: ActionReceipt) {
  if (r.status === 'approved') return executionText[r.execution ?? 'ready'];
  if (r.status === 'pending') return 'Waiting for a decision in the original chat.';
  if (r.status === 'rejected') return 'Rejected.';
  if (r.status === 'expired') return 'Expired without a decision.';
  return r.status === 'cancelled' ? 'Cancelled.' : 'Unavailable.';
}

export function needsAttention(r: ActionReceipt) {
  return r.status === 'pending' || (r.status === 'approved' && (r.execution === 'uncertain' || r.execution === 'failed'));
}

export function inboxLearning(spaceId: string, tasks?: TaskList, checks?: ProcedureTask[], now?: Date) {
  const { required, missed, upcoming } = homeAgenda(spaceId, tasks, checks, now);
  const due = tasks?.practice?.due ?? 0;
  const practice: AgendaItem[] = due > 0 ? [{ id: 'practice', title: due + (due === 1 ? ' review due' : ' reviews due'),
    kind: 'Practice', action: 'Open practice', detail: 'Revisit questions from your lessons.', url: practiceUrl(spaceId) }] : [];
  return { current: [...required, ...practice], missed, upcoming };
}

// A current assignment takes the place of its notification on the first page.
// Keep the notice attached so the user can still change its read state.
// Previous messages stay in the timeline. Shared page tasks are not assignments.
export function groupInbox(items: AgendaItem[], notices: Notification[], tasks?: TaskList) {
  const byId = new Map(items.map(item => [item.id, item]));
  const linked = new Map<AgendaItem, Notification>();
  const updates = notices.filter(n => {
    if (n.type !== 'assigned') return true;
    const p = n.payload;
    const rule = p.editionId && tasks?.training?.find(t => t.editionId === p.editionId)?.rule;
    const id = p.releaseId || rule || p.editionId || p.pathId;
    const item = id && byId.get(id);
    if (!item || linked.has(item)) return true;
    linked.set(item, n);
    return false;
  });
  return { linked, updates };
}
