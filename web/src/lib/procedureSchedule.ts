import { useEffect } from 'react';
import { useApiResource } from './useApiResource';

export const checkLabels = { immediate: 'First decisions', practice: 'Day two practice', delayed: 'Day seven check' };
export type Stage = keyof typeof checkLabels;
export type ProcedureCheck = {
  stage: Stage; opensAt: string; closesAt: string; submittedAt?: string;
  state: 'done' | 'open' | 'upcoming' | 'missed' | 'closed'; correct?: number; total?: number;
};
export type ProcedureTask = {
  releaseId: string; title: string; pathId: string; editionId: string;
  assignedAt: string; acknowledgedAt?: string; active: boolean; checks: ProcedureCheck[];
  lessonCount?: number; lessonsDone?: number;
};
export const procedureApi = (spaceId: string) => '/spaces/' + spaceId + '/procedure-tasks';
export const localTime = (iso: string) => new Date(iso).toLocaleString(undefined, {
  dateStyle: 'medium', timeStyle: 'short',
});

// Compute schedule transitions against the server clock. Never open a form
// locally. The server determines whether the next window is actually open.
export function nextTransition(rows: { checks: ProcedureCheck[] }[], serverTime?: string) {
  const now = serverTime ? Date.parse(serverTime) : Date.now();
  let wait = Infinity;
  for (const row of rows) for (const c of row.checks ?? []) {
    if (c.state !== 'upcoming' && c.state !== 'open') continue;
    const at = Date.parse(c.state === 'open' ? c.closesAt : c.opensAt);
    if (at >= now) wait = Math.min(wait, at - now);
  }
  return wait;
}

export function useScheduleRefresh(reload: () => void, rows?: { checks: ProcedureCheck[] }[], serverTime?: string) {
  useEffect(() => {
    const wait = nextTransition(rows ?? [], serverTime);
    const timer = Number.isFinite(wait) ? window.setTimeout(reload, Math.min(2_000_000_000, wait + 500)) : undefined;
    const changed = (event: Event) => { if ((event as CustomEvent).detail?.pathId) reload(); };
    window.addEventListener('set:remote-page-update', changed);
    window.addEventListener('set:space-meta-changed', reload);
    window.addEventListener('focus', reload);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('set:remote-page-update', changed);
      window.removeEventListener('set:space-meta-changed', reload);
      window.removeEventListener('focus', reload);
    };
  }, [rows, serverTime, reload]);
}

export function useProcedureSchedule(spaceId: string | null) {
  const resource = useApiResource<{ tasks: ProcedureTask[]; serverTime?: string }>(spaceId ? procedureApi(spaceId) : null);
  useScheduleRefresh(resource.reload, resource.data?.tasks, resource.data?.serverTime);
  return resource;
}
