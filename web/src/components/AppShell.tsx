import { BookMarked, Layers, Plug, Inbox, ArrowLeft } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Outlet, useNavigate, useParams, Link, useLocation } from 'react-router-dom';
import {
  FilePlus, CalendarDays, Network, Database, BookOpen, Boxes, Route, Settings, Plus,
  LogOut, ChevronRight, ChevronDown, MoreHorizontal, Import,
  Code2, SquareTerminal, LibraryBig, Database as DatabaseIcon, Menu, X, ListTodo, Activity as ActivityIcon,
  PanelLeftOpen, PanelLeftClose, ChevronsUpDown, FileText, LayoutDashboard, Telescope,
  Mic, MessageCircle, Zap, Compass,
} from 'lucide-react';
import { useApp, type PageMeta } from '../stores/app';
import { useNewPage } from '../lib/useNewPage';
import PageActionsSheet, { type PageAccess } from './PageActionsSheet';
import PageTrash from './PageTrash';
import { api, ApiError } from '../lib/api';
import { watchFolders } from '../lib/memoryFolder';
import { canAddWorkspace } from '../lib/cloudPlans';
import { isRunNotebook, uuid } from '../lib/utils';
import { useApiResource } from '../lib/useApiResource';
import type { DatabaseList, NotebookList, SubjectList } from '../lib/notebookCatalog';
import { Toasts } from './Toast';
import { haptic } from '../lib/haptic';
import { syncThemeFromAccount } from '../lib/theme';
import { ConfirmHost } from './Confirm';
import { SetCopilotProvider, useSetScreenContext } from '../lib/copilot';
import SetMark, { SetWordmark } from './SetMark';
import { useControlHints } from './useControlHints';
import { drawerWidth as DRAWER_W, drawerPosition, rememberWorkspace, workspaceSection, workspaceTitle } from '../lib/workspaceNavigation';
import SurfaceSwitch, { SidebarSlot } from './SurfaceSwitch';
import { rememberVisit, startSurface, surfaceFor } from '../lib/surfaces';
import './workspaceShell.css';
import WelcomeModal from './onboarding/WelcomeModal';
import { openGuide } from './onboarding/QuickGuide';
import { stopTour } from '../lib/tour';
import { BotDialog } from './BotCustomizer';
import GuideFab from './GuideFab';
import { ApprovalProvider } from './copilot/ApprovalWatcher';
import CopilotDock from './copilot/CopilotDock';
import { openSetCopilot } from '../lib/copilotLauncher';
import { installViewport } from '../lib/viewport';
import AIConnectionButton from './copilot/AIConnectionButton';
import Notifications from './Notifications';
import { requestedAssignment } from '../lib/procedureSchedule';
import GuideSteps from './onboarding/GuideSteps';
import CommandPalette from './CommandPalette';
import WorkspaceSearch from './WorkspaceSearch';
import RecorderModal from './Recorder';

function NavList({ title, defaultOpen, children }: { title: string; defaultOpen?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(!!defaultOpen);
  return (
    <div>
      <button
        aria-expanded={open} className="set-nav-section"
        onClick={() => setOpen((o) => !o)}
      >
        {open ? <ChevronDown size={11} /> : <ChevronRight size={11} />} {title}
      </button>
      {open && <div className="space-y-0.5">{children}</div>}
    </div>
  );
}

interface NavItem {
  icon: React.ReactNode;
  label: string;
  to: string;
  surface: string | null;
  exact?: boolean;
}

/** One collapsible group of nav links. Extracted as a component so group count
 *  can vary between renders (Simple vs Studio shell) without breaking hooks. */
function NavGroup({ label, items, surfaces, railMode, onNavigate }: { label: string | null; items: NavItem[]; surfaces: Record<string, boolean>; railMode: boolean; onNavigate: () => void }) {
  const location = useLocation();
  const storageKey = label ? `set_navgroup_${label}` : null;
  const [expanded, setExpanded] = useState(() => (storageKey ? localStorage.getItem(storageKey) !== '0' : true));
  const toggleGroup = () => {
    setExpanded((o) => {
      if (storageKey) localStorage.setItem(storageKey, o ? '0' : '1');
      return !o;
    });
  };
  const visible = items.filter((item) => !item.surface || surfaces[item.surface]);
  if (!visible.length) return null;
  return (
    <div>
      {label && !railMode && (
        <button
          aria-expanded={expanded} className="set-nav-section"
          onClick={toggleGroup}
        >
          {expanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />} {label}
        </button>
      )}
      {(expanded || railMode || !label) && visible.map((item) => {
        const active = item.exact
          ? location.pathname === item.to
          : item.to.endsWith('?tab=mcp') ? location.pathname === item.to.split('?')[0] && new URLSearchParams(location.search).get('tab') === 'mcp'
          : item.to.includes('?') ? location.pathname + location.search === item.to
          : workspaceSection(location.pathname.replace(/^\/app\/space\/[^/]+\/?/, '')) === item.to.split('/').at(-1);
        return (
          <Link
            key={item.label}
            to={item.to}
            onClick={onNavigate}
            className="set-nav-link"
            data-tour={item.exact ? 'home' : item.to.endsWith('/settings?tab=mcp') ? 'connections' : item.to.split('/').at(-1)}
            aria-current={active ? 'page' : undefined}
            data-hint={railMode ? item.label : undefined} data-hint-side="right"
          >
            {item.icon}
            <span className={railMode ? 'sr-only' : 'truncate'}>{item.label}</span>
          </Link>
        );
      })}
    </div>
  );
}

function PageTree({ access, closeNav }: { access: PageAccess; closeNav: () => void }) {
  const { spaceId: routeSpaceId, pageId } = useParams();
  const pages = useApp((s) => s.pages);
  const currentSpaceId = useApp((s) => s.currentSpaceId);
  const spaceId = routeSpaceId ?? currentSpaceId ?? '';
  const [actionId, setActionId] = useState('');
  const selected = actionId && pages.find(page => page.id === actionId);
  const hasActions = access.pages || access.trash || access.share;
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const { roots, children } = useMemo(() => {
    const ids = new Set(pages.map(p => p.id));
    const children = new Map<string, PageMeta[]>();
    const roots: PageMeta[] = [];
    for (const page of pages) {
      if (!page.parent_id || !ids.has(page.parent_id)) { roots.push(page); continue; }
      const siblings = children.get(page.parent_id) ?? [];
      siblings.push(page);
      children.set(page.parent_id, siblings);
    }
    return { roots, children };
  }, [pages]);

  const renderNode = (p: PageMeta, depth: number) => {
    const kids = children.get(p.id) ?? [];
    const folded = collapsed[p.id];
    const active = p.id === pageId;
    const title = p.title || 'Untitled';
    return <li key={p.id}>
      <div className={'group flex min-h-9 items-center rounded-md text-sm ' + (active ? 'bg-set-accent/15 text-set-accent' : 'hover:bg-set-panel2')}
        style={{ paddingLeft: Math.min(depth, 4) * 12 }}>
        {kids.length ? <button type="button" className="grid size-7 shrink-0 place-items-center text-set-dim max-md:size-10"
          aria-expanded={!folded} aria-label={(folded ? 'Expand ' : 'Collapse ') + title}
          onClick={() => setCollapsed(current => ({ ...current, [p.id]: !folded }))}>
          {folded ? <ChevronRight size={14} aria-hidden/> : <ChevronDown size={14} aria-hidden/>}
        </button> : <span className="w-7 shrink-0 text-center text-set-dim max-md:w-10" aria-hidden>·</span>}
        <Link to={'/app/space/' + spaceId + '/page/' + p.id} onClick={closeNav} aria-current={active ? 'page' : undefined} title={title}
          className={'flex min-h-8 min-w-0 flex-1 items-center gap-1.5 max-md:min-h-11 ' + (p.is_daily ? 'text-set-warn' : '')}>
          {p.icon && <span aria-hidden>{p.icon}</span>}<span className="line-clamp-2 py-1 leading-snug [overflow-wrap:anywhere]">{title}</span>
        </Link>
        {hasActions && <button type="button" className="grid size-8 shrink-0 place-items-center rounded-md text-set-dim hover:text-set-text max-md:size-11 [@media(hover:hover)]:opacity-0 group-hover:!opacity-100 group-focus-within:!opacity-100"
          aria-label={'Actions for ' + title} aria-haspopup="dialog"
          onClick={e => { e.currentTarget.focus({ preventScroll: true }); setActionId(p.id); }}>
          <MoreHorizontal size={16} aria-hidden/>
        </button>}
      </div>
      {!folded && !!kids.length && <ul>{kids.map(k => renderNode(k, depth + 1))}</ul>}
    </li>;
  };

  return <>
    <ul aria-label="Page tree">{roots.map(r => renderNode(r, 0))}</ul>
    {hasActions && selected && <PageActionsSheet page={selected} spaceId={spaceId} access={access}
      onDone={() => setActionId('')} onChild={() => {
        setCollapsed(current => ({ ...current, [selected.id]: false }));
        closeNav();
      }}/>}
  </>;
}

function PageListStatus({ spaceId }: { spaceId: string }) {
  const error = useApp(s => s.pageListError);
  const [checking, setChecking] = useState(false);
  const running = useRef(false);
  const retry = useCallback(async () => {
    const app = useApp.getState();
    if (!app.pageListError || app.currentSpaceId !== spaceId || running.current) return;
    running.current = true;
    setChecking(true);
    try { await app.refreshPages(spaceId); }
    finally { running.current = false; setChecking(false); }
  }, [spaceId]);
  useEffect(() => {
    if (error !== 'network') return;
    const reconnect = () => { if (!document.hidden && navigator.onLine) void retry(); };
    const timer = window.setTimeout(reconnect, 3500);
    window.addEventListener('online', reconnect);
    document.addEventListener('visibilitychange', reconnect);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('online', reconnect);
      document.removeEventListener('visibilitychange', reconnect);
    };
  }, [error, retry]);
  if (!error) return null;
  return <div role="status" className="flex shrink-0 items-center justify-between gap-3 border-b border-set-border bg-set-panel px-4 text-sm">
    <span>{error === 'access' ? 'Check your access to these pages.' : 'Couldn’t refresh the page list.'}</span>
    <button type="button" className="min-h-11 shrink-0 font-medium text-set-accent hover:underline"
      onClick={retry} disabled={checking}>{checking ? 'Refreshing…' : 'Retry'}</button>
  </div>;
}

export default function AppShell() {
  return (
    <SetCopilotProvider>
      <AppShellInner />
    </SetCopilotProvider>
  );
}

export function AppShellInner() {
  useEffect(installViewport, []);
  useSetScreenContext();
  const { spaceId } = useParams();
  const location = useLocation();
  // individual selectors: the shell must not re-render on every store tick
  // (presence pings, page reloads) — only on what it actually shows
  const spaces = useApp((s) => s.spaces);
  const currentSpaceId = useApp((s) => s.currentSpaceId);
  const setCurrentSpace = useApp((s) => s.setCurrentSpace);
  const user = useApp((s) => s.user);
  useEffect(() => user?.id ? watchFolders(user.id) : undefined, [user?.id]);
  const presence = useApp((s) => s.presence);
  // Presence tracks tabs. The sidebar lists people, including teammates with the same name.
  const online = [...new Map(presence.filter(p => p.userId !== user?.id).map(p => [p.userId, p.name])).values()];
  const logout = useApp((s) => s.logout);
  const { creating, newPage } = useNewPage(currentSpaceId);
  const surfaces = useApp((s) => s.surfaces);
  const loadSurfaces = useApp((s) => s.loadSurfaces);
  const pages = useApp((s) => s.pages);
  const shellMode = useApp((s) => s.shellMode);
  const setShellMode = useApp((s) => s.setShellMode);
  const navigate = useNavigate();
  const fileRef = useRef<HTMLInputElement>(null);
  // A route change can precede the store switch. Hide the old titles during
  // that render and ignore any late responses from the previous workspace.
  const metaRoot = spaceId && spaceId === currentSpaceId ? '/spaces/' + spaceId : null;
  const databases = useApiResource<DatabaseList>(metaRoot && metaRoot + '/databases');
  const notebooks = useApiResource<NotebookList>(metaRoot && metaRoot + '/notebooks');
  const topics = useApiResource<SubjectList>(metaRoot && metaRoot + '/subjects');
  const dbs = databases.data?.databases ?? [];
  const subjects = topics.data?.subjects ?? [];
  const nbs = useMemo(() => (notebooks.data?.notebooks ?? []).filter(n => !isRunNotebook(n)), [notebooks.data]);
  const [recordOpen, setRecordOpen] = useState(false);
  useEffect(() => {
    void syncThemeFromAccount(); // the account's theme wins over this device's
  }, []);
  const [touring, setTouring] = useState(false);
  const [drawerOpen, setMobileNav] = useState(false);
  const mobileNav = touring || drawerOpen;
  const openNav = useRef<HTMLButtonElement>(null);
  const closeNav = useRef<HTMLButtonElement>(null);
  const { events, hint } = useControlHints();
  const [collapsed, setRailMode] = useState(false);
  const railMode = !touring && collapsed;
  const [pagesOpen, setPagesOpen] = useState(true);
  const [newSpaceOpen, setNewSpaceOpen] = useState(false);
  const newSpaceDialog = useRef<HTMLDialogElement>(null);
  const createAttempt = useRef<{ key: string; id: string }>();
  useEffect(() => {
    if (newSpaceOpen) newSpaceDialog.current?.showModal();
  }, [newSpaceOpen]);
  const [newSpaceName, setNewSpaceName] = useState('');
  const [creatingSpace, setCreatingSpace] = useState(false);
  const [createError, setCreateError] = useState('');
  const guide = useApp(s => s.guideOpenFor);
  const [botOpen, setBotOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [captureOpen, setCaptureOpen] = useState(false);
  const onboarding = user?.onboarding;
  const searchSpaceId = spaceId ?? currentSpaceId;
  const currentSpace = spaces.find(s => s.id === searchSpaceId);
  const role = currentSpace?.role;
  const sponsor = currentSpace?.cloud?.plan === 'enterprise' && role === 'owner' ? currentSpace : null;
  const canEdit = searchSpaceId === currentSpaceId && (role === 'editor' || role === 'owner');
  const canWritePages = canEdit || (searchSpaceId === currentSpaceId && !!currentSpace?.permissions?.includes('pages'));
  const canTrash = canEdit || (searchSpaceId === currentSpaceId && !!currentSpace?.permissions?.includes('trash'));
  const simple = shellMode === 'simple';
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const subPath = location.pathname.replace(/^\/app\/space\/[^/]+\/?/, '');
  const surface = surfaceFor(subPath);
  const notes = surface === 'notes';
  const focused = surface !== 'set';
  const assignment = subPath === 'tasks' && surfaces.paths && !!requestedAssignment(location.search);
  const privateView = notes || subPath === 'memory' || assignment;
  const switcher = user && currentSpace && <SurfaceSwitch user={user.id} space={currentSpace.id} current={surface}
    canvas={surfaces.canvas} manage={role === 'owner' || !!currentSpace.permissions?.includes('surfaces')}
    close={() => setMobileNav(false)} />;
  const mobileSwitcher = <div className="set-mobile-surfaces" aria-hidden={mobileNav||undefined}>{switcher}</div>;
  useEffect(() => {
    if (spaceId && user && spaceId === currentSpaceId)
      rememberVisit(user.id, spaceId, subPath, location.search + location.hash);
    setMobileNav(false);
  }, [user?.id, spaceId, currentSpaceId, subPath, location.search, location.hash]);

  // "?" anywhere (outside a text field) opens the keyboard cheat sheet;
  // Ctrl/Cmd+Shift+N opens quick capture from anywhere in the app
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (canEdit && (e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        if (notes) window.dispatchEvent(new Event('set:new-note'));
        else if (surface === 'work') window.dispatchEvent(new Event('set:new-issue'));
        else setCaptureOpen((o) => !o);
        return;
      }
      if (e.key !== '?' || e.metaKey || e.ctrlKey || e.altKey) return;
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      e.preventDefault();
      setHelpOpen((o) => !o);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [canEdit, notes, surface]);

  useEffect(() => {
    if (spaceId && spaceId !== currentSpaceId) setCurrentSpace(spaceId);
    if (spaceId) loadSurfaces(spaceId);
  }, [spaceId, currentSpaceId, setCurrentSpace, loadSurfaces]);

  // /app  /app/space/:id so route params are always defined
  useEffect(() => {
    if (location.pathname === '/app' && currentSpaceId) {
      navigate(`/app/space/${currentSpaceId}` + (user ? startSurface(user.id, currentSpaceId) : ''), { replace: true });
    }
  }, [location.pathname, currentSpaceId, user?.id, navigate]);

  // Also refresh after changes made by Copilot or an MCP client.
  const loadMeta = useCallback(() => {
    databases.reload();
    notebooks.reload();
    topics.reload();
  }, [databases.reload, notebooks.reload, topics.reload]);
  useEffect(() => {
    window.addEventListener('set:space-meta-changed', loadMeta);
    return () => window.removeEventListener('set:space-meta-changed', loadMeta);
  }, [loadMeta]);

  // notebook → subject grouping for the sidebar
  const nbsBySubject = useMemo(() => {
    const bySubject = new Map<string, any[]>();
    const unfiled: any[] = [];
    for (const n of nbs) {
      const sid = typeof n.subject_id === 'string' ? n.subject_id : null;
      if (sid && subjects.some((s) => s.id === sid)) {
        if (!bySubject.has(sid)) bySubject.set(sid, []);
        bySubject.get(sid)!.push(n);
      } else unfiled.push(n);
    }
    return { bySubject, unfiled };
  }, [nbs, subjects]);

  // First run or an explicit restart from the dashboard. The tour stays optional.
  useEffect(() => {
    if (user && currentSpaceId && onboarding && !onboarding.welcomed) openGuide();
  }, [user?.id, currentSpaceId, onboarding?.welcomed]);
  useEffect(() => {
    const open = () => setBotOpen(true);
    window.addEventListener('set:customize-bot', open);
    return () => window.removeEventListener('set:customize-bot', open);
  }, []);

  // The tour temporarily reveals the real navigation without changing its preferences.
  useEffect(() => {
    const reveal = (event: Event) => setTouring((event as CustomEvent<boolean>).detail);
    window.addEventListener('set:tour-sidebar', reveal);
    return () => {
      window.removeEventListener('set:tour-sidebar', reveal);
      stopTour();
    };
  }, []);
  useEffect(() => () => stopTour(), [currentSpaceId]);

  const createWorkspace = async () => {
    if (!newSpaceName.trim() || creatingSpace) return;
    setCreatingSpace(true);
    setCreateError('');
    try {
      const name = newSpaceName.trim();
      const key = sponsor?.id + ':' + name;
      if (createAttempt.current?.key !== key) createAttempt.current = { key, id: uuid() };
      const { space } = await api.post('/spaces', { name,
        ...(sponsor && { enterpriseSpaceId: sponsor.id, requestId: createAttempt.current.id }) });
      await useApp.getState().loadSpaces();
      createAttempt.current = undefined;
      setNewSpaceOpen(false);
      setNewSpaceName('');
      navigate(`/app/space/${space.id}`);
    } catch (error) {
      if (sponsor) {
        setCreateError(error instanceof ApiError && error.status < 500 ? error.message
          : 'Couldn’t confirm the workspace. Try again with the same name.');
        return;
      }
      const waiting = spaces.find(s => s.cloud?.canLink || s.cloud?.checkoutPlan);
      setCreateError(currentSpace?.cloud && error instanceof ApiError && error.status === 409
        ? `Open ${waiting ? '“' + waiting.name + '”' : 'your pending workspace'} in the workspace menu and choose a plan first.`
        : 'Couldn’t confirm workspace creation. Refresh your workspace list before trying again.');
    } finally {
      setCreatingSpace(false);
    }
  };

  const importMd = async (files: FileList | null) => {
    if (!files?.length || !currentSpaceId) return;
    await api.upload(`/spaces/${currentSpaceId}/import-md`, Array.from(files));
    void useApp.getState().refreshPages(currentSpaceId);
  };

  const link = (sub: string) => `/app/space/${currentSpaceId}${sub}`;
  const openCopilot = () => { setMobileNav(false); openSetCopilot(); };

  const mainRef = useRef<HTMLElement>(null);
  const contentStart = useRef<HTMLSpanElement>(null);
  const spaceName = spaces.find(s => s.id === currentSpaceId)?.name ?? 'Workspace';
  const headerTitle = (subPath.startsWith('page/') && pages.find(pg => pg.id === subPath.split('/')[1])?.title)
    || workspaceTitle(subPath, location.search);

  useEffect(() => {
    const phone = window.matchMedia('(max-width: 767px)');
    const reset = () => {
      if (phone.matches) setRailMode(false);
      else setMobileNav(false);
    };
    phone.addEventListener('change', reset);
    return () => phone.removeEventListener('change', reset);
  }, []);
  useEffect(() => {
    if (!mobileNav || !isPhone()) return;
    const main = mainRef.current!;
    if (!touring) closeNav.current?.focus({ preventScroll: true });
    main.inert = true;
    return () => {
      main.inert = false;
      if (document.activeElement?.closest('#workspace-sidebar')) {
        openNav.current?.focus({ preventScroll: true });
      }
    };
  }, [mobileNav, touring]);

  /**
   * Edge-swipe drawer, native-style: the drawer follows the finger, and
   * release commits by distance or flick velocity. Vertical scrolls always
   * win — direction is judged by dominance, so a diagonal fling from the
   * left thumb zone scrolls instead of popping the drawer open.
   */

  const drag = useRef<{
    startX: number; startY: number; lastX: number; startT: number;
    candidate: 'opening' | 'closing';
    mode: 'undecided' | 'horizontal' | 'vertical';
  } | null>(null);
  const [dragOffset, setDragOffset] = useState<number | null>(null); // live drawer translateX while dragging

  const isPhone = () => window.matchMedia('(max-width: 767px)').matches;

  const onTouchStart = (e: React.TouchEvent) => {
    if (touring || e.touches.length !== 1 || !isPhone() || (e.target as Element).closest('dialog')) return;
    const t = e.touches[0];
    // drawer open: any touch (drawer body or scrim) can swipe it away;
    // drawer closed: only the left edge zone starts an open drag
    const candidate = mobileNav ? 'closing' : t.clientX < 32 ? 'opening' : null;
    if (!candidate) return;
    drag.current = { startX: t.clientX, startY: t.clientY, lastX: t.clientX, startT: performance.now(), candidate, mode: 'undecided' };
  };

  const onTouchMove = (e: React.TouchEvent) => {
    const d = drag.current;
    if (!d || d.mode === 'vertical') return;
    const t = e.touches[0];
    const dx = t.clientX - d.startX;
    const dy = t.clientY - d.startY;
    if (d.mode === 'undecided') {
      // settle the direction once, with dominance: vertical intent scrolls,
      // horizontal intent drags the drawer — no more mid-scroll hijacks
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      if (Math.abs(dy) > Math.abs(dx) * 1.2) { drag.current = null; return; }
      d.mode = 'horizontal';
    }
    setDragOffset(drawerPosition(d.candidate === 'closing', dx,
      window.matchMedia('(prefers-reduced-motion: reduce)').matches));
  };

  const onTouchEnd = (e: React.TouchEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.mode !== 'horizontal') { setDragOffset(null); return; }
    const t = e.changedTouches[0];
    const dx = t.clientX - d.startX;
    const dt = performance.now() - d.startT;
    const flick = dt < 240 && Math.abs(dx) > 40; // fast, deliberate flick
    if (d.candidate === 'opening') {
      const commit = dragOffset != null && dragOffset > -DRAWER_W * 0.55;
      if (commit || (flick && dx > 0)) { haptic(8); setMobileNav(true); }
      else setMobileNav(false);
    } else {
      const commit = dragOffset != null && dragOffset < -DRAWER_W * 0.45;
      if (commit || (flick && dx < 0)) { haptic(8); setMobileNav(false); }
      else setMobileNav(true);
    }
    setDragOffset(null); // class transition animates the rest of the way
  };

  const drawerOpenPx = dragOffset ?? (mobileNav ? 0 : -DRAWER_W);

  const nbLink = (n: any) => (
    <Link
      key={n.id}
      to={link(`/notebook/${n.id}`)}
      className="flex items-center gap-2 px-2 py-1 rounded-md hover:bg-set-panel2"
      onClick={() => setMobileNav(false)}
    >
      <BookOpen size={13} className="text-set-dim shrink-0" /><span className="truncate">{n.title}</span>
      <span className="ml-auto text-xs text-set-dim">{n.source_count}</span>
    </Link>
  );

  return (
    <ApprovalProvider>
    <div
      className="app-shell flex overflow-hidden"
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      onTouchCancel={() => { drag.current = null; setDragOffset(null); }}
    >
      {!mobileNav && !touring && <button type="button"
        className="set-btn-primary fixed left-3 top-3 z-50 -translate-y-[200%] focus:translate-y-0"
        onClick={() => contentStart.current?.focus()}>Skip to content</button>}
      {/* Sidebar scrim — follows the drag while the drawer tracks the finger */}
      {(mobileNav || dragOffset != null) && (
        <div
          className="fixed inset-0 z-40 bg-black/60 md:hidden"
          style={dragOffset != null ? { opacity: Math.min(1, Math.max(0, (drawerOpenPx + DRAWER_W) / DRAWER_W)), transition: 'none' } : undefined}
          onClick={() => setMobileNav(false)}
        />
      )}
      <aside
        id="workspace-sidebar" data-tour-sidebar data-touring={touring} data-rail={railMode} data-shown={mobileNav || dragOffset !== null}
        {...events}
        onKeyDown={e => {
          events.onKeyDown?.(e);
          if (mobileNav && e.key === 'Escape' && !e.defaultPrevented && !e.nativeEvent.isComposing) {
            e.preventDefault();
            setMobileNav(false);
          }
        }}
        className="set-sidebar shrink-0 bg-set-panel border-r border-set-border flex flex-col max-md:fixed max-md:inset-y-0 max-md:left-0 max-md:z-50 max-md:pt-[env(safe-area-inset-top)] max-md:pb-[env(safe-area-inset-bottom)]"
        style={dragOffset != null ? { transform: `translateX(${drawerOpenPx}px)`, transition: 'none' } : undefined}
      >
        {hint}
        <div className="set-sidebar-head">
          <div className="flex min-h-11 items-center justify-between gap-2">
            {!railMode && <Link to={link('')} onClick={() => setMobileNav(false)}
              aria-label="SET home" className="inline-flex min-h-11 items-center gap-2">
              <SetMark size={26} />
              <SetWordmark />
            </Link>}
            <button type="button" aria-label={railMode ? 'Expand' : 'Collapse'} aria-expanded={!railMode}
              data-hint={railMode ? 'Expand navigation' : 'Collapse navigation'}
              data-hint-side={railMode ? 'right' : undefined}
              className="set-btn-ghost hidden size-9 place-items-center p-0 md:grid"
              onClick={() => setRailMode(!railMode)}>
              {railMode ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
            </button>
            <button type="button" ref={closeNav} className="set-btn-ghost grid size-11 place-items-center md:hidden"
              onClick={() => setMobileNav(false)} aria-label="Close navigation"><X size={19} /></button>
          </div>
          {!railMode && <>
            <div className="mt-2 flex items-center gap-1.5" data-tour="space-switcher">
              <div className="relative min-w-0 flex-1">
                <select aria-label="Current workspace" className="set-input h-10 appearance-none truncate pr-8 font-semibold max-md:h-11"
                  value={currentSpaceId ?? ''}
                  onChange={e => {
                    if (user) rememberWorkspace(user.id, e.target.value);
                    navigate('/app/space/' + e.target.value);
                    setMobileNav(false);
                  }}>
                  {spaces.map(s => <option key={s.id} value={s.id}>{s.icon} {s.name}</option>)}
                </select>
                <ChevronsUpDown size={15} aria-hidden className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-set-dim" />
              </div>
              {(!user?.companyAddress || sponsor) && <button type="button" className="set-btn-ghost grid size-9 shrink-0 place-items-center p-0 max-md:size-11"
                aria-label="Create a new workspace" data-hint=""
                onClick={() => { setMobileNav(false); setNewSpaceName(''); setCreateError(''); setNewSpaceOpen(true); }}>
                <Plus size={17} />
              </button>}
            </div>
          </>}
          {switcher}
          {!railMode && !focused && <>
            <div role="group" aria-label="Interface mode" className="set-modes" data-tour="mode" data-mode={shellMode}>
              {(['simple', 'studio'] as const).map(mode => (
                <button type="button" key={mode} aria-pressed={shellMode === mode} onClick={() => setShellMode(mode)}
                  data-hint={mode === 'simple' ? 'Show everyday tools' : 'Show all workspace tools'}>
                  {mode === 'simple' ? 'Simple' : 'Studio'}
                </button>
              ))}
            </div>
            {online.length > 0 && <p className="mt-2 flex items-center gap-2 text-xs text-set-dim">
              <span className="size-2 shrink-0 rounded-full bg-set-ok" />
              <span className="truncate" title={online.join(', ')}>{online.length > 2 ? online.length + ' teammates' : online.join(', ')} online</span>
            </p>}
          </>}
        </div>
        <div className="set-sidebar-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {focused ? <div ref={setSlot} hidden={railMode} onClick={event => {
            if ((event.target as HTMLElement).closest('a,button')) setMobileNav(false);
          }} /> : <>
          {!railMode && searchSpaceId && (
            <WorkspaceSearch key={searchSpaceId} spaceId={searchSpaceId} onDismiss={() => setMobileNav(false)} />
          )}

          <nav className="space-y-0.5 text-sm" data-tour="nav" aria-label="Workspace sections">
            {[
              { label: null, items: simple ? [
                { icon: <LayoutDashboard size={17} />, label: 'Home', to: link(''), surface: null, exact: true },
                { icon: <Inbox size={17} />, label: 'Inbox', to: link('/inbox'), surface: null },
                { icon: <FileText size={17} />, label: 'Pages', to: link('/pages'), surface: null },
                { icon: <BookMarked size={17} />, label: 'Memory', to: link('/memory'), surface: null },
                { icon: <Plug size={17} />, label: 'Connections', to: link('/settings?tab=mcp'), surface: null },
                { icon: <ListTodo size={17} />, label: 'My Tasks', to: link('/tasks'), surface: null },
                { icon: <Route size={17} />, label: 'Learning Paths', to: link('/paths'), surface: 'paths' },
                { icon: <BookOpen size={17} />, label: 'Notebooks', to: link('/notebooks'), surface: null },
                { icon: <Layers size={17} />, label: 'H5P Studio', to: link('/h5p'), surface: null },
              ] : [
                { icon: <LayoutDashboard size={17} />, label: 'Home', to: link(''), surface: null, exact: true },
                { icon: <Inbox size={17} />, label: 'Inbox', to: link('/inbox'), surface: null },
                { icon: <FileText size={17} />, label: 'Pages', to: link('/pages'), surface: null },
                { icon: <ActivityIcon size={17} />, label: 'Activity', to: link('/activity'), surface: null },
                { icon: <BookMarked size={17} />, label: 'Memory', to: link('/memory'), surface: null },
                { icon: <Plug size={17} />, label: 'Connections', to: link('/settings?tab=mcp'), surface: null },
                { icon: <BookOpen size={17} />, label: 'Notebooks', to: link('/notebooks'), surface: null },
                { icon: <Layers size={17} />, label: 'H5P Studio', to: link('/h5p'), surface: null },
                ...(!currentSpace?.cloud ? [{ icon: <Telescope size={17} />, label: 'Deep Research', to: link('/research'), surface: null }] : []),
              ]},
              ...(!simple ? [
                { label: 'Knowledge', items: [
                  { icon: <Network size={17} />, label: 'Graph', to: link('/graph'), surface: null },
                  { icon: <Database size={17} />, label: 'Databases', to: link('/databases'), surface: null },
                  { icon: <ListTodo size={17} />, label: 'My Tasks', to: link('/tasks'), surface: null },
                ]},
                { label: 'Surfaces', items: [
                  { icon: <Code2 size={17} />, label: 'Coding', to: link('/coding'), surface: 'coding' },
                  { icon: <SquareTerminal size={17} />, label: 'Terminal', to: link('/terminal'), surface: 'terminal' },
                  { icon: <Route size={17} />, label: 'Learning Paths', to: link('/paths'), surface: 'paths' },
                  { icon: <Boxes size={17} />, label: '3D & CAD', to: link('/models'), surface: 'threeD' },
                  { icon: <LibraryBig size={17} />, label: 'Library', to: link('/library'), surface: 'library' },
                ]},
              ] : []),
            ].map((group: any) => (
              <NavGroup
                key={group.label ?? 'main'}
                label={group.label}
                items={group.items}
                surfaces={surfaces}
                railMode={railMode}
                onNavigate={() => setMobileNav(false)}
              />
            ))}
          </nav>

          {canWritePages && <div className="set-quick-actions">
            <button className="set-btn" title="New page" aria-label="New page" data-tour="new-page"
              disabled={creating} aria-busy={creating}
              onClick={async () => { if (await newPage()) setMobileNav(false); }}>
              <FilePlus size={15} /> {!railMode && 'Page'}
            </button>
            {canEdit && <><button className="set-btn" title="Today's daily note" aria-label="Today's daily note"
              onClick={async () => {
                const { page } = await api.post(`/spaces/${currentSpaceId}/daily`);
                void useApp.getState().refreshPages(currentSpaceId!);
                setMobileNav(false);
                navigate(`/app/space/${currentSpaceId}/page/${page.id}`);
              }}>
              <CalendarDays size={15} /> {!railMode && 'Today'}
            </button>
            <button className="set-btn" aria-label="Record or import a voice memo" title="Record or import a voice memo"
              onClick={() => { setMobileNav(false); setRecordOpen(true); }}>
              <Mic size={15} /> {!railMode && 'Record'}
            </button></>}
          </div>}
          {simple && !privateView && (
            <button className="set-nav-link w-full" aria-label="Ask SET" data-hint={railMode ? '' : undefined}
              data-hint-side="right" onClick={openCopilot}>
              <MessageCircle size={17} /> {!railMode && 'Ask SET'}
            </button>
          )}
          {/* database + notebook lists fold under compact headers (collapsed by default) */}
          {/* databases stay a studio-mode concept */}
          {!railMode && !simple && dbs.length > 0 && (
            <NavList title="Databases" defaultOpen={false}>
              {dbs.map((d) => (
                <Link key={d.id} to={link(`/db/${d.id}`)} className="flex items-center gap-2 px-2 py-1 rounded-md hover:bg-set-panel2">
                  <DatabaseIcon size={13} className="text-set-dim shrink-0" /> <span className="truncate">{d.name}</span>
                  <span className="ml-auto text-xs text-set-dim">{d.row_count}</span>
                </Link>
              ))}
            </NavList>
          )}
          {!railMode && (nbs.length > 0 || subjects.length > 0) && (
            <NavList title="Notebooks" defaultOpen={simple}>
              {subjects.map((s) => (
                <div key={s.id}>
                  <div className="flex items-center gap-1.5 px-2 pt-1.5 pb-0.5 text-[11px] font-medium text-set-dim">
                    <span className="w-2 h-2 rounded-full shrink-0" style={{ background: s.color }} />
                    <span className="truncate">{s.title}</span>
                  </div>
                  {(nbsBySubject.bySubject.get(s.id) ?? []).map(nbLink)}
                </div>
              ))}
              {subjects.length > 0 && nbsBySubject.unfiled.length > 0 && (
                <div className="px-2 pt-2 pb-0.5 text-[11px] set-mono text-set-dim/60">unfiled</div>
              )}
              {nbsBySubject.unfiled.map(nbLink)}
            </NavList>
          )}

          {/* the pages tree is a studio-mode power tool; simple mode goes through Subjects */}
          {!railMode && !simple && (
            <button
              aria-expanded={pagesOpen} className="set-nav-section"
              onClick={() => setPagesOpen((o) => !o)}
            >
              {pagesOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />} Pages ({pages.length})
            </button>
          )}

          {pagesOpen && !railMode && !simple && (
            <PageTree key={currentSpaceId} closeNav={() => setMobileNav(false)}
              access={{ pages: canWritePages, trash: canTrash,
                share: canEdit || (searchSpaceId === currentSpaceId && !!currentSpace?.permissions?.includes('share')) }}/>
          )}

          {!simple && (
            <div className={`flex items-center pt-2 text-xs text-set-dim ${railMode ? 'flex-col' : 'gap-1'}`}>
              {(canEdit || currentSpace?.permissions?.includes('imports')) && <>
                <button aria-label="Import .md" data-hint={railMode ? '' : undefined} data-hint-side="right" className="set-btn-ghost flex items-center gap-1" onClick={() => fileRef.current?.click()}>
                  <Import size={13} /> {!railMode && 'Import .md'}
                </button>
                <input ref={fileRef} type="file" accept=".md,.markdown" multiple hidden onChange={(e) => importMd(e.target.files)} />
              </>}
              {currentSpaceId && <PageTrash key={currentSpaceId} spaceId={currentSpaceId} canRestore={canTrash} rail={railMode}/>}
            </div>
          )}
          </>}
        </div>

        <div className={railMode ? 'px-2 pb-2' : 'px-3 pb-2'} data-tour="guide">
          {user?.enterpriseOperator && <Link to="/enterprise" className="set-nav-link w-full text-set-dim"
            aria-label="Enterprise accounts" data-hint={railMode ? 'Enterprise accounts' : undefined}>
            <Layers size={17} /> {!railMode && 'Enterprise accounts'}
          </Link>}
          <button type="button" className="set-nav-link w-full text-set-dim" aria-label="Quick guide" aria-haspopup="dialog"
            data-hint={railMode ? 'Quick guide' : undefined} data-hint-side="right"
            onClick={() => { setMobileNav(false); openGuide(); }}>
            <Compass size={17} /> {!railMode && 'Quick guide'}
          </button>
        </div>
        <div className="set-account border-t border-set-border">
          {!railMode && <>
            <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-set-panel2 text-sm font-semibold">
              {user?.name?.charAt(0).toUpperCase()}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{user?.name}</p>
              <p className="truncate text-xs capitalize text-set-dim">{currentSpace?.roleNames?.[0]?.name || role}</p>
            </div>
          </>}
          <button className="set-btn-ghost" title="Settings" aria-label="Settings"
            onClick={() => { navigate(link('/settings')); setMobileNav(false); }}>
            <Settings size={17} />
          </button>
          <button className="set-btn-ghost" title="Sign out" aria-label="Sign out" onClick={logout}><LogOut size={16} /></button>
        </div>
      </aside>

      {/* Main */}
      <main ref={mainRef} className="flex-1 overflow-hidden flex flex-col min-w-0 min-h-0">
        <header className="set-workspace-header relative z-20 flex h-14 shrink-0 items-center gap-2 border-b border-set-border bg-set-bg px-2 md:gap-3 md:px-6">
          <button type="button" ref={openNav} aria-expanded={mobileNav} aria-controls="workspace-sidebar"
            className="set-btn-ghost grid size-11 shrink-0 place-items-center p-0 md:hidden"
            onClick={() => setMobileNav(true)} aria-label="Open navigation"><Menu size={19} /></button>
          <div className="flex min-w-0 flex-1 items-center gap-2 text-sm">
            <Link className="hidden max-w-[40%] truncate text-set-dim hover:text-set-text md:block" to={link('')}>
              {spaceName}
            </Link>
            <ChevronRight className="hidden shrink-0 text-set-dim md:block" size={14} aria-hidden />
            {assignment ? <Link to={link('/tasks')} aria-label="Back to My Tasks"
              className="inline-flex min-h-11 min-w-0 items-center gap-1.5 font-medium hover:underline">
              <ArrowLeft size={16} className="shrink-0" aria-hidden/><span className="truncate">My Tasks</span>
            </Link> : subPath==='memory'?<><span className="hidden md:inline truncate font-medium">{headerTitle}</span>
              <span className="md:hidden truncate font-medium">{spaceName}</span></>:<span className="truncate font-medium">{headerTitle}</span>}
          </div>
          {!privateView && <button type="button" className="set-btn-ghost grid size-11 shrink-0 place-items-center p-0 md:hidden"
            aria-label="Open Copilot" onClick={openCopilot}><MessageCircle size={19} /></button>}
          {!notes && searchSpaceId && <CommandPalette key={searchSpaceId} spaceId={searchSpaceId} />}
          <div className="set-workspace-tools flex items-center gap-0.5 md:gap-1">{!privateView && <AIConnectionButton />}<Notifications /></div>
        </header>
        {!focused && !assignment && currentSpaceId && <PageListStatus key={currentSpaceId} spaceId={currentSpaceId}/>}
        {!focused && !assignment && user && currentSpace && currentSpace.id === currentSpaceId && <GuideSteps
          key={user.id + currentSpace.id} space={currentSpace} userId={user.id}/>}
        {/* A focusable wrapper takes focus from popover buttons on pointer down in WebKit. */}
        <span ref={contentStart} tabIndex={-1} className="sr-only peer">Workspace content</span>
        <div data-scroll-root className="flex-1 min-h-0 overflow-y-auto peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-set-accent peer-focus-visible:-outline-offset-2">
          <SidebarSlot.Provider value={slot}>
          <Outlet context={{ notebooks: nbs, allNotebooks: notebooks, topics, databases,
            databaseCount: databases.data?.databases?.length, refresh: loadMeta }} />
          </SidebarSlot.Provider>
        </div>

        {/* Phones use a single navigation row and open Copilot from the header. */}
        {assignment ? null : privateView ? mobileSwitcher : <CopilotDock>
        {focused ? mobileSwitcher : <nav className="set-copilot-taskbar" aria-label="Workspace navigation">
          {([
            { icon: <LayoutDashboard size={19} />, label: 'Home', to: link(''), active: subPath === '' },
            ...(simple ? [
              { icon: <BookOpen size={19} />, label: 'Notebooks', to: link('/notebooks'), active: subPath.startsWith('notebook') },
              { icon: <ListTodo size={19} />, label: 'Tasks', to: link('/tasks'), active: workspaceSection(subPath) === 'tasks' },
            ] : [
              { icon: <FileText size={19} />, label: 'Pages', to: link('/pages'), active: subPath.startsWith('pages') || subPath.startsWith('page/') },
              ...(canEdit ? [{ icon: <Plus size={19} />, label: 'Create', to: link('/pages'), active: false }]
                : [{ icon: <ListTodo size={19} />, label: 'Tasks', to: link('/tasks'), active: workspaceSection(subPath) === 'tasks' }]),
              { icon: <ActivityIcon size={19} />, label: 'Activity', to: link('/activity'), active: subPath === 'activity' },
              { icon: <Plug size={19} />, label: 'Connect', to: link('/settings?tab=mcp'), active: subPath === 'settings' },
            ]),
          ] as const).map((t) => t.label === 'Create' ? (
            <button key="capture" type="button" onClick={() => { haptic(8); setCaptureOpen(true); }}
              className="flex flex-1 flex-col items-center justify-center gap-1 text-[11px] font-medium text-set-accent">
              {t.icon}{t.label}
            </button>
          ) : (
            <Link
              key={t.label}
              to={t.to}
              aria-current={t.active ? 'page' : undefined}
              onClick={() => haptic(8)}
              className={`flex-1 flex flex-col items-center gap-0.5 py-1.5 text-[10px] active:scale-95 transition-transform ${
                t.active ? 'text-set-accent' : 'text-set-dim'
              }`}
            >
              {t.icon}
              {t.label}
            </Link>
          ))}
        </nav>}
        </CopilotDock>}
      </main>

      {/* Non-blocking feedback (errors, confirmations) */}
      <Toasts />
      <ConfirmHost />

      {/* Quick capture (Ctrl/Cmd+Shift+N) — dump a thought into the Inbox page */}
      {canEdit && captureOpen && <QuickCapture onClose={() => setCaptureOpen(false)} spaceId={searchSpaceId} />}

      {/* Keyboard cheat sheet (press ?) */}
      {helpOpen && (
        <div className="fixed inset-0 z-[90] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setHelpOpen(false)}>
          <div className="set-card bg-set-panel w-full max-w-sm p-6" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-bold text-white mb-3">Keyboard</h3>
            <div className="space-y-2 text-sm">
              {([
                ['Ctrl / ⌘ K', 'Command palette — jump to any page, notebook or action'],
                ['Ctrl / ⌘ J', 'Jump to the page’s checkpoints'],
                ['?', 'This cheat sheet'],
                ['Esc', 'Close dialogs and overlays'],
                ...(canEdit ? [
                  ['Ctrl / ⌘ ⇧ N', 'Quick capture — save a thought to the Inbox page'],
                  ['Ctrl / ⌘ ⇧ F', 'Focus mode in the editor — dim everything but the current block'],
                  ['Ctrl / ⌘ B', 'Start a WandGx build on the open page'],
                  ['Ctrl / ⌘ ⏎', 'Submit a comment'],
                  ['[[', 'Link a page inside the editor'],
                  ['/', 'Open the editor block menu'],
                ] : []),
              ] as const).map(([keys, what]) => (
                <div key={keys} className="flex items-baseline gap-3">
                  <kbd className="set-mono text-xs bg-set-panel2 border border-set-border rounded px-1.5 py-0.5 whitespace-nowrap">{keys}</kbd>
                  <span className="text-set-dim">{what}</span>
                </div>
              ))}
            </div>
            {canEdit && <p className="text-xs text-set-dim mt-4">Pages autosave as you type — no save shortcut needed.</p>}
          </div>
        </div>
      )}

      {/* On-screen guide agent */}
      {!privateView && <GuideFab editingBot={botOpen} />}

      {/* New workspace modal */}
      {newSpaceOpen && (
        <dialog ref={newSpaceDialog} aria-labelledby="new-workspace-title" onKeyDown={event => event.stopPropagation()}
          onCancel={event => { event.preventDefault(); if (!creatingSpace) setNewSpaceOpen(false); }}
          onClick={event => { if (event.target === event.currentTarget && !creatingSpace) setNewSpaceOpen(false); }}
          className="set-card m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto p-0 text-set-text shadow-pop backdrop:bg-black/50">
          <div className="p-5 sm:p-6">
            <h2 id="new-workspace-title" className="text-xl font-bold mb-1">New workspace</h2>
            <p className="text-sm text-set-dim mb-4">
              {sponsor ? <>Usage goes on the same invoice as <strong className="[overflow-wrap:anywhere]">{sponsor.name}</strong>. You choose who joins.</>
                : currentSpace?.cloud ? (spaces.some(canAddWorkspace)
                  ? 'You can add this workspace to your Multi-workspace plan after you create it.'
                  : 'Choose a paid plan after you create this workspace.')
                : 'This workspace has its own pages, members and settings.'}
            </p>
            <label className="mb-1 block text-sm font-medium" htmlFor="workspace-name">Workspace name</label>
            <input
              className="set-input min-h-11 mb-4"
              id="workspace-name"
              autoFocus
              disabled={creatingSpace}
              value={newSpaceName}
              maxLength={120}
              onChange={(e) => setNewSpaceName(e.target.value)}
              onKeyDown={async (e) => {
                if (e.key === 'Enter' && newSpaceName.trim()) await createWorkspace();
              }}
            />
            {createError && <p role="alert" className="mb-4 text-sm text-set-err">{createError}</p>}
            <div className="flex flex-wrap gap-2">
              <button className="set-btn-primary min-h-11 text-sm" disabled={creatingSpace || !newSpaceName.trim()} onClick={createWorkspace}>
                {creatingSpace ? 'Creating…' : 'Create workspace'}
              </button>
              <button className="set-btn-ghost min-h-11 text-sm" disabled={creatingSpace} onClick={() => setNewSpaceOpen(false)}>Cancel</button>
            </div>
          </div>
        </dialog>
      )}

      {canEdit && recordOpen && currentSpaceId && (
        <RecorderModal
          key={currentSpaceId}
          spaceId={currentSpaceId}
          catalog={{ notebooks: nbs, currentId: subPath.startsWith('notebook/') ? subPath.split('/')[1] : undefined,
            loading: notebooks.loading, failed: !!notebooks.error, reload: notebooks.reload }}
          onClose={() => setRecordOpen(false)}
          onSaved={loadMeta}
        />
      )}

      {botOpen && user && <BotDialog key={user.id + ':' + currentSpaceId} user={user}
        space={currentSpace?.id === currentSpaceId ? currentSpace : undefined} close={() => setBotOpen(false)} />}

      {/* First-run welcome */}
      {user && guide?.userId === user.id && currentSpaceId && currentSpaceId === searchSpaceId && currentSpace && (
        <WelcomeModal key={`${user.id}:${currentSpaceId}:${role}`} user={user} space={currentSpace}
          starterFrom={guide.starter?.spaceId === currentSpaceId ? guide.starter.from : undefined}
          onDone={() => useApp.setState({ guideOpenFor: null })} />
      )}
    </div>
    </ApprovalProvider>
  );
}

/** Quick capture: one keystroke, one thought, straight into the Inbox page. */
function QuickCapture({ onClose, spaceId }: { onClose: () => void; spaceId: string | null }) {
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const loadPages = useApp((s) => s.loadPages);
  const pages = useApp((s) => s.pages);

  const save = async () => {
    if (!text.trim() || !spaceId || saving) return;
    setSaving(true);
    try {
      const inbox = pages.find((p) => p.title.toLowerCase() === 'inbox');
      if (inbox) {
        const { page } = await api.get(`/pages/${inbox.id}`);
        await api.patch(`/pages/${inbox.id}`, {
          markdown: `${page.markdown ?? ''}\n\n- ${new Date().toLocaleString()} — ${text.trim()}\n`,
        });
      } else {
        await api.post('/pages', { spaceId, title: 'Inbox', markdown: `# Inbox\n\n- ${new Date().toLocaleString()} — ${text.trim()}\n` });
        await loadPages(spaceId);
      }
      setDone(true);
      setTimeout(onClose, 500);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[95] bg-black/70 backdrop-blur-sm flex items-start justify-center pt-[15vh] p-4" onClick={onClose}>
      <div className="set-card bg-set-panel w-full max-w-lg p-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 mb-2">
          <Zap size={14} className="text-set-accent" />
          <span className="text-sm font-semibold text-white">Quick capture</span>
          <span className="ml-auto text-[10px] text-set-dim">lands in the Inbox page · Esc to close</span>
        </div>
        {done ? (
          <div className="text-sm text-set-ok py-2">Saved to Inbox ✓</div>
        ) : (
          <>
            <textarea
              autoFocus
              className="set-input text-sm w-full"
              rows={3}
              placeholder="A thought, a link, a task…"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') onClose();
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save();
              }}
            />
            <div className="flex justify-between items-center mt-2">
              <span className="text-[10px] text-set-dim">Ctrl/⌘ ⏎ to save</span>
              <button className="set-btn-primary text-sm" onClick={save} disabled={!text.trim() || saving}>
                {saving ? 'Saving…' : 'Save to Inbox'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
