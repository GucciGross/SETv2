import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { useNotebookCatalog } from './notebookCatalog';
import { useApp } from '../stores/app';
import { captureKey, clearCapturedDraft } from '../notes/capture';
import { capturedNote, captureDestination, readRecent, recentKey, recentLinks, rememberVisit, saveRecent, type WorkKind } from './recentWork';

type Receipt = NonNullable<ReturnType<typeof capturedNote>> & {
  baseId: string;
  requestId: string;
  failed: boolean;
};
type Shortcut = {
  open: () => void;
  dismiss: () => void;
  failed: boolean;
  target?: { baseId: string; finish: (result: 'loaded' | 'failed') => void };
};
export const HomeCapture = createContext<Shortcut | undefined>(undefined);

// The shell stays mounted when a capture is saved in Work, a lesson or a page.
// Give Home an action, without putting the note ID or text in the dashboard DOM.
export function useHomeCapture(userId: string | undefined, spaceId: string | undefined) {
  const navigate = useNavigate();
  const { pathname, search, hash, state } = useLocation();
  // Only the Home action and its in-place retries need the captured revision.
  // List selections and history visits use the same URL to open the current note.
  const fromShortcut = useNavigationType() === 'PUSH' && state?.fromHomeCapture === true;
  const [note, setNote] = useState<Receipt>();
  const destination = captureDestination(note, userId, spaceId, pathname + search + hash);
  const active = !!destination;
  const dismiss = () => setNote(current => current === note ? undefined : current);
  useEffect(() => {
    if (!note) return;
    if (!active) {
      dismiss();
      return;
    }
    const clear = (event: StorageEvent) => {
      if (event.key === null || (event.key === note.key && (!event.newValue || event.newValue === 'paused')))
        dismiss();
    };
    window.addEventListener('storage', clear);
    return () => window.removeEventListener('storage', clear);
  }, [note, active]);
  function remember(id: string, baseId: string, requestId: string) {
    const link = capturedNote(userId, spaceId, id);
    if (!link) return false;
    setNote({ ...link, baseId, requestId, failed: false });
    return true;
  }
  if (!note || !destination || !userId || !spaceId) return { remember };
  const shortcut: Shortcut = {
    open: () => navigate(destination.path, { state: { fromHomeCapture: true } }),
    dismiss,
    failed: note.failed,
  };
  if (fromShortcut && destination.atNote) {
    shortcut.target = {
      baseId: note.baseId,
      finish(result) {
        if (result === 'failed') {
          if (!note.failed) setNote(current => current === note ? { ...note, failed: true } : current);
          return;
        }
        clearCapturedDraft(captureKey(userId, spaceId), note.requestId);
        dismiss();
      },
    };
  }
  return { remember, savedRequestId: note.requestId, shortcut };
}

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
  const shortcut = useContext(HomeCapture);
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
    if (action === 'clear' || action === 'pause') shortcut?.dismiss();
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
  const capture = active && Array.isArray(list) ? shortcut : undefined;
  return { items, capture, change, error, paused: list === 'paused', available: list !== 'unavailable' };
}
