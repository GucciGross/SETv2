import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from './api';
import { useApiResource } from './useApiResource';
import { useApp } from '../stores/app';
import { uuid } from './utils';

export const operationPath = (space: string, name: string) => `/v1/spaces/${space}/tools/${name}`;
export async function runOperation<T>(space: string, name: string, args: object, signal?: AbortSignal) {
  const { result } = await api.post<{ result: T }>(operationPath(space, name), { arguments: args }, signal);
  return result;
}

export function useOperation<T>(space: string, name: string | null, args: object = {}) {
  const resource = useApiResource<{ result: T }>(name ? operationPath(space, name) : null, { arguments: args });
  return { ...resource, data: resource.data?.result };
}

/** Keep each request ID bound to its exact payload through retries. A later
 * session or workspace must never receive this result or retry the write. */
export function useMutation<T>(space: string) {
  const user = useApp((s) => s.user?.id);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const pending = useRef(false);
  const active = useRef(true);
  const retry = useRef<{ name: string; body: string; id: string }>();
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      retry.current = undefined;
    };
  }, [space, user]);
  function clear() {
    setError('');
    setConflict(false);
  }
  const sameSession = () =>
    active.current && user && useApp.getState().user?.id === user && space === useApp.getState().currentSpaceId;
  async function send(name: string, args: object, attempt?: { id: string; rejected: () => void }) {
    if (pending.current || !sameSession()) return;
    pending.current = true;
    setBusy(true);
    clear();
    const body = JSON.stringify(args);
    if (attempt || retry.current?.body !== body || retry.current.name !== name)
      retry.current = { name, body, id: attempt?.id ?? uuid() };
    try {
      const result = await runOperation<T>(space, name, { ...args, requestId: retry.current.id });
      if (!sameSession()) return;
      retry.current = undefined;
      return result;
    } catch (err) {
      if (!sameSession()) return;
      const known = err instanceof ApiError && err.status < 500;
      if (known) {
        retry.current = undefined;
        attempt?.rejected();
      }
      setConflict(err instanceof ApiError && err.status === 409);
      setError(known ? err.message : 'Couldn’t confirm the change. Reconnect and try again.');
    } finally {
      pending.current = false;
      if (sameSession()) setBusy(false);
    }
  }
  return { send, busy, error, conflict, clear };
}

export function useRefresh(events: string[], reload: () => void) {
  const keys = events.join(' ');
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const coalesce = () => {
      clearTimeout(timer);
      timer = setTimeout(reload, 110);
    };
    const types = [...keys.split(' '), 'set:space-meta-changed', 'focus', 'online'];
    for (const type of types) window.addEventListener(type, coalesce);
    return () => {
      clearTimeout(timer);
      for (const type of types) window.removeEventListener(type, coalesce);
    };
  }, [keys, reload]);
}
