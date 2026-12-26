import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { useApiResource } from '../../lib/useApiResource';
import type { BotLook } from '../../lib/botLooks';
import type { QuestionSource, Selection } from '../../lib/sourceQuestion';

export const states = {
  pending: 'Waiting for agent', accepted: 'Accepted', running: 'In progress',
  completed: 'Completed', declined: 'Declined', cancelled: 'Cancelled',
};
export type SearchIn = 'workspace' | 'pages' | 'notebooks';
export type Passage = Selection & { chunkId?: string; source?: string; locator?: string; excerpt?: string };
export type SourceChange = 'updated' | 'unavailable' | 'available' | null;
export type WatchDiff = { previousRequest: string } & (
  | { kind: 'sources'; changes: SourceChange[]; compare?: number[] }
  | { kind: 'passages'; changes: ('new' | 'updated' | null)[]; gone: number }
  | { kind: 'priorities'; changes: ('different' | 'reference' | null)[]; fewer: number }
  | { kind: 'lesson'; step: 'next' | 'details' | 'none' }
);
export type ReplySteps = {
  listed: boolean; steps: string[]; revision: number; checked: number[]; blocked?: 'access' | 'source';
};
type WatchHome = { pinned: boolean; version: number };
export type Work = {
  id: string; requestId: string; summary: string; instructions: string; dueAt: string;
  agentId: string; agentName?: string; queueId?: string; enableInSet?: { previous: string | null };
  unread?: boolean; saved?: boolean; attention?: boolean; overdue?: boolean;
  searchIn?: SearchIn | null;
  watching?: boolean; watchStopped?: boolean; watchUpdate?: boolean; sourceWatch?: boolean;
  watch?: { enabled: boolean; generation: string | null; pickupId: string; checkedAt: string | null; latestRequest: string | null; home?: WatchHome; earlierUnread?: number; diff?: WatchDiff };
  draftRequested?: boolean; watchSkipped?: boolean;
  checklist?: ReplySteps;
  replyDraft?: { id: string | null; exists: boolean; published: boolean } | null;
  pickup?: 'queued' | 'waiting' | 'picked' | 'background' | 'interrupted' | null;
  native?: boolean; backgroundRun?: boolean; queueInSet?: boolean; queueProvider?: string | null;
  results?: { tool: 'list_pages'; pages: Selection[] } | { tool: 'list_my_tasks'; priorities?: unknown }
    | { tool: 'prepare_my_tasks'; priorities: unknown; references: (Passage | null)[]; practice?: unknown; practiceKey?: string }
    | { tool: 'get_next_learning_step'; current: unknown } | { tool: 'find_passages'; hits: Passage[]; practice?: unknown; practiceKey?: string }
    | { tool: 'source_quotes'; hits: Passage[]; unmatched: boolean };
  version: number; state: keyof typeof states; reply: string | null; request: string; canAssign?: boolean; canRepeat?: boolean; links?: Selection[];
};
export type InboxWork = Pick<Work, 'id' | 'state' | 'summary' | 'requestId' | 'version' | 'backgroundRun'
  | 'unread' | 'saved' | 'attention' | 'overdue' | 'watching' | 'watchStopped' | 'watchUpdate'> & {
  agentId: string; agentName: string; agentLook?: BotLook | null; updatedAt: string;
  changes?: import('../../lib/watchSummary').WatchCounts;
  watchControl?: { kind: 'sources' | 'search' | 'lesson' | 'priorities' | 'brief' | null;
    checkedAt: string | null; pickupId: string; generation: string; home?: WatchHome };
};
export type AssignmentFilter = 'all' | 'unread' | 'attention' | 'active' | 'saved' | 'watching' | 'stopped';
export type WatchUsage = { limit: number; watching: number; queued: number };
export type InboxAgent = { id: string; name: string; native: boolean; look: BotLook | null; usage: WatchUsage | null };
export type PinnedWatch = Pick<InboxWork, 'id' | 'agentName' | 'agentLook' | 'summary' | 'requestId' | 'updatedAt' | 'unread' | 'changes'> & {
  tool: 'find_passages' | 'watch_sources' | 'prepare_my_tasks' | 'list_my_tasks' | 'get_next_learning_step';
};
export type WorkList = { pins?: PinnedWatch[]; agent?: InboxAgent; items: (InboxWork | InboxWork & Work)[]; more: boolean; counts?: Record<AssignmentFilter, number> };
export const runningInSet = (item: Work) => item.pickup === 'background' || (item.backgroundRun && item.state === 'accepted');
export const active = (item: Pick<Work, 'state'>) => ['pending', 'accepted', 'running'].includes(item.state);
export const action = 'inline-flex min-h-11 items-center gap-1.5 font-medium text-set-accent hover:underline';
export function tomorrow() {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  date.setMinutes(0, 0, 0);
  return new Date(+date - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export type TaskRef = { pageId: string; index: number; revision: string };
export type Starter = (
  | { tool: 'find_passages'; keywords: string; expectedTask?: TaskRef; questionSources?: Pick<QuestionSource, 'id' | 'kind'>[]; watch?: true; pinHome?: true }
  | { tool: 'watch_sources'; pinHome?: true; sources: Pick<QuestionSource, 'id' | 'kind'>[] }
  | { tool: 'list_my_tasks' | 'prepare_my_tasks' | 'get_next_learning_step'; watch?: true; pinHome?: true }
  | { tool: 'list_pages' | 'get_agent_permissions' }
);

export type FirstTask = Starter & { requestId: string };
export function connectSetAgent(spaceId: string, providerConfirmation?: string, first?: FirstTask) {
  return api.post<{ id: string; requestId?: string }>('/spaces/' + spaceId + '/mcp/mine/background', { providerConfirmation, first });
}

export function agentWatches(spaceId: string, agentId?: string) {
  return '/app/space/' + spaceId + '/inbox?view=agents&filter=watching' + (agentId ? '&forAgent=' + agentId : '');
}

export function sendAssignment(spaceId: string, userId: string, agentId: string, request: {
  requestId: string; summary: string; instructions: string; dueAt: string;
  expectedTask?: TaskRef; questionSources?: Pick<QuestionSource, 'kind' | 'id'>[]; repeatOf?: string; pickupId?: string; searchIn?: SearchIn; privateDraft?: true; watch?: true; pinHome?: true;
}) {
  return api.post<{ result: { id: string; state: string } }>('/v1/spaces/' + spaceId + '/tools/create_handoff', {
    arguments: { ...request, agentId, recipientId: userId, requireMcpReply: true },
  });
}

// Poll only the open view. Text and replies stay off the connection list.
export function useAssignments(spaceId: string, agentId: string, query: string | null, busy: boolean) {
  const open = query !== null;
  const url = open ? '/spaces/' + spaceId + '/mcp/mine/' + agentId + '/handoffs?' + query : null;
  const { data, loading, error: offline, reload } = useApiResource<{ items: Work[]; more: boolean }>(url);
  const [until, watch] = useState(0);
  function refresh() {
    watch(Date.now() + 120_000);
    reload();
  }
  useEffect(() => {
    if (!open) return;
    watch(Date.now() + 120_000);
    window.addEventListener('focus', reload);
    return () => window.removeEventListener('focus', reload);
  }, [open, url, reload]);
  useEffect(() => {
    if (!open || loading || offline || busy || document.hidden || Date.now() > until || !data?.items.some(active)) return;
    const timer = window.setTimeout(reload, data.items.some(runningInSet) ? 1800 : 8000);
    return () => window.clearTimeout(timer);
  }, [open, loading, offline, busy, until, data, reload]);
  return { data, loading, offline, refresh };
}
