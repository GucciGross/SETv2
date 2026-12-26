import { useCallback, useEffect, useState } from 'react';
import { api } from './api';

interface Snapshot<T> {
  key: string;
  data?: T;
  error?: Error;
  loading: boolean;
}

/** Route-scoped reads. Hide the previous workspace immediately on navigation.
 * A failed refresh keeps the last confirmed data visible with a retry. */
export function useApiResource<T>(url: string | null, post?: Record<string, unknown>) {
  // Read-only searches can keep sensitive terms out of URLs. Treat a new
  // request body like a new route, including abort and stale-response guards.
  const body = post && JSON.stringify(post);
  const key = body ? url + '\n' + body : url;
  const [snapshot, setSnapshot] = useState<Snapshot<T>>();
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision(v => v + 1), []);
  const update = useCallback((change: (current: T) => T) => {
    setSnapshot(s => s && s.key === key && s.data !== undefined ? { ...s, data: change(s.data) } : s);
  }, [key]);

  useEffect(() => {
    // Reopening a form at the same URL must start from a fresh response.
    if (!url || !key) {
      setSnapshot(undefined);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    setSnapshot(s => ({ key, loading: true, data: s?.key === key ? s.data : undefined }));
    const read = body ? api.post<T>(url, JSON.parse(body), signal) : api.get<T>(url, signal);
    read.then(data => {
      if (!signal.aborted) setSnapshot({ key, data, loading: false });
    }).catch(error => {
      if (!signal.aborted) setSnapshot(s => ({ key, data: s?.data, loading: false, error }));
    });
    return () => controller.abort();
  }, [url, key, body, revision]);

  const current = snapshot?.key === key ? snapshot : undefined;
  return { data: current?.data, loading: current?.loading ?? !!url, error: current?.error, reload, update };
}
