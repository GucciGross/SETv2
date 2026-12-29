import { LockKeyhole, Bot, Users } from 'lucide-react';

export const scopes = {
  personal: { name: 'Just me', icon: LockKeyhole },
  workspace: { name: 'Workspace', icon: Users },
  agent: { name: 'Agent', icon: Bot },
};
export const kinds = {
  fact: 'Fact',
  preference: 'Preference',
  decision: 'Decision',
  observation: 'Observation',
  task: 'Task',
  insight: 'Inferred insight',
  instruction: 'Approved passage',
};
export const states = {
  current: 'Current',
  expired: 'Expired',
  changed: 'Source changed',
  unavailable: 'Source unavailable',
  disputed: 'Conflicting statements',
};
export type Scope = keyof typeof scopes;
export type Kind = keyof typeof kinds;
export type Source = { sourceKind: 'page' | 'note'; sourceId: string };
export type Evidence = Source & {
  title: string;
  url: string;
  markdown: string;
  revision: string;
  releaseId: string | null;
};
export type Statement = {
  topic: string;
  statement: string;
  kind: Kind;
  project: string | null;
  observedAt: string;
  expiresAt: string | null;
  evidence: string;
  revision: string;
  releaseId: string | null;
};
export type Memory = Source & {
  observationId: string;
  scope: Scope;
  agentId: string | null;
  agentName: string | null;
  status: keyof typeof states;
  sourceTitle: string | null;
  url: string | null;
  version: number;
  data: Statement | null;
  why: string[];
  recordedBy: string | null;
  updatedAt: string;
  createdAt: string;
  userId: string;
  authority: 'approved_quote' | 'member' | 'agent' | 'inference' | 'withheld';
  canEdit: boolean;
  duplicates: number;
  conflicts: number;
};
export type List = { observations: Memory[]; nextOffset: number | null };
export type History = {
  uses?: import('../components/ProcedureUses').Uses;
  observation: Memory;
  history: {
    version: number;
    createdAt: string;
    recordedBy: string | null;
    data: Statement;
    supersededBy: number | null;
    suggestion?: { proposalId: string; agentId: string; decision: 'accepted' | 'edited' } | null;
  }[];
  nextOffset: number | null;
};
export type Receipt = { observationId: string; requestId: string; version: number; eventId: string };
export function audience(item: Memory) {
  if (item.scope === 'workspace') return 'Workspace members and connections with page and memory access';
  if (item.scope === 'agent')
    return (
      'You and ' +
      (item.agentName || 'the connection') +
      ' · ' +
      item.agentId?.slice(0, 8) +
      ' while access is active'
    );
  return 'Only you';
}
export const date = (value: string) =>
  new Date(value).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
export type MemoryKey = Pick<Memory, 'observationId' | 'sourceKind'> & Partial<Pick<Memory, 'version' | 'why'>>;
export const keyOf = (m: MemoryKey) => ({ observationId: m.observationId, sourceKind: m.sourceKind });
export function localTime(value: string) {
  const d = new Date(value);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
