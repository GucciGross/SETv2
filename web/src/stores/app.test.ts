import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../lib/api';
import { initialWorkspace, rememberWorkspace } from '../lib/workspaceNavigation';
import { useApp } from './app';

vi.mock('../lib/api', () => ({ api: { get: vi.fn(), post: vi.fn(), del: vi.fn() } }));

function hold() {
  let resolve!: (value: unknown) => void;
  let reject!: (error: Error) => void;
  const pending = new Promise((res, rej) => { resolve = res; reject = rej; });
  vi.mocked(api.get).mockReturnValueOnce(pending);
  return { resolve, reject };
}

afterEach(() => {
  useApp.setState(useApp.getInitialState(), true);
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('workspace reads', () => {
  const cloud = {
    active: false, status: 'unsubscribed', paidThrough: null, cancelAtPeriodEnd: false,
    canManage: true, hasCustomer: false, checkoutEnabled: true,
    plan: null, checkoutPlan: null, covered: false, workspaceLimit: 1, used: 1, canLink: true,
  };
  const own = { id: 'own', name: 'Personal', role: 'owner', icon: '', kind: 'personal', cloud };
  const team = { ...own, id: 'team', role: 'viewer', cloud: { ...cloud, active: true, canManage: false } };

  it('remembers only an explicit choice for this account, with links and current access taking precedence', async () => {
    const storage = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: storage.get.bind(storage), setItem: storage.set.bind(storage) });
    const personal = { ...own, cloud: undefined };
    const shared = { ...team, kind: 'team', cloud: undefined };
    const spaces = [personal, shared];
    rememberWorkspace('learner', shared.id);
    useApp.setState({ user: { id: 'learner', email: 'learner@example.test', name: 'Learner' }, connectWs: vi.fn() });
    vi.mocked(api.get).mockResolvedValueOnce({ spaces }).mockResolvedValueOnce({ pages: [] });
    await useApp.getState().loadSpaces();
    expect(useApp.getState().currentSpaceId).toBe(shared.id);
    expect(initialWorkspace(spaces, undefined, 'someone-else')).toBe(personal);
    expect(initialWorkspace(spaces, personal.id, 'learner')).toBe(personal);
    expect(initialWorkspace(spaces, undefined, 'learner')).toBe(shared);
    expect(initialWorkspace([personal], undefined, 'learner')).toBe(personal);
    rememberWorkspace('learner', own.id);
    expect(initialWorkspace([own, team], undefined, 'learner')).toBe(team);
    expect(initialWorkspace([own, team], own.id, 'learner')).toBe(own);
  });

  it('can still choose a workspace if this browser disables preference storage', () => {
    const denied = () => { throw new Error('Storage unavailable'); };
    vi.stubGlobal('localStorage', { getItem: denied, setItem: denied });
    rememberWorkspace('user', own.id);
    expect(initialWorkspace([own, team], undefined, 'user')).toBe(team);
  });

  it.each(['team', undefined])('opens a paid team on a direct link or ordinary sign-in (%s)', async preferred => {
    const connectWs = vi.fn();
    useApp.setState({ connectWs });
    vi.mocked(api.get).mockResolvedValueOnce({ spaces: [own, team] }).mockResolvedValueOnce({ pages: [] });
    await useApp.getState().loadSpaces(preferred);
    expect(vi.mocked(api.get).mock.calls.map(([path]) => path)).toEqual(['/spaces', '/spaces/team/pages']);
    expect(connectWs.mock.calls).toEqual([['team']]);
  });

  it('does not read locked content, resumes on verification and drops a late response on expiry', async () => {
    const connectWs = vi.fn();
    useApp.setState({ connectWs });
    const { loadSpaces, loadPages, loadSurfaces, updateSubscription } = useApp.getState();
    vi.mocked(api.get).mockResolvedValueOnce({ spaces: [own, team] });
    await loadSpaces('own');
    await Promise.all([loadPages('own'), loadSurfaces('own')]);
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(connectWs).not.toHaveBeenCalled();
    vi.mocked(api.get).mockResolvedValueOnce({ pages: [{ id: 'open' }] });
    updateSubscription('own', { ...cloud, active: true });
    expect(connectWs.mock.calls).toEqual([['own']]);
    const pending = hold();
    const read = loadPages('own');
    const close = vi.fn();
    useApp.setState({ ws: { close } as unknown as WebSocket });
    updateSubscription('own', cloud);
    pending.resolve({ pages: [{ id: 'stale' }] });
    await read;
    expect(useApp.getState().pages).toEqual([]);
    expect(useApp.getState().ws).toBeNull();
    expect(close).toHaveBeenCalledOnce();
  });

  it('keeps Community independent of subscription state', async () => {
    const connectWs = vi.fn();
    useApp.setState({ connectWs });
    vi.mocked(api.get).mockResolvedValueOnce({ spaces: [{ ...own, cloud: undefined }] }).mockResolvedValueOnce({ pages: [] });
    await useApp.getState().loadSpaces();
    useApp.getState().updateSubscription('own', cloud);
    expect(useApp.getState().spaces[0].cloud).toBeUndefined();
    expect(connectWs.mock.calls).toEqual([['own']]);
  });

  it.each([true, false])('ignores stale pages and settings after a switch (late error %s)', async failed => {
    useApp.setState({ currentSpaceId: 'first', connectWs: vi.fn() });
    const { loadPages, loadSurfaces, setCurrentSpace } = useApp.getState();
    const first = hold();
    const previousPages = loadPages('first');
    const settings = hold();
    const previousSettings = loadSurfaces('first');
    vi.mocked(api.get)
      .mockResolvedValueOnce({ pages: [{ id: 'current' }, { id: 'template', is_template: true }] })
      .mockResolvedValueOnce({ settings: { surfaces: { paths: true } } });
    setCurrentSpace('second');
    await loadSurfaces('second');
    first.resolve({ pages: [{ id: 'stale' }] });
    if (failed) settings.reject(new Error('request failed'));
    else settings.resolve({ settings: { surfaces: { paths: false } } });
    await Promise.all([previousPages, previousSettings, loadPages('first'), loadSurfaces('first')]);
    expect(api.get).toHaveBeenCalledTimes(4);
    expect(useApp.getState().pages).toEqual([{ id: 'current' }]);
    expect(useApp.getState().surfaces.paths).toBe(true);
  });

  it('keeps confirmed creates and deletes when a background list read fails', async () => {
    useApp.setState({ currentSpaceId: 'team' });
    const { createPage, deletePage, refreshPages } = useApp.getState();
    vi.mocked(api.post).mockResolvedValueOnce({ page: { id: 'new' } });
    vi.mocked(api.get).mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce({ pages: [{ id: 'new' }] }).mockRejectedValueOnce(new TypeError('offline'));
    expect(await createPage({ spaceId: 'team' })).toEqual({ id: 'new' });
    expect(useApp.getState().pageListError).toBe('network');
    await refreshPages('team');
    expect(useApp.getState().pageListError).toBeNull();
    await deletePage('new');
    expect(useApp.getState().pageListError).toBe('network');
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(api.del).toHaveBeenCalledTimes(1);
    vi.mocked(api.post).mockRejectedValueOnce(new Error('write failed'));
    await expect(createPage({ spaceId: 'team' })).rejects.toThrow('write failed');
    expect(api.get).toHaveBeenCalledTimes(3);
  });

  it('clears denied titles and drops late failures across a workspace switch', async () => {
    useApp.setState({ currentSpaceId: 'team', connectWs: vi.fn() });
    const { refreshPages, loadPages, setCurrentSpace } = useApp.getState();
    vi.mocked(api.get).mockResolvedValueOnce({ pages: [{ id: 'one' }] })
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce(Object.assign(new Error('access denied'), { status: 403 }));
    await refreshPages('team');
    await refreshPages('team');
    expect(useApp.getState().pages).toEqual([{ id: 'one' }]);
    await expect(loadPages('team')).rejects.toMatchObject({ status: 403 });
    expect(useApp.getState()).toMatchObject({ pages: [], pagesReady: false, pageListError: 'access' });
    const old = hold();
    const previous = refreshPages('team');
    vi.mocked(api.get).mockResolvedValueOnce({ pages: [{ id: 'two' }] });
    setCurrentSpace('second');
    old.reject(new Error('stale'));
    await previous;
    await refreshPages('team');
    expect(useApp.getState()).toMatchObject({ pages: [{ id: 'two' }], pagesReady: true, pageListError: null });
    expect(api.get).toHaveBeenCalledTimes(5);
  });

  it('keeps a more recent page list when an earlier refresh takes longer', async () => {
    useApp.setState({ currentSpaceId: 'space' });
    const { loadPages } = useApp.getState();
    const early = hold();
    const previous = loadPages('space');
    vi.mocked(api.get).mockResolvedValueOnce({ pages: [{ id: 'new' }] });
    await loadPages('space');
    early.resolve({ pages: [] });
    await previous;
    expect(useApp.getState().pages).toEqual([{ id: 'new' }]);
  });
});
