/** Approval state is keyed by thread + server run + tool call, never a tool name. */
export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'expired' | 'cancelled' | 'unavailable';
export type ApprovalDecision = 'approve' | 'reject';
export type Execution = 'waiting' | 'ready' | 'running' | 'succeeded' | 'failed' | 'uncertain' | 'stopped';
export const executionText: Record<Execution, string> = {
  waiting: 'Waiting for a decision.',
  ready: 'Approved. Waiting for Copilot to start.',
  running: 'Approved. Copilot is working on this action.',
  succeeded: 'Approved and completed.',
  failed: 'Approved. The tool reported a failure.',
  stopped: 'Approved. Copilot stopped before starting the action.',
  uncertain: 'Approved. Copilot lost confirmation. Check the workspace before trying again.',
};
export const settled = (value?: Execution) => !!value && !['waiting','ready','running'].includes(value);
export interface Approval {
  runId: string; callId: string; threadId: string; spaceId: string;
  tool: string; args: unknown; expiresAt: number; status: ApprovalStatus;
  submitting?: ApprovalDecision; error?: string; execution?: Execution;
}
export const approvalKey = (a: Pick<Approval, 'threadId' | 'runId' | 'callId'>) => JSON.stringify([a.threadId, a.runId, a.callId]);
const statuses: ApprovalStatus[] = ['pending', 'approved', 'rejected', 'expired', 'cancelled', 'unavailable'];
export const isApprovalStatus = (v: unknown): v is ApprovalStatus => statuses.includes(v as ApprovalStatus);
export function readApproval(value: unknown, spaceId: string | null): Approval | undefined {
  if (!value || typeof value !== 'object') return;
  const a = value as Record<string, unknown>;
  if (!['runId', 'callId', 'threadId', 'spaceId', 'tool'].every((key) => typeof a[key] === 'string' && (a[key] as string).length > 0)) return;
  if (a.spaceId !== spaceId || typeof a.expiresAt !== 'number' || !Number.isFinite(a.expiresAt)) return;
  return { ...a, status: 'pending', submitting: undefined, error: undefined } as unknown as Approval;
}
export type ApprovalAction =
  | { type: 'request'; approval: Approval }
  | { type: 'submit'; key: string; decision: ApprovalDecision }
  | { type: 'update'; key: string; patch: Pick<Approval, 'status' | 'error' | 'execution'> }
  | { type: 'end'; threadId: string };
export function approvalReducer(state: Approval[], action: ApprovalAction): Approval[] {
  if (action.type === 'request') {
    // Replayed events must not re-enable a decision which has already settled.
    return state.some((a) => approvalKey(a) === approvalKey(action.approval)) ? state : [...state, action.approval];
  }
  if (action.type === 'end') return state.map((a) => a.threadId === action.threadId && a.status === 'pending'
    ? { ...a, status: 'cancelled', submitting: undefined, error: undefined } : a);
  return state.map((a) => {
    if (approvalKey(a) !== action.key) return a;
    if (action.type === 'submit') {
      if (a.status !== 'pending' || a.submitting) return a;
      return { ...a, submitting: action.decision, error: undefined };
    }
    // A delayed failure must not undo a receipt or invite another submission.
    const { status, error } = action.patch;
    if (a.status !== 'pending' && (status === 'pending' || status === 'unavailable')) return a;
    const next = action.patch.execution;
    const execution = settled(a.execution) || !next || (a.execution === 'running' && next === 'ready') ? a.execution : next;
    return { ...a, status, execution, error, submitting: undefined };
  });
}
export function parseToolResult(value: unknown): any {
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { return value; }
}
export function toolFailure(value: unknown): string | undefined {
  const result = parseToolResult(value);
  if (!result || typeof result !== 'object') return;
  if (result.approval?.status === 'expired') return 'Approval expired without a decision. No change was made.';
  if (result.approval?.status === 'cancelled') return 'Request cancelled. No change was made.';
  if (result.rejected || result.approval?.status === 'rejected') return 'Action rejected. No change was made.';
  if (result.error) return typeof result.error === 'string' ? result.error : 'This action could not be completed.';
  if (result.ok === false || result.executed === false) return result.note ?? 'This action was not completed.';
}
