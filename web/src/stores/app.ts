import { create } from 'zustand';
import { api, clearToken, getToken } from '../lib/api';
import { initialWorkspace } from '../lib/workspaceNavigation';
import type { MascotConfig, WorkspaceBot } from '../lib/botLooks';

export interface User {
  id: string;
  email: string;
  name: string;
  mascot?: MascotConfig | null;
  onboarding?: {
    welcomed?: boolean;
    persona?: string;
    seededSpaces?: string[];
    checklistHidden?: boolean;
    tourDone?: boolean;
  };
  /** Server-computed from users.is_site_admin; never client-settable. */
  isSiteAdmin?: boolean;
  enterpriseOperator?: boolean;
  companyAddress?: boolean;
}
export type CloudPlanId = 'team' | 'multi';
export interface CloudSubscription {
  active: boolean;
  status: string;
  paidThrough: string | null;
  cancelAtPeriodEnd: boolean;
  canManage: boolean;
  hasCustomer: boolean;
  checkoutEnabled: boolean;
  plan: CloudPlanId | 'enterprise' | null;
  companyUrl?: string | null;
  checkoutPlan: CloudPlanId | null;
  covered: boolean;
  billingSpaceId?: string;
  workspaceLimit: number;
  used: number;
  canLink: boolean;
}
export interface Space {
  personalBot?: WorkspaceBot;
  id: string;
  name: string;
  kind: string;
  icon: string;
  role: string;
  permissions?: string[];
  procedureManager?: boolean;
  roleNames?: { name: string; color: string }[];
  cloud?: CloudSubscription;
}

const locked = (space?: Space) => !!space?.cloud && !space.cloud.active;
export interface PageMeta {
  id: string;
  parent_id: string | null;
  title: string;
  icon: string | null;
  is_daily: boolean;
  is_template: boolean;
  updated_at: string;
}

interface AppState {
  user: User | null;
  spaces: Space[];
  permissionCatalog?: Record<string, [string, string, string]>;
  pages: PageMeta[];
  pagesReady: boolean;
  pageListError: 'network' | 'access' | null;
  currentSpaceId: string | null;
  /** Keep the guide open while switching workspaces remounts the Copilot provider. */
  guideOpenFor: { userId: string; starter?: { spaceId: string; from: 'home' | 'tasks' } } | null;
  /** Session-scoped Codex voice choice, keyed by user id: in-memory only, never persisted. */
  codexVoiceChoice: { userId: string; voice: string | null };
  setCodexVoiceChoice: (userId: string, voice: string | null) => void;
  ws: WebSocket | null;
  presence: { userId: string; name: string; pageId?: string }[];
  copilotOpen: boolean;
  surfaces: Record<string, boolean>;
  /** Shell density: 'simple' shows a task-shaped nav (Home/Notebooks/Tasks/Ask)
   *  and is the default; 'studio' exposes every surface. Persisted locally. */
  shellMode: 'simple' | 'studio';
  setShellMode: (m: 'simple' | 'studio') => void;
  loadSpaces: (preferred?: string) => Promise<void>;
  updateSubscription: (spaceId: string, cloud: CloudSubscription) => void;
  loadPages: (spaceId: string) => Promise<void>;
  refreshPages: (spaceId: string) => Promise<void>;
  loadSurfaces: (spaceId: string) => Promise<void>;
  setCurrentSpace: (spaceId: string) => void;
  connectWs: (spaceId: string, pageId?: string) => void;
  createPage: (opts: { spaceId: string; parentId?: string | null; title?: string; markdown?: string; templateId?: string; requestId?: string }) => Promise<PageMeta>;
  deletePage: (id: string) => Promise<void>;
  logout: () => void;
  setCopilotOpen: (v: boolean) => void;
}

const DEFAULT_SURFACES: Record<string, boolean> = {
  coding: true,
  terminal: true,
  paths: false,
  threeD: false,
  library: false,
  canvas: false,
};

// A workspace switch or a newer socket-triggered refresh can finish before
// an earlier request. Keep only the latest response for each collection.
let pageRequest = 0;
let surfaceRequest = 0;

export const useApp = create<AppState>((set, get) => ({
  user: null,
  spaces: [],
  pages: [],
  pagesReady: false,
  pageListError: null,
  currentSpaceId: null,
  guideOpenFor: null,
  codexVoiceChoice: { userId: '', voice: null },
  setCodexVoiceChoice: (userId, voice) => set({ codexVoiceChoice: { userId, voice } }),
  ws: null,
  presence: [],
  copilotOpen: typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  surfaces: DEFAULT_SURFACES,
  // default to simple mode — studio is opt-in (an explicit choice is persisted;
  // no stored preference means the calm shell)
  shellMode: (typeof window !== 'undefined' && localStorage.getItem('set_shell_mode') === 'studio' ? 'studio' : 'simple'),

  setShellMode: (m) => {
    set({ shellMode: m });
    localStorage.setItem('set_shell_mode', m);
  },

  loadSpaces: async (preferred) => {
    const { spaces, permissionCatalog } = await api.get<Pick<AppState, 'spaces' | 'permissionCatalog'>>('/spaces');
    const current = get().spaces.find(s => s.id === get().currentSpaceId);
    const next = initialWorkspace(spaces, preferred ?? get().currentSpaceId, get().user?.id);
    set({ spaces, permissionCatalog });
    if (next && (current?.id !== next.id || locked(current) !== locked(next))) get().setCurrentSpace(next.id);
  },

  updateSubscription: (spaceId, cloud) => {
    const space = get().spaces.find(s => s.id === spaceId);
    if (!space?.cloud) return;
    set({ spaces: get().spaces.map(s => s.id === spaceId ? { ...s, cloud } : s) });
    if (get().currentSpaceId === spaceId && space.cloud.active !== cloud.active) get().setCurrentSpace(spaceId);
  },

  loadSurfaces: async (spaceId) => {
    if (get().currentSpaceId !== spaceId || locked(get().spaces.find(s => s.id === spaceId))) return;
    const request = ++surfaceRequest;
    try {
      const { settings } = await api.get(`/spaces/${spaceId}/settings`);
      if (request !== surfaceRequest || get().currentSpaceId !== spaceId) return;
      set({ surfaces: { ...DEFAULT_SURFACES, ...(settings?.surfaces ?? {}) } });
    } catch {
      if (request !== surfaceRequest || get().currentSpaceId !== spaceId) return;
      set({ surfaces: DEFAULT_SURFACES });
    }
  },

  loadPages: async (spaceId) => {
    if (get().currentSpaceId !== spaceId || locked(get().spaces.find(s => s.id === spaceId))) return;
    const request = ++pageRequest;
    try {
      const { pages } = await api.get(`/spaces/${spaceId}/pages`);
      if (request !== pageRequest || get().currentSpaceId !== spaceId) return;
      set({ pages: pages.filter((p: PageMeta) => !p.is_template), pagesReady: true, pageListError: null });
    } catch (error) {
      if (request !== pageRequest || get().currentSpaceId !== spaceId) return;
      const status = error && typeof error === 'object' && 'status' in error ? error.status : undefined;
      if (status === 401 || status === 402 || status === 403 || status === 404)
        set({ pages: [], pagesReady: false, pageListError: 'access' });
      else set({ pageListError: 'network' });
      throw error;
    }
  },

  // Passive reads and refreshes after a confirmed write report failures
  // through the workspace shell. Retrying the write could duplicate it.
  refreshPages: async (spaceId) => {
    await get().loadPages(spaceId).catch(() => {});
  },

  setCurrentSpace: (spaceId) => {
    ++pageRequest;
    ++surfaceRequest;
    set({ currentSpaceId: spaceId, pages: [], pagesReady: false, pageListError: null, presence: [], surfaces: DEFAULT_SURFACES });
    if (locked(get().spaces.find(s => s.id === spaceId))) {
      const old = get().ws;
      if (old) {
        old.onclose = null;
        old.close();
        set({ ws: null });
      }
      return;
    }
    void get().refreshPages(spaceId);
    get().connectWs(spaceId);
  },

  connectWs: (spaceId, pageId) => {
    const old = get().ws;
    if (old) {
      // this socket is being replaced, not dropped — its reconnect handler must not fire
      old.onclose = null;
      old.close();
    }
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    let retries = 0;
    const open = () => {
      const login = getToken();
      if (!login) return; // signed out or replaced in another tab
      const reconnect = retries > 0;
      const ws = new WebSocket(`${proto}://${location.host}/ws?token=${encodeURIComponent(login)}`);
      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'join', spaceId, pageId }));
        if (retries > 0) {
          // we were deaf for a while: catch up on anything that changed meanwhile
          void get().refreshPages(spaceId);
          window.dispatchEvent(new CustomEvent('set:space-meta-changed'));
          retries = 0;
        }
      };
      ws.onmessage = (e) => {
        if (get().ws !== ws || getToken() !== login || get().currentSpaceId !== spaceId) return;
        try {
          const msg = JSON.parse(e.data);
          if (msg.type === 'joined' && msg.spaceId === spaceId && reconnect)
            window.dispatchEvent(new Event('set:private-notes-changed'));
          const ev = msg.type === 'event' ? msg.event : null;
          if (!ev) return;
          if (ev.type === 'presence') {
            set({ presence: ev.payload.users ?? [] });
          } else if (ev.type === 'page_updated') {
            if (ev.payload.by !== get().user?.id) {
              const { currentSpaceId } = get();
              if (currentSpaceId) void get().refreshPages(currentSpaceId);
              window.dispatchEvent(new CustomEvent('set:remote-page-update', { detail: ev.payload }));
            }
          } else if (ev.type === 'access_changed') {
            void get().loadSpaces().catch(() => {});
            window.dispatchEvent(new CustomEvent('set:space-meta-changed'));
          } else if (ev.type === 'issue_updated' || ev.type === 'canvas_updated') {
            if (ev.spaceId === get().currentSpaceId)
              window.dispatchEvent(new CustomEvent(ev.type === 'issue_updated' ? 'set:issue-updated' : 'set:canvas-updated', { detail: ev.payload }));
          } else if (ev.type === 'private_notes_changed' && ev.spaceId === spaceId) {
            window.dispatchEvent(new CustomEvent('set:private-notes-changed', { detail: ev.payload }));
          } else if (ev.type === 'memory_updated' && ev.spaceId === spaceId) {
            window.dispatchEvent(new Event('set:memory-updated'));
          } else if (ev.type === 'training_changed') {
            window.dispatchEvent(new Event('set:training-changed'));
          } else if (['page_created', 'page_deleted', 'db_updated'].includes(ev.type)) {
            const { currentSpaceId } = get();
            if (currentSpaceId) void get().refreshPages(currentSpaceId);
            if (ev.type === 'db_updated') window.dispatchEvent(new CustomEvent('set:space-meta-changed'));
          } else if (['notebook_created', 'notebook_updated', 'deck_created', 'model_created'].includes(ev.type)) {
            // copilot/MCP added or changed non-page material — sidebar lists listen for this
            window.dispatchEvent(new CustomEvent('set:space-meta-changed'));
          }
        } catch {
          /* ignore */
        }
      };
      ws.onclose = event => {
        if (get().ws !== ws) return; // a newer connection took over
        if (event.code === 4003) {
          void get().loadSpaces().then(() => {
            if (!get().spaces.some(s => s.id === spaceId)) window.location.replace('/app');
          }).catch(() => {});
        }
        const delay = Math.min(15000, 1000 * 2 ** retries++);
        window.setTimeout(() => {
          if (get().ws === ws) open();
        }, delay);
      };
      set({ ws });
    };
    open();
  },

  createPage: async (opts) => {
    const page = await api.post('/pages', opts);
    await get().refreshPages(opts.spaceId);
    return page.page;
  },

  deletePage: async (id) => {
    const { currentSpaceId } = get();
    await api.del(`/pages/${id}`);
    if (currentSpaceId) await get().refreshPages(currentSpaceId);
  },

  logout: () => {
    clearToken();
    window.location.href = '/login';
  },

  setCopilotOpen: (v) => set({ copilotOpen: v }),
}));
