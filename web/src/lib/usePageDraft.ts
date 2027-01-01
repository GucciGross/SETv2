import { useCallback, useEffect, useRef, useState } from 'react';
import { useBlocker, type BlockerFunction } from 'react-router-dom';
import { confirmDialog } from '../components/Confirm';
import { toast } from '../components/Toast';
import type { PageLesson } from './learningPaths';
import { mdToDoc, type TNode } from './markdown';
import { api, ApiError } from './api';
import { uuid } from './utils';
import { pageBase, parseDraft, proposed, type DraftCopy, type PageBase, type PageChange } from './pageChanges';
import { useApp } from '../stores/app';

export interface PageData {
  id: string;
  space_id: string;
  title: string;
  icon: string | null;
  tags?: string[];
  is_template?: boolean;
  markdown: string;
  content?: TNode;
  richLesson?: boolean;
  revision?: string | null;
  history_id?: string;
  activeReleaseId?: string | null;
  updated_at: string;
  is_daily: boolean;
  lessons?: PageLesson[];
  workingCopy?: boolean;
  superseded?: boolean;
  editionUrl?: string;
}

type Problem = 'failed' | 'conflict' | 'restored';
type Status = 'idle' | 'unsaved' | 'saving' | 'saved' | Problem;

function newDraft(page?: PageData) {
  return {
    base: page && pageBase(page),
    revision: page?.revision ?? null,
    flush: null as (() => void) | null,
    title: undefined as string | undefined,
    markdown: page?.markdown ?? '',
    saving: false,
    problem: null as Problem | null,
    changes: [] as PageChange[],
  };
}

function pending(draft: ReturnType<typeof newDraft>) {
  return !!draft.flush || draft.title !== undefined || draft.changes.length > 0;
}

/** One per keyed page. Leave the failed write at the head of the queue:
 * a dropped response may need an identical retry before newer edits can
 * safely use the revision it returned. Drafts live only in this tab. */
export function usePageDraft(pageId: string | undefined, spaceId: string | undefined, canEdit: boolean) {
  const user = useApp(s => s.user?.id);
  const key = canEdit && user && spaceId && pageId ? `set_page:1:${user}:${spaceId}:${pageId}` : null;
  const [localError, setLocalError] = useState(false);
  const [comparison, compare] = useState<DraftCopy>();
  const leaving = useRef(false);
  const [page, setPage] = useState<PageData | null>(null);
  const [title, setTitle] = useState('');
  const [loadProblem, setLoadProblem] = useState<'access' | 'missing' | 'network' | 'failed'>();
  const [status, setStatus] = useState<Status>('idle');
  const draft = useRef(newDraft());
  const generation = useRef(0);
  const path = `/pages/${pageId}`;
  const revoke = useCallback((missing = false) => {
    // Invalidate old reads and the save queue. Any saved tab draft can be
    // recovered only after a fresh, authorized read of this same page.
    generation.current++;
    draft.current = newDraft();
    setPage(null);
    setTitle('');
    compare(undefined);
    setLoadProblem(missing ? 'missing' : 'access');
  }, []);

  function persist() {
    const { base, changes } = draft.current;
    if (!key || !base) return;
    try {
      if (changes.length) sessionStorage.setItem(key, JSON.stringify({ base, changes }));
      else sessionStorage.removeItem(key);
      setLocalError(false);
    } catch { setLocalError(true); }
  }

  const read = useCallback(async (discard: boolean) => {
    if (!pageId || (!discard && pending(draft.current))) return;
    const request = ++generation.current;
    try {
      const { page: result } = await api.get<{ page: PageData }>(path);
      if (request !== generation.current) return;
      if (!result || result.space_id !== spaceId || result.id !== pageId) throw new ApiError(404, 'Page unavailable');
      setLoadProblem(undefined);
      let copy: DraftCopy | undefined;
      if (key && result.history_id) {
        try {
          if (discard) sessionStorage.removeItem(key);
          else copy = parseDraft(sessionStorage.getItem(key));
        } catch { setLocalError(true); }
      }
      if (copy) {
        const restored = proposed(copy);
        const problem = copy.base.history_id === result.history_id &&
          copy.base.activeReleaseId === result.activeReleaseId ? 'restored' : 'conflict';
        draft.current = { ...newDraft(result), ...copy, problem, markdown: restored.markdown, revision: copy.base.revision ?? null };
        setPage({ ...result, ...restored, richLesson: result.richLesson && copy.changes.every(c => c.markdown === undefined) });
        setTitle(restored.title);
        setStatus(problem);
      } else {
        draft.current = newDraft(result);
        setPage(result);
        setTitle(result.title);
        setStatus('idle');
      }
    } catch (error) {
      if (request !== generation.current) return;
      const code = error instanceof ApiError ? error.status : undefined;
      if (code === 401 || code === 402 || code === 403 || code === 404) {
        revoke(code === 404);
      } else if (discard) toast('Could not load the latest page. Your draft is still here.', 'error');
      else setLoadProblem(!code && error instanceof TypeError ? 'network' : 'failed');
    }
  }, [path, pageId, spaceId, key, revoke]);
  const load = useCallback(() => read(false), [read]);

  async function drain() {
    const current = draft.current;
    if (current.saving || current.problem || !current.changes.length || leaving.current) return;
    current.saving = true;
    setStatus('saving');
    try {
      while (current.changes.length) {
        const change = current.changes[0];
        if (!canEdit || leaving.current || useApp.getState().user?.id !== user) throw Error('Editor changed');
        const base = current.base;
        const body = base ? { ...change, baseId: base.history_id,
          ...(change.markdown !== undefined && base.revision && base.activeReleaseId !== undefined &&
            { revision: base.revision, expectedReleaseId: base.activeReleaseId }) }
          : change.markdown !== undefined && current.revision ? { ...change, revision: current.revision } : change;
        const { page: saved } = await api.patch<{ page: PageData }>(path, body);
        if (current !== draft.current || leaving.current) return;
        if ((change.markdown !== undefined && saved.markdown !== change.markdown) ||
            (base && (!saved.history_id || saved.id !== pageId || saved.space_id !== spaceId ||
              (change.title !== undefined && saved.title !== change.title)))) throw new ApiError(409, 'Page changed');
        current.base = pageBase({ ...saved, activeReleaseId: base?.activeReleaseId });
        if (change.markdown !== undefined) current.revision = saved.revision ?? null;
        if (change.title !== undefined && spaceId) {
          void useApp.getState().loadPages(spaceId).catch(() => {});
        }
        // An acknowledgement must never replace text typed during the request.
        setPage(previous => previous && { ...previous, updated_at: saved.updated_at, history_id: saved.history_id,
          revision: current.revision, ...(change.title !== undefined ? { title: change.title } : {}) });
        current.changes.shift();
        persist();
      }
      setStatus(pending(current) ? 'unsaved' : 'saved');
      if (current.base?.activeReleaseId && !pending(current)) void load();
    } catch (error) {
      if (current !== draft.current || leaving.current) return;
      current.problem = error instanceof ApiError && error.status === 409 ? 'conflict' : 'failed';
      setStatus(current.problem);
    } finally { current.saving = false; }
  }

  function enqueue(change: PageChange) {
    const { changes } = draft.current;
    // The first payload may already be on the server. Coalesce only unsent edits.
    const index = changes.findIndex((item, i) => i > 0 && ('title' in item) === ('title' in change));
    const queued = draft.current.base ? { ...change, requestId: uuid() } : change;
    if (index < 0) changes.push(queued);
    else changes[index] = queued;
    persist();
    void drain();
  }

  function edited() {
    generation.current++;
    if (!draft.current.problem && !draft.current.saving) setStatus('unsaved');
  }

  function changeTitle(value: string) {
    draft.current.title = value;
    setTitle(value);
    edited();
  }

  function saveTitle() {
    const value = draft.current.title;
    if (value === undefined) return;
    draft.current.title = undefined;
    const next = value.trim() || page?.title || '';
    setTitle(next);
    if (next !== page?.title || draft.current.changes.some(item => 'title' in item)) enqueue({ title: next });
    else if (!pending(draft.current)) setStatus('idle');
  }

  function onTyping(flush: () => void) {
    draft.current.flush = flush;
    edited();
  }

  function saveMarkdown(markdown: string, content?: TNode) {
    generation.current++;
    draft.current.flush = null;
    draft.current.markdown = markdown;
    setPage(previous => previous && { ...previous, markdown, richLesson: false, content });
    // Removing the last unsupported mark can leave the Markdown identical.
    // Send the canonical plain document too, so that removal is explicit.
    enqueue(draft.current.base ? { markdown, content: content ?? mdToDoc(markdown) } : { markdown });
  }

  function retry() {
    if (draft.current.problem !== 'failed' && draft.current.problem !== 'restored') return;
    draft.current.problem = null;
    void drain();
  }

  function review() {
    draft.current.flush?.();
    saveTitle();
    const { base, changes } = draft.current;
    if (base && canEdit) compare({ base, changes: [...changes] });
  }

  function resolve(live: PageData & PageBase, change: PageChange) {
    if (!comparison || !canEdit || pageId !== live.id || spaceId !== live.space_id) return;
    compare(undefined);
    draft.current = newDraft(live);
    setPage({ ...live, ...change, ...(change.markdown !== undefined && { richLesson: false }) });
    setTitle(change.title ?? live.title);
    draft.current.markdown = change.markdown ?? live.markdown;
    if (Object.keys(change).length) enqueue(change);
    else {
      persist();
      setStatus('idle');
      void load();
    }
  }

  async function loadLatest() {
    if (await confirmDialog({ title: 'Discard your draft?', body: 'Load the latest version and discard your unsaved edits.',
      confirmLabel: 'Load latest', cancelLabel: 'Keep editing', danger: true })) {
      draft.current.flush?.();
      await read(true);
    }
  }

  function downloadDraft() {
    draft.current.flush?.();
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([draft.current.markdown], { type: 'text/markdown;charset=utf-8' }));
    link.download = `${title || 'Untitled'} (draft).md`;
    link.click();
    URL.revokeObjectURL(link.href);
  }

  // The router supports a single blocker. A private note belongs to a step,
  // so it must also guard changing the query on this same page.
  const cardWarning = useRef('');
  const noteGuard = useRef<(() => Promise<boolean>) | null>(null);
  const blocker = useBlocker(useCallback<BlockerFunction>(({ currentLocation, nextLocation }) =>
    !!noteGuard.current || (currentLocation.pathname !== nextLocation.pathname && (!!cardWarning.current || pending(draft.current))), []));
  const asking = useRef(false);
  useEffect(() => {
    if (blocker.state !== 'blocked' || asking.current) return;
    const proceed = () => {
      if (cardWarning.current && !confirm(cardWarning.current)) blocker.reset();
      else blocker.proceed();
    };
    const leavePage = () => {
      draft.current.flush?.();
      saveTitle();
      if (!pending(draft.current)) { proceed(); return; }
      if (!draft.current.problem) return; // proceed once the pending write succeeds
      asking.current = true;
      void confirmDialog({ title: 'Leave without saving?', body: key && draft.current.base && !localError
        ? 'Your draft stays in this tab until you close it.' : 'Your unsaved changes will be lost.',
        confirmLabel: 'Leave without saving', cancelLabel: 'Keep editing', danger: true }).then(leave => {
        asking.current = false;
        if (leave) proceed();
        else blocker.reset();
      });
    };
    if (!noteGuard.current) return leavePage();
    asking.current = true;
    void noteGuard.current().then(leave => {
      asking.current = false;
      if (leave) leavePage();
      else blocker.reset();
    });
  }, [blocker, status]);

  const flushLocal = useRef(() => {});
  flushLocal.current = () => { draft.current.flush?.(); saveTitle(); };
  useEffect(() => {
    leaving.current = false;
    const hide = () => { if (document.hidden && pending(draft.current)) flushLocal.current(); };
    const warn = (event: BeforeUnloadEvent) => {
      if (!pending(draft.current) && !noteGuard.current) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', hide);
    return () => {
      window.removeEventListener('beforeunload', warn);
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', hide);
      leaving.current = true;
      if (pending(draft.current)) flushLocal.current();
    };
  }, []);

  // Changing the step query keeps this editor mounted. Back should show a
  // just-confirmed completion without reloading or replacing unsaved text.
  function updateLesson(pathId: string, index: number, done: boolean) {
    setPage(current => current?.lessons ? {
      ...current,
      lessons: current.lessons.map(step =>
        step.pathId === pathId && step.index === index ? { ...step, done } : step),
    } : current);
  }

  function updateTags(tags: string[]) {
    setPage(current => current && current.id === pageId ? { ...current, tags } : current);
  }

  return { page, title, load, loadProblem, revoke, changeTitle, saveTitle, onTyping, saveMarkdown, updateLesson, updateTags,
    status, retry, loadLatest, downloadDraft, noteGuard, cardWarning,
    comparison, review, resolve, closeComparison: () => compare(undefined), localError };
}
