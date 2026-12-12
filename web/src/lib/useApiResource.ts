import { useCallback, useEffect, useState } from 'react';
import { api } from './api';

interface Snapshot<T> {
  url: string;
  data?: T;
  error?: Error;
  loading: boolean;
}

/** Route-scoped reads. Hide the previous workspace immediately on navigation.
 * A failed refresh keeps the last confirmed data visible with a retry. */
export function useApiResource<T>(url: string | null) {
  const [snapshot, setSnapshot] = useState<Snapshot<T>>();
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision(v => v + 1), []);
  const update = useCallback((change: (current: T) => T) => {
    setSnapshot(s => s && s.url === url && s.data !== undefined ? { ...s, data: change(s.data) } : s);
  }, [url]);

  useEffect(() => {
    // Reopening a form at the same URL must start from a fresh response.
    if (!url) {
      setSnapshot(undefined);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    setSnapshot(s => ({ url, loading: true, data: s?.url === url ? s.data : undefined }));
    api.get<T>(url, signal).then(data => {
      if (!signal.aborted) setSnapshot({ url, data, loading: false });
    }).catch(error => {
      if (!signal.aborted) setSnapshot(s => ({ url, data: s?.data, loading: false, error }));
    });
    return () => controller.abort();
  }, [url, revision]);

  const current = snapshot?.url === url ? snapshot : undefined;
  return { data: current?.data, loading: current?.loading ?? !!url, error: current?.error, reload, update };
}
