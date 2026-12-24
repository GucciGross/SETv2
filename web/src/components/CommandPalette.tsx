import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  BookOpen, Bot, CalendarDays, CloudSun, Compass, Dices, FilePlus, GraduationCap, KeyRound, ListTodo, Network, Plug, Search, Settings, type LucideIcon,
} from 'lucide-react';
import { api } from '../lib/api';
import { useApp } from '../stores/app';
import WorkspaceSearch, { type Command } from './WorkspaceSearch';
import { customizeBot } from './BotCustomizer';
import { openGuide } from './onboarding/QuickGuide';

export default function CommandPalette({ spaceId }: { spaceId: string }) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        if (!event.repeat) setOpen(value => !value);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return <>
    <button type="button" className="set-btn-ghost inline-flex h-11 w-11 shrink-0 items-center justify-center gap-3 p-0 md:h-9 md:w-auto md:px-2"
      aria-label="Open command palette" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
      <Search size={17} />
      <span className="hidden text-sm lg:block">Search or run a command</span>
      <kbd className="hidden rounded border border-set-border px-1.5 py-0.5 font-sans text-xs text-set-dim md:block">
        {/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'}
      </kbd>
    </button>
    {open && <PaletteDialog spaceId={spaceId} close={() => setOpen(false)} />}
  </>;
}

function PaletteDialog({ spaceId, close }: { spaceId: string; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const navigate = useNavigate();
  const space = useApp(s => s.spaces.find(space => space.id === spaceId));
  const role = space?.role;
  const pages = useApp(s => s.pages);
  const pathsEnabled = useApp(s => s.surfaces.paths);
  const createPage = useApp(s => s.createPage);

  // Native modal focus scope also restores the previous field on dismissal.
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  const base = `/app/space/${spaceId}`;
  const openPage = (id: string) => navigate(`${base}/page/${id}`);
  const commands: Command[] = [];
  const add = (icon: LucideIcon, title: string, run: Command['run']) => {
    commands.push({ kind: 'command', icon, title, run });
  };

  const grantedPages = space?.permissions?.includes('pages');
  if (grantedPages || role === 'owner' || role === 'editor') {
    add(FilePlus, 'New page', async () => {
      const page = await createPage({ spaceId, title: 'Untitled' });
      openPage(page.id);
    });
  }
  if (role === 'owner' || role === 'editor') {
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
  });
  add(ListTodo, 'My Tasks', () => navigate(`${base}/tasks`));
  if (pathsEnabled) {
    add(GraduationCap, 'Learning Paths', () => navigate(`${base}/paths`));
    add(GraduationCap, 'Practice', () => navigate(`${base}/practice`));
  }
  add(Network, 'Graph', () => navigate(`${base}/graph`));
  add(BookOpen, 'Notebooks', () => navigate(`${base}/notebooks`));
  add(BookOpen, 'Docs', () => navigate(`${base}/docs`));
  add(Compass, 'Quick guide and tour', openGuide);
  add(Bot, 'Customize bot and mascot', customizeBot);
  if (!space?.permissions || space.permissions.includes('mcpUse'))
    add(Plug, 'Connect an agent with MCP', () => navigate(`${base}/settings?tab=mcp`));
  if (!space?.permissions || space.permissions.includes('contentApi'))
    add(KeyRound, 'Create a Content API key', () => navigate(`${base}/settings?tab=mcp&connect=api`));
  add(Plug, 'My access and connected apps', () => navigate(`${base}/settings?tab=mcp&connect=access`));
  add(Settings, 'Settings', () => navigate(`${base}/settings`));

  return (
    <dialog ref={dialog} aria-label="Command palette"
      className="set-card fixed inset-x-0 top-[12dvh] bottom-auto mx-auto my-0 w-[calc(100%-2rem)] max-w-lg p-0 text-set-text shadow-pop backdrop:bg-black/60"
      onCancel={close}
      onClick={event => { if (event.target === event.currentTarget) close(); }}>
      <WorkspaceSearch spaceId={spaceId} commands={commands} onDismiss={close} />
      <div className="flex gap-4 border-t border-set-border px-4 py-2.5 text-xs text-set-dim">
        <span>↑↓ Navigate</span><span>↵ Open</span><span className="ml-auto">Ctrl / ⌘ K</span>
      </div>
    </dialog>
  );
}
