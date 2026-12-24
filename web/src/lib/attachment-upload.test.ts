import { afterEach, expect, it, vi } from 'vitest';
import { api } from './api';

const path = '/spaces/12345678-aaaa-eeee-bbbb-123456789012/files';
const file = new File([new Uint8Array(5 * 1024 * 1024)], 'palette.png', { type: 'image/png' });
const url = 'https://objects.example.invalid/palette';
const ticket = { url, id: 'one', headers: { 'if-none-match': '*' } };

function transport() {
  vi.stubGlobal('localStorage', { getItem: () => 'synthetic' });
  const fetcher = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', fetcher);
  return fetcher;
}

afterEach(() => vi.unstubAllGlobals());

it('keeps one retry key across an interrupted multipart upload and starts fresh after success', async () => {
  const fetcher = transport().mockRejectedValueOnce(new Error('reply lost'))
    .mockResolvedValueOnce(Response.json({ ok: true })).mockResolvedValueOnce(Response.json({ ok: true }));
  const image = new File(['original'], 'label.txt');
  await expect(api.upload(path,[image])).rejects.toThrow('reply lost');
  await api.upload(path,[image]);
  await api.upload(path,[image]);
  const keys = fetcher.mock.calls.map(([,init]) => new Headers(init?.headers).get('idempotency-key'));
  expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
  expect(keys[1]).toBe(keys[0]);
  expect(keys[2]).not.toBe(keys[0]);
});

it('does not expose cookies, bearer or referrer to storage and reuses a reservation on lost responses', async () => {
  const fetcher = transport().mockResolvedValueOnce(Response.json({ direct: true }))
    .mockResolvedValueOnce(Response.json(ticket)).mockRejectedValueOnce(new Error('PUT response lost'))
    .mockRejectedValueOnce(new Error('completion response lost')).mockResolvedValueOnce(Response.json({ files: [{ id: 'one' }] }));
  expect(await api.upload(path, [file])).toEqual({ files: [{ id: 'one' }] });
  expect(fetcher.mock.calls.map(call => call[0])).toEqual([
    '/api' + path + '/storage', '/api' + path + '/uploads', url,
    '/api' + path + '/uploads/one/complete', '/api' + path + '/uploads/one/complete',
  ]);
  expect(fetcher.mock.calls[2][1]).toMatchObject({ method: 'PUT', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' });
  expect(fetcher.mock.calls[2][1]?.headers).toEqual(ticket.headers);
  expect(fetcher.mock.calls[2][1]?.body).toBe(file);
});

it('never silently switches transports after a failed signed upload', async () => {
  const fetcher = transport().mockResolvedValueOnce(Response.json({ direct: true }))
    .mockResolvedValueOnce(Response.json(ticket)).mockResolvedValueOnce(new Response(null, { status: 403 }));
  await expect(api.upload(path, [file])).rejects.toMatchObject({ status: 403 });
  expect(fetcher).toHaveBeenCalledTimes(3);
});

it('retains multipart uploads for local workspaces, small images and unrelated endpoints', async () => {
  const fetcher = transport().mockResolvedValueOnce(Response.json({ direct: false }));
  for (const [target, image] of [[path, file], [path, new File(['small'], 'paint.png')], ['/notebooks/abc/sources', file]] as const) {
    fetcher.mockResolvedValueOnce(Response.json({ ok: true }));
    await api.upload(target, [image]);
    const call = fetcher.mock.calls.at(-1)!;
    expect(call[0]).toBe('/api' + target);
    expect(call[1]?.body).toBeInstanceOf(FormData);
  }
  expect(fetcher).toHaveBeenCalledTimes(4);
});
