import { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useNotebookCatalog } from './notebookCatalog';
import { useApp } from '../stores/app';
import { readRecent, recentKey, recentLinks, rememberVisit, saveRecent, type WorkKind } from './recentWork';

export function useRememberVisit(spaceId: string | undefined, kind: WorkKind, id?: string) {
  const userId = useApp(s => s.currentSpaceId === spaceId ? s.user?.id : undefined);
  const { search } = useLocation();
  useEffect(() => {
    // A lesson or review must be resumed through its own route and progress.
    if (spaceId && userId && id && !search) rememberVisit(recentKey(userId, spaceId), kind, id);
  }, [userId, spaceId, kind, id, search]);
}

// The Dashboard is keyed by account and workspace. Reuse the lists already
// loaded by the shell, with no additional page or notebook requests.
export function useRecentWork(userId: string, spaceId: string) {
  const key = recentKey(userId, spaceId);
  const active = useApp(s => s.currentSpaceId === spaceId && s.user?.id === userId);
  const pages = useApp(s => s.pages);
  const shell = useNotebookCatalog();
  const [list, setList] = useState(() => readRecent(key));
  const [error, setError] = useState(false);
  useEffect(() => {
    const refresh = (event: StorageEvent) => {
      if (event.key !== null && event.key !== key) return;
      setList(readRecent(key));
      setError(false);
    };
    window.addEventListener('storage', refresh);
    return () => window.removeEventListener('storage', refresh);
  }, [key]);
  const items = useMemo(() => active ? recentLinks(list, pages, shell?.notebooks ?? []) : [], [active, pages, shell?.notebooks, list]);
  function change(action: 'clear' | 'pause' | 'enable' | { remove: string }) {
    const stored = readRecent(key);
    if (stored === 'unavailable' || (stored === 'paused' && action !== 'enable')) {
      setList(stored);
      return;
    }
    const next = action === 'pause' ? 'paused' : typeof action === 'object' && Array.isArray(stored)
      ? stored.filter(route => route !== action.remove) : [];
    if (!saveRecent(key, next)) return setError(true);
    setList(next);
    setError(false);
  }
  return { items, change, error, paused: list === 'paused', available: list !== 'unavailable' };
}
