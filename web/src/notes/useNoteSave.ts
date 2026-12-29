import { useEffect, useRef, useState } from 'react';
import { useBlocker } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import { uuid } from '../lib/utils';
import { useApp } from '../stores/app';
import { createBody, errorText, patch, type Edit, type Fields, type Note } from './model';

// Keep the exact in-flight edit separate from later keystrokes. Only edits
// survive locally, never a background copy of the rest of a private library.
type Draft = { id: string; baseId: string; time: number; changes: Partial<Fields>; pending?: Edit };
export const prefix = (user: string, space: string) => `set_note_draft:${user}:${space}:`;
export function drafts(user: string, space: string) {
  const results: { key: string; value: Draft }[] = [];
  try {
    const match = prefix(user, space);
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)!;
      if (!key.startsWith(match)) continue;
      const value = JSON.parse(localStorage.getItem(key) ?? 'null');
      if (value && typeof value.id === 'string' && typeof value.baseId === 'string' && value.changes)
        results.push({ key, value });
    }
  } catch {
    /* Browser storage may be unavailable. */
  }
  return results.sort((a, b) => b.value.time - a.value.time);
}

export function useNoteSave(
  initial: Note,
  user: string,
  space: string,
  saved: (note: Note, leaving?: boolean) => void,
  writable: boolean,
) {
  const root = '/spaces/' + space + '/notes';
  const [recovery, setRecovery] = useState(() =>
    writable ? drafts(user, space).filter((d) => d.value.id === initial.id) : [],
  );
  const key = useRef('');
  const base = useRef(initial);
  const latest = useRef(initial);
  const [note, show] = useState(initial);
  const [local, setLocal] = useState(true);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState<Note>();
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);
  const pending = useRef<Edit>();
  const running = useRef(false);
  // The editor owns the latest ProseMirror transaction until the short
  // typing pause. Mark it dirty now, serialize once when a boundary needs it.
  const editorFlush = useRef<() => void>();
  const checkpoint = useRef<ReturnType<typeof setTimeout>>();
  const parking = useRef(false);
  const ready = useRef(true);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const savedRef = useRef(saved);
  savedRef.current = saved;
  const identity = () => useApp.getState().user?.id === user && useApp.getState().currentSpaceId === space;
  const dirty = () =>
    !!editorFlush.current || !!pending.current || !!Object.keys(patch(base.current, latest.current)).length;
  const blocker = useBlocker(() => dirty());
  const leaving = useRef(false);
  leaving.current = blocker.state === 'blocked';
  const okay = () => ready.current && identity();

  function keep() {
    clearTimeout(timer.current);
    const unsaved = dirty();
    setChanged(unsaved);
    try {
      if (unsaved) {
        if (!key.current) key.current = prefix(user, space) + uuid();
        const draft: Draft = {
          id: base.current.id,
          baseId: base.current.baseId,
          time: Date.now(),
          changes: patch(base.current, latest.current),
          pending: pending.current,
        };
        localStorage.setItem(key.current, JSON.stringify(draft));
      } else if (key.current) localStorage.removeItem(key.current);
      setLocal(true);
    } catch {
      setLocal(false);
    }
  }

  function flushEditor() {
    const flush = editorFlush.current;
    editorFlush.current = undefined;
    clearTimeout(checkpoint.current);
    checkpoint.current = undefined;
    flush?.();
  }

  function typing(flush: () => void) {
    editorFlush.current = flush;
    clearTimeout(timer.current);
    setChanged(true);
    // Long continuous typing still gets a regular local checkpoint.
    checkpoint.current ??= setTimeout(flushEditor, 900);
  }

  function change(fields: Partial<Fields>, now = false) {
    if (!writable || (!okay() && !parking.current)) return;
    if ('markdown' in fields) {
      editorFlush.current = undefined;
      clearTimeout(checkpoint.current);
      checkpoint.current = undefined;
    } else flushEditor();
    latest.current = { ...latest.current, ...fields };
    show(latest.current);
    keep();
    if (!parking.current && !conflict && !running.current && (!error || !pending.current)) {
      setError('');
      timer.current = setTimeout(submit, now ? 0 : 500);
    }
  }

  async function submit() {
    if (!writable || !okay() || running.current || !dirty()) return;
    flushEditor();
    if (!dirty()) return;
    if (!latest.current.title.trim() && base.current.title) {
      latest.current = { ...latest.current, title: base.current.title };
      show(latest.current);
    }
    clearTimeout(timer.current);
    running.current = true;
    setBusy(true);
    setError('');
    try {
      while (dirty() && okay()) {
        const sent = pending.current ?? {
          requestId: uuid(),
          baseId: base.current.baseId,
          changes: patch(base.current, latest.current),
        };
        pending.current = sent;
        keep();
        const original = { ...base.current, ...sent.changes };
        const { note: next } = base.current.id
          ? await api.patch<{ note: Note }>(root + '/' + base.current.id, sent)
          : await api.post<{ note: Note }>(root, createBody(sent));
        if (!okay()) return;
        flushEditor();
        const more = patch(original, latest.current);
        // A concurrent merged paragraph must not be overwritten by the
        // remainder of a fast local typing burst.
        const diverged = 'markdown' in more && next.markdown !== original.markdown;
        pending.current = undefined;
        if (diverged) {
          setConflict(next);
          setError('The saved text changed while you were writing. Compare both versions.');
          keep();
          return;
        }
        base.current = next;
        latest.current = { ...next, ...more };
        show(latest.current);
        keep();
        if (!dirty()) savedRef.current(next, leaving.current);
      }
    } catch (err) {
      if (!okay()) return;
      flushEditor();
      const known = err instanceof ApiError && [400, 403, 404, 409, 413, 422].includes(err.status);
      if (known) pending.current = undefined;
      keep();
      setError(errorText(err, 'Couldn’t confirm the save. Reconnect and retry.'));
      if (err instanceof ApiError && err.status === 409 && base.current.id) {
        const result = await api.get<{ note: Note }>(root + '/' + base.current.id).catch(() => null);
        if (okay() && result && result.note.baseId !== base.current.baseId) setConflict(result.note);
      }
    } finally {
      running.current = false;
      if (okay()) setBusy(false);
    }
  }

  function resolve(next: Note, mine: boolean) {
    flushEditor();
    const changes = mine ? patch(base.current, latest.current) : {};
    base.current = next;
    latest.current = { ...next, ...changes };
    pending.current = undefined;
    show(latest.current);
    setError('');
    setConflict(undefined);
    keep();
    if (mine) void submit();
    else savedRef.current(next, leaving.current);
  }

  function recover(entry: (typeof recovery)[number], discard: boolean) {
    if (running.current || !okay() || dirty()) return;
    setRecovery((list) => list.filter((d) => d !== entry));
    if (discard) {
      try {
        localStorage.removeItem(entry.key);
      } catch {
        setLocal(false);
      }
      return;
    }
    const { value } = entry;
    pending.current = value.pending;
    key.current = entry.key;
    // Preserve the original revision even if the server changed offline.
    const server = base.current;
    base.current = { ...server, baseId: value.baseId };
    latest.current = { ...base.current, ...value.changes };
    show(latest.current);
    if (value.baseId !== server.baseId && !pending.current) {
      setConflict(server);
      setError('A newer version is available. Compare it with your draft.');
    }
    keep();
    if (value.baseId === server.baseId || value.pending) void submit();
  }

  const retry = useRef(() => {});
  retry.current = () => {
    if (!conflict) void submit();
  };
  useEffect(() => {
    ready.current = true;
    parking.current = false;
    const online = () => retry.current();
    const unload = (event: BeforeUnloadEvent) => {
      flushEditor();
      if (dirty()) {
        event.preventDefault();
        event.returnValue = true;
      }
    };
    const hide = () => {
      if (document.hidden) flushEditor();
    };
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', flushEditor);
    window.addEventListener('online', online);
    window.addEventListener('beforeunload', unload);
    return () => {
      parking.current = true;
      flushEditor();
      ready.current = false;
      clearTimeout(timer.current);
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', flushEditor);
      window.removeEventListener('online', online);
      window.removeEventListener('beforeunload', unload);
    };
  }, []);
  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    flushEditor();
    if (!dirty() && !busy) blocker.proceed();
    else if (!busy && !error && !conflict) void submit();
  }, [blocker, busy, error, conflict, changed]);

  return {
    note,
    busy,
    error,
    conflict,
    change,
    submit,
    changed,
    local,
    recovery,
    recover,
    resolve,
    blocker,
    typing,
    flushEditor,
  };
}
