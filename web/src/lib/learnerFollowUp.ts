import type { ProcedureCheck } from './procedureSchedule';

export interface Learner {
  userId: string;
  name: string;
  role: string;
  version?: string;
  assignedAt: string | null;
  acknowledgedAt: string | null;
  lessonsDone?: number;
  checks: ProcedureCheck[];
  groupIds?: string[];
}
export interface FollowUp {
  release: {
    releaseId: string; title: string; approvedAt: string; editionId: string;
    number: number; pathId: string; assessed: boolean; lessonCount?: number;
  };
  learners: Learner[];
  canAssign: boolean;
  canReport?: boolean;
  groups?: { id: string; name: string; report: boolean; assign: boolean }[];
  serverTime: string;
}

export const filters = {
  assigned: 'Assigned', missed: 'Missed checks', pending: 'Awaiting acknowledgement',
  open: 'Open now', review: 'Needs review', complete: 'Complete', available: 'Unassigned',
};
export type Filter = keyof typeof filters;
export function needsReview(check: ProcedureCheck) {
  return check.state === 'done' && check.stage !== 'practice' && check.total != null &&
    check.correct != null && check.correct * 5 < check.total * 4;
}
export function followUpGroups(learners: Learner[]) {
  const groups: Record<Filter, Learner[]> = {
    assigned: [], missed: [], pending: [], open: [], review: [], complete: [], available: [],
  };
  for (const row of learners) {
    if (!row.assignedAt) { if (row.version) groups.available.push(row); continue; }
    groups.assigned.push(row);
    if (!row.acknowledgedAt) groups.pending.push(row);
    if (row.checks.some(c => c.state === 'open')) groups.open.push(row);
    if (row.checks.some(c => c.state === 'missed')) groups.missed.push(row);
    if (row.checks.some(needsReview)) groups.review.push(row);
    if (row.acknowledgedAt && row.checks.every(c => c.state === 'done')) groups.complete.push(row);
  }
  // Put a missed opportunity first, then the soonest closing window.
  const priority = (row: Learner) => row.checks.some(c => c.state === 'missed') ? 0 :
    !row.acknowledgedAt ? 1 : row.checks.some(c => c.state === 'open') ? 2 : row.checks.some(needsReview) ? 3 : 4;
  const due = (row: Learner) => Date.parse(row.checks.find(c => c.state === 'open')?.closesAt ?? '') || Infinity;
  groups.assigned.sort((a,b) => priority(a) - priority(b) || due(a) - due(b));
  return groups;
}
