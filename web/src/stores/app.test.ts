import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../lib/api';
import { useApp } from './app';

vi.mock('../lib/api', () => ({ api: { get: vi.fn() } }));

function hold() {
  let resolve!: (value: unknown) => void;
  let reject!: (error: Error) => void;
  const pending = new Promise((res, rej) => { resolve = res; reject = rej; });
  vi.mocked(api.get).mockReturnValueOnce(pending);
  return { resolve, reject };
}

afterEach(() => {
  useApp.setState(useApp.getInitialState(), true);
  vi.resetAllMocks();
});

describe('workspace reads', () => {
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
