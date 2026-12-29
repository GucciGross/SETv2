import { afterEach, expect, it, vi } from 'vitest';
import { ACCESS_REQUIRED, api, bindWorkspaceLogin, getToken, setToken } from './api';

afterEach(() => vi.unstubAllGlobals());

function signedOut() {
  const location = { href: '/private/login' };
  const removeItem = vi.fn();
  vi.stubGlobal('window', { location });
  vi.stubGlobal('localStorage', { getItem: () => '', removeItem });
  const request = vi.fn(async () => Response.json({ error: 'Invalid credentials' }, { status: 401 }));
  vi.stubGlobal('fetch', request);
  return { location, removeItem, request };
}

it('leaves the current sign-in form in place for a retry', async () => {
  const { location, removeItem, request } = signedOut();
  await expect(api.post('/auth/login', {})).rejects.toMatchObject({ status: 401, message: 'Invalid credentials' });
  expect(location.href).toBe('/private/login');
  expect(removeItem).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledTimes(1);
  request.mockResolvedValueOnce(Response.json({ ok: true }));
  await expect(api.post('/auth/login', {})).resolves.toEqual({ ok: true });
});

it('still clears expired sessions on protected routes', async () => {
  const { location, removeItem, request } = signedOut();
  await expect(api.get('/users/me')).rejects.toMatchObject({ status: 401, message: 'Session expired' });
  expect(removeItem).toHaveBeenCalledWith('set_token');
  expect(request).toHaveBeenCalledWith('/api/assets/session', expect.objectContaining({ method: 'DELETE' }));
  expect(location.href).toBe('/login');
});

it('reports the affected workspace on a 402 without signing out', async () => {
  const { request, removeItem } = signedOut();
  const dispatch = vi.fn();
  vi.stubGlobal('window', { dispatchEvent: dispatch });
  request.mockResolvedValueOnce(Response.json({ error: 'Access required' }, { status: 402 }));
  await expect(api.get('/spaces/team/pages')).rejects.toMatchObject({ status: 402 });
  expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: ACCESS_REQUIRED, detail: 'team' }));
  expect(removeItem).not.toHaveBeenCalled();
});

it('blocks the first save after another tab changes identity, even before storage events run', async () => {
  const { request, removeItem } = signedOut();
  let value = 'earlier';
  vi.stubGlobal('localStorage', { getItem: () => value, setItem: vi.fn(), removeItem });
  bindWorkspaceLogin(value);
  const oldRead = api.get('/auth/me');
  value = 'replacement';
  expect(getToken()).toBe('');
  const blocked = { status: 403 };
  await expect(oldRead).rejects.toMatchObject(blocked);
  await expect(api.post('/pages', {})).rejects.toMatchObject(blocked);
  expect(request).toHaveBeenCalledTimes(1);
  expect(removeItem).not.toHaveBeenCalled();
  setToken(value);
  expect(getToken()).toBe(value);
});
