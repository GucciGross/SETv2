import { useEffect } from 'react';
import { useApiResource } from './useApiResource';

import { nextTransition, procedureApi, type ProcedureTask, type ProcedureCheck } from './learningCalendar';
export { checkLabels, localTime, nextTransition, procedureApi, type ProcedureTask, type ProcedureCheck, type Stage } from './learningCalendar';

export function requestedAssignment(search: string) {
  const id = new URLSearchParams(search).get('release');
  return id && /^[a-f0-9-]{36}$/i.test(id) ? id : null;
}

export function useScheduleRefresh(reload: () => void, rows?: { checks: ProcedureCheck[] }[], serverTime?: string) {
  useEffect(() => {
    const wait = nextTransition(rows ?? [], serverTime);
    const timer = Number.isFinite(wait) ? window.setTimeout(reload, Math.min(2_000_000_000, wait + 500)) : undefined;
    const changed = (event: Event) => { if ((event as CustomEvent).detail?.pathId) reload(); };
    window.addEventListener('set:remote-page-update', changed);
    window.addEventListener('set:training-changed', reload);
    window.addEventListener('set:space-meta-changed', reload);
    window.addEventListener('focus', reload);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('set:remote-page-update', changed);
      window.removeEventListener('set:training-changed', reload);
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
