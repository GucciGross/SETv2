import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { CalendarDays, CloudSun, Dices, FilePlus, BookMarked, Columns3, NotebookPen, Search, type LucideIcon } from 'lucide-react';
import { api } from '../lib/api';
import { useApp } from '../stores/app';
import { useNewPage } from '../lib/useNewPage';
import WorkspaceSearch from './WorkspaceSearch';
import type { Command } from './useWorkspaceShortcuts';

export default function CommandPalette({ spaceId }: { spaceId: string }) {
  const [initial, show] = useState<string>();
  const open = initial !== undefined;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        if (!open && document.querySelector('dialog[open]')) return;
        event.preventDefault();
        if (!event.repeat) show(value => value === undefined ? '' : undefined);
      }
    };
    const browse = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail?.spaceId === spaceId && typeof detail.tag === 'string') show('#' + detail.tag);
    };
    window.addEventListener('set:find-tag', browse);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('set:find-tag', browse);
    };
  }, [spaceId, open]);

  return <>
    <button type="button" className="set-btn-ghost inline-flex h-11 w-11 shrink-0 items-center justify-center gap-3 p-0 md:h-9 md:w-auto md:px-2"
      aria-label="Open command palette" aria-haspopup="dialog" aria-expanded={open} onClick={() => show('')}>
      <Search size={17} />
      <span className="set-command-label hidden text-sm lg:block">Search or run a command</span>
      <kbd className="hidden rounded border border-set-border px-1.5 py-0.5 font-sans text-xs text-set-dim md:block">
        {/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'}
      </kbd>
    </button>
    {open && <PaletteDialog spaceId={spaceId} initial={initial} close={() => show(undefined)} />}
  </>;
}

function PaletteDialog({ spaceId, close, initial }: { spaceId: string; close: () => void; initial: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const navigate = useNavigate();
  const space = useApp(s => s.spaces.find(space => space.id === spaceId));
  const role = space?.role;
  const pages = useApp(s => s.pages);
  const { newPage } = useNewPage(spaceId);

  // Native modal focus scope also restores the previous field on dismissal.
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  const base = `/app/space/${spaceId}`;
  const openPage = (id: string) => navigate(`${base}/page/${id}`);
  const commands: Command[] = [];
  const add = (icon: LucideIcon, title: string, run: Command['run'], writes = true) => {
    commands.push({ kind: 'command', icon, title, run, writes });
  };

  const surface = useLocation().pathname.slice(base.length + 1).split('/')[0];
  const canEdit = role === 'owner' || role === 'editor';
  const newNote = () => add(NotebookPen, 'New private note', () => navigate(base + '/notes/new'));
  const newIssue = () => add(Columns3, 'New issue', () => navigate(base + '/work/new'));
  const canWrite = canEdit || space?.permissions?.includes('drafts');
  if (surface === 'notes' && canWrite) newNote();
  if (surface === 'work' && canEdit) newIssue();
  const grantedPages = space?.permissions?.includes('pages');
  if (grantedPages || role === 'owner' || role === 'editor') {
    add(FilePlus, 'New page', async () => { await newPage(); });
  }
  if (surface !== 'notes' && canWrite) newNote();
  if (surface !== 'work' && canEdit) newIssue();
  add(NotebookPen, 'Open private notes', () => navigate(base + '/notes'), false);
  add(Columns3, 'Open Work', () => navigate(base + '/work'), false);
  add(BookMarked, 'Open Memory', () => navigate(base + '/memory'), false);
  if (canEdit) {
    add(CalendarDays, "Today's note", async () => {
      const { page } = await api.post(`/spaces/${spaceId}/daily`);
      openPage(page.id);
    });
    add(CloudSun, "Write today's brief", async () => {
      const { pageId } = await api.post(`/spaces/${spaceId}/brief/to-daily`);
      if (pageId) openPage(pageId);
    });
  }
  const pool = pages.filter(page => page.title);
  if (pool.length) add(Dices, 'Surprise me — open a random page', () => {
    openPage(pool[Math.floor(Math.random() * pool.length)].id);
  }, false);

  return (
    <dialog ref={dialog} aria-label="Command palette"
      className="set-card fixed inset-x-0 top-[12dvh] bottom-auto mx-auto my-0 w-[calc(100%-2rem)] max-w-lg p-0 text-set-text shadow-pop backdrop:bg-black/60"
      onCancel={close}
      onClick={event => { if (event.target === event.currentTarget) close(); }}>
      <WorkspaceSearch spaceId={spaceId} commands={commands} onDismiss={close} initial={initial} />
      <div className="hidden gap-4 border-t border-set-border px-4 py-2.5 text-xs text-set-dim md:flex">
        <span>↑↓ Navigate</span><span>↵ Open</span><span className="ml-auto">Ctrl / ⌘ K</span>
      </div>
    </dialog>
  );
}
