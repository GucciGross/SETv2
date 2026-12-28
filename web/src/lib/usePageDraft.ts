import { useCallback, useEffect, useRef, useState } from 'react';
import { useBlocker, type BlockerFunction } from 'react-router-dom';
import { confirmDialog } from '../components/Confirm';
import { toast } from '../components/Toast';
import type { PageLesson } from './learningPaths';
import { mdToDoc, type TNode } from './markdown';
import { api, ApiError } from './api';
import { uuid } from './utils';
import { useApp } from '../stores/app';

interface PageData {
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

type Change = { markdown: string; content?: TNode } | { title: string };
type Problem = 'failed' | 'conflict';
type Status = 'idle' | 'unsaved' | 'saving' | 'saved' | Problem;

function newDraft() {
  return {
    revision: null as string | null,
    historyId: undefined as string | undefined,
    flush: null as (() => void) | null,
    title: undefined as string | undefined,
    markdown: '',
    saving: false,
    problem: null as Problem | null,
    changes: [] as (Change & { requestId?: string })[],
  };
}

function pending(draft: ReturnType<typeof newDraft>) {
  return !!draft.flush || draft.title !== undefined || draft.changes.length > 0;
}

/** One per keyed page. Leave the failed write at the head of the queue:
 * a dropped response may need an identical retry before newer edits can
 * safely use the revision it returned. Drafts live only in this tab. */
export function usePageDraft(pageId: string | undefined, spaceId: string | undefined) {
  const [page, setPage] = useState<PageData | null>(null);
  const [title, setTitle] = useState('');
  const [loadFailed, setLoadFailed] = useState(false);
  const [status, setStatus] = useState<Status>('idle');
  const draft = useRef(newDraft());
  const generation = useRef(0);
  const path = `/pages/${pageId}`;

  const read = useCallback(async (discard: boolean) => {
    if (!pageId || (!discard && pending(draft.current))) return;
    const request = ++generation.current;
    setLoadFailed(false);
    try {
      const { page: result } = await api.get<{ page: PageData }>(path);
      if (request !== generation.current) return;
      if (result?.space_id !== spaceId || result.id !== pageId) throw Error('Page unavailable');
      draft.current = { ...newDraft(), markdown: result.markdown, revision: result.revision ?? null, historyId: result.history_id };
      setPage(result);
      setTitle(result.title);
      setStatus('idle');
    } catch {
      if (request !== generation.current) return;
      if (discard) toast('Could not load the latest page. Your draft is still here.', 'error');
      else setLoadFailed(true);
    }
  }, [path, pageId, spaceId]);
  const load = useCallback(() => read(false), [read]);

  async function drain() {
    const current = draft.current;
    if (current.saving || current.problem || !current.changes.length) return;
    current.saving = true;
    setStatus('saving');
    try {
      while (current.changes.length) {
        const change = current.changes[0];
        const body = current.historyId ? { ...change, baseId: current.historyId }
          : 'markdown' in change && current.revision ? { ...change, revision: current.revision } : change;
        const { page: saved } = await api.patch<{ page: PageData }>(path, body);
        current.historyId = saved.history_id;
        if ('markdown' in change) {
          if (saved.markdown !== change.markdown) throw new ApiError(409, 'Page changed');
          current.revision = saved.revision ?? null;
        } else if (spaceId) {
          void useApp.getState().loadPages(spaceId).catch(() => {});
        }
        // An acknowledgement must never replace text typed during the request.
        setPage(previous => previous && { ...previous, updated_at: saved.updated_at, history_id: saved.history_id,
          ...('title' in change ? { title: change.title } : {}) });
        current.changes.shift();
      }
      setStatus(pending(current) ? 'unsaved' : 'saved');
    } catch (error) {
      current.problem = error instanceof ApiError && error.status === 409 ? 'conflict' : 'failed';
      setStatus(current.problem);
    } finally { current.saving = false; }
  }

  function enqueue(change: Change) {
    const { changes } = draft.current;
    // The first payload may already be on the server. Coalesce only unsent edits.
    const index = changes.findIndex((item, i) => i > 0 && ('title' in item) === ('title' in change));
    const queued = draft.current.historyId ? { ...change, requestId: uuid() } : change;
    if (index < 0) changes.push(queued);
    else changes[index] = queued;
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
    enqueue(draft.current.historyId ? { markdown, content: content ?? mdToDoc(markdown) } : { markdown });
  }

  function retry() {
    if (draft.current.problem !== 'failed') return;
    draft.current.problem = null;
    void drain();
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
      void confirmDialog({ title: 'Leave without saving?', body: 'Your unsaved changes will be lost.',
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

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (!pending(draft.current) && !noteGuard.current) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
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

  return { page, title, load, loadFailed, changeTitle, saveTitle, onTyping, saveMarkdown, updateLesson, updateTags,
    status, retry, loadLatest, downloadDraft, noteGuard, cardWarning };
}
