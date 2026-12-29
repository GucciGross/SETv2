import { consentLogin } from './mcpUrl';
import { saveWorkspaceLink, workspaceLink } from './workspaceLink';
import { uuid } from './utils';
const retries = new WeakMap<File, { url: string; requestId: string }>();

const TOKEN_KEY = 'set_token';

const storedToken = () => localStorage.getItem(TOKEN_KEY) ?? '';
// A draft belongs to the login which opened this workspace. A storage event
// can run after a timer, so check at dispatch and on response as well.
let boundLogin: string | undefined;
export function bindWorkspaceLogin(login: string) {
  boundLogin = login;
}
export const loginChanged = () => boundLogin !== undefined && boundLogin !== storedToken();
export const getToken = () => {
  const token = storedToken();
  return boundLogin === undefined || boundLogin === token ? token : '';
};
export const setToken = (t: string) => {
  localStorage.setItem(TOKEN_KEY, t);
  boundLogin = undefined;
};
export const clearToken = () => {
  if (loginChanged()) return;
  localStorage.removeItem(TOKEN_KEY);
  boundLogin = '';
  // Native fetch, not request(): clearing an expired login must not recurse.
  // keepalive lets logout clear the HttpOnly asset cookie across navigation.
  void fetch('/api/assets/session', { method: 'DELETE', credentials: 'same-origin', keepalive: true }).catch(() => {});
};

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string, readonly field?: string) {
    super(message);
    this.status = status;
  }
}

function checkLogin(sent?: string) {
  const token = storedToken();
  if ((boundLogin !== undefined && token !== boundLogin) || (sent !== undefined && sent !== token))
    throw new ApiError(403, 'The sign-in changed. Reopen SET before continuing.');
  return token;
}

// Resource URLs (e.g. /pages/:id) don't carry a workspace ID. Recheck
// access in the shell, which also knows whether this is a Cloud workspace.
export const ACCESS_REQUIRED = 'set:workspace-access-required';
function checkAccess(response: Response, path: string) {
  if (response.status === 402 && typeof window !== 'undefined') {
    const spaceId = /^\/spaces\/([^/?]+)/.exec(path)?.[1];
    window.dispatchEvent(new CustomEvent(ACCESS_REQUIRED, { detail: spaceId }));
  }
}

async function request<T = any>(method: string, path: string, body?: any, signal?: AbortSignal,
  decode?: (response: Response) => Promise<T>): Promise<T> {
  const token = checkLogin();
  const res = await fetch(`/api${path}`, {
    method,
    signal,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      authorization: `Bearer ${token}`,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  checkLogin(token);
  // A rejected sign-in belongs to the form, including on /private/login.
  if (res.status === 401 && !(method === 'POST' && path === '/auth/login')) {
    clearToken();
    const { pathname, search, hash } = window.location;
    const destination = workspaceLink(pathname + search + hash);
    if (destination) saveWorkspaceLink(destination);
    window.location.href = pathname === '/oauth/consent' ? consentLogin(search) : destination ? '/login?resume=workspace' : '/login';
    throw new ApiError(401, 'Session expired');
  }
  if (!res.ok) {
    checkAccess(res, path);
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new ApiError(res.status, err.error ?? 'Request failed', err.field);
  }
  const result = await (decode ? decode(res) : res.json());
  checkLogin(token);
  return result;
}

type UploadTicket = { id: string; url: string; headers: Record<string, string> };

async function directUpload<T>(path: string, file: File, signal?: AbortSignal) {
  const hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  const sha256 = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
  const ticket = await request<UploadTicket>('POST', path + '/uploads',
    { name: file.name, mime: file.type || 'application/octet-stream', size: file.size, sha256 }, signal);
  // Never send a SET session, cookies or referrer to object storage.
  const response = await fetch(ticket.url, {
    method: 'PUT', headers: ticket.headers, body: file, signal,
    credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
  }).catch(error => {
    if (signal?.aborted) throw error;
    // A lost PUT response can still mean the bytes reached the provider.
    return null;
  });
  if (response && !response.ok && response.status !== 412) throw new ApiError(response.status, 'Storage did not accept the upload.');
  const finish = () => request<T>('POST', path + '/uploads/' + ticket.id + '/complete', {}, signal);
  try { return await finish(); }
  catch (error) {
    if (signal?.aborted || (error instanceof ApiError && error.status < 500)) throw error;
    return finish(); // The same reservation can be finalized more than once.
  }
}

export const api = {
  get: <T = any>(path: string, signal?: AbortSignal) => request<T>('GET', path, undefined, signal),
  post: <T = any>(path: string, body?: any, signal?: AbortSignal) => request<T>('POST', path, body, signal),
  download: (path: string, body?: object, signal?: AbortSignal) =>
    request<Blob>(body === undefined ? 'GET' : 'POST', path, body, signal, res => res.blob()),
  patch: <T = any>(path: string, body?: any) => request<T>('PATCH', path, body),
  put: <T = any>(path: string, body?: any) => request<T>('PUT', path, body),
  del: <T = any>(path: string, body?: unknown) => request<T>('DELETE', path, body),
  upload: async <T = any>(path: string, files: File[], fields?: Record<string, string>, signal?: AbortSignal) => {
    if (/^\/spaces\/[a-f0-9-]{36}\/files$/i.test(path) && !fields && files.length === 1 &&
        files[0].size >= 5 * 1024 * 1024 && files[0].size <= 100 * 1024 * 1024 && globalThis.crypto?.subtle) {
      const storage = await request<{ direct: boolean }>('GET', path + '/storage', undefined, signal);
      if (storage.direct) return directUpload<T>(path, files[0], signal);
    }
    const form = new FormData();
    const token = checkLogin();
    const headers: Record<string,string> = { authorization: `Bearer ${token}` };
    const single = /^\/spaces\/[a-f0-9-]{36}\/(?:files|notes\/(?:image|attachment))$/i.test(path) && !fields && files.length === 1;
    if (single) {
      const prior = retries.get(files[0]);
      const requestId = prior?.url === path ? prior.requestId : uuid();
      retries.set(files[0], { url: path, requestId });
      headers['Idempotency-Key'] = requestId;
    }
    for (const f of files) form.append('files', f);
    for (const [k, v] of Object.entries(fields ?? {})) form.append(k, v);
    const res = await fetch(`/api${path}`, {
      method: 'POST',
      headers,
      body: form, signal,
    });
    checkLogin(token);
    if (!res.ok) {
      checkAccess(res, path);
      const err = await res.json().catch(() => ({ error: res.statusText }));
      throw new ApiError(res.status, err.error ?? 'Upload failed');
    }
    const uploaded = await res.json() as T;
    if (single) retries.delete(files[0]);
    return uploaded;
  },
  raw: async (path: string) => {
    const token = checkLogin();
    const response = await fetch(`/api${path}`, { headers: { authorization: `Bearer ${token}` } });
    checkLogin(token);
    checkAccess(response, path);
    return response;
  },
};

/** Parse an SSE stream (fetch-based, since EventSource can't POST). */
export async function sse(
  path: string,
  body: any,
  handlers: Record<string, (data: any) => void>,
  signal?: AbortSignal
) {
  const token=checkLogin();
  const res = await fetch(`/api${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
    signal,
  });
  checkLogin(token);
  if (!res.ok || !res.body) {
    checkAccess(res, path);
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new ApiError(res.status, err.error ?? 'Stream failed');
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (token !== getToken()) { await reader.cancel(); break; }
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split('\n\n');
    buffer = parts.pop() ?? '';
    for (const part of parts) {
      let event = 'message';
      let data = '';
      for (const line of part.split('\n')) {
        if (line.startsWith('event: ')) event = line.slice(7).trim();
        else if (line.startsWith('data: ')) data += line.slice(6);
      }
      if (!data) continue;
      try {
        handlers[event]?.(JSON.parse(data));
      } catch {
        /* skip malformed */
      }
    }
  }
}
