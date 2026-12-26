import { useEffect, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { api, ApiError, getToken } from '../lib/api';
import { consentLogin, consentRequest } from '../lib/mcpUrl';
import type { Space } from '../stores/app';
import { AuthFrame, textLink } from './PublicEntry';

interface RequestDetails {
  clientName: string;
  redirectUri: string;
  canReply?: boolean;
  canRunInSet?: boolean;
  canWrite: boolean;
  canDrafts: boolean;
  email: string;
  userId: string;
}

type Access = 'read' | 'reply' | 'write';

export function consentAccess(request: Pick<RequestDetails, 'canReply' | 'canWrite' | 'canDrafts'>,
  role?: string, access: Access = 'read', drafts = false) {
  const author = role === 'editor' || role === 'owner';
  const allowReply = author && !!request.canReply;
  const allowWrite = author && request.canWrite;
  const allowDrafts = author && request.canDrafts;
  const scopes = ['mcp:read'];
  if (allowWrite && access === 'write') scopes.push('mcp:write');
  if (allowDrafts && drafts) scopes.push('mcp:drafts');
  if (allowReply && access === 'reply') scopes.push('mcp:reply');
  return { allowReply, allowWrite, allowDrafts, scope: scopes.join(' ') };
}

export function offerBackground(canRunInSet: boolean | undefined, scope: string) {
  return !!canRunInSet && scope.split(' ').some(s => s === 'mcp:reply' || s === 'mcp:write');
}

export default function Consent() {
  const [params] = useSearchParams();
  const request = consentRequest(params.get('request'));
  if (!request) return <Unavailable />;
  if (!getToken()) return <Navigate to={consentLogin(params.toString())} replace />;
  return <Review key={request} request={request} />;
}

function Unavailable() {
  return <AuthFrame>
    <h1 className="set-display text-3xl">Request unavailable</h1>
    <p role="alert" className="my-4">This link is invalid, expired or already used. Start a new connection in your MCP client.</p>
    <Link to="/app" className={textLink}>Back to SET</Link>
  </AuthFrame>;
}

function Review({ request }: { request: string }) {
  const [details, setDetails] = useState<RequestDetails>();
  const [spaces, setSpaces] = useState<Space[]>([]);
  const [spaceId, setSpaceId] = useState('');
  const [access, setAccess] = useState<Access>('read');
  const [drafts, setDrafts] = useState(false);
  const [background, setBackground] = useState(false);
  const [busy, setBusy] = useState<'approve' | 'deny'>();
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);

  // This route opens in a new browser tab, outside the workspace shell.
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    Promise.all([
      api.get<RequestDetails>('/oauth/consent?request=' + request, signal),
      api.get<{ spaces: Space[] }>('/spaces', signal),
    ]).then(([info, data]) => {
      if (signal.aborted) return;
      setDetails(info);
      const eligible = data.spaces.filter(s => s.permissions?.includes('mcpUse') ?? true);
      setSpaces(eligible);
      if (eligible.length === 1) setSpaceId(eligible[0].id);
    }).catch(err => {
      if (signal.aborted) return;
      if (err instanceof ApiError && err.status === 400) setUnavailable(true);
      else setError('Could not load this request. Check your connection and try again.');
    });
    return () => controller.abort();
  }, [request]);

  if (unavailable) return <Unavailable />;
  if (!details) return <AuthFrame>
    {error ? <>
      <p role="alert" className="mb-4">{error}</p>
      <button className="set-btn min-h-11" onClick={() => window.location.reload()}>Try again</button>
    </> : <p role="status" className="text-center text-set-dim">Loading access request…</p>}
  </AuthFrame>;

  const current = spaces.find(space => space.id === spaceId);
  const { allowReply, allowWrite, allowDrafts, scope } = consentAccess(details, current?.role, access, drafts);
  const canRun = offerBackground(details.canRunInSet, scope);
  const changeAccess = (value: Access) => { setAccess(value); setDrafts(false); setBackground(false); };
  const decide = async (action: 'approve' | 'deny') => {
    if (busy || (action === 'approve' && (stale || !current))) return;
    setBusy(action);
    setError('');
    try {
      const result = await api.post<{ redirect_to: string }>('/oauth/consent', {
        request, action, userId: details.userId,
        ...(action === 'approve' && { spaceId, scope, ...(canRun && background && { runInSet: true }) }),
      });
      window.location.replace(result.redirect_to);
    } catch (err) {
      if (err instanceof ApiError && err.status === 400) setUnavailable(true);
      else if (err instanceof ApiError && err.status === 403) {
        setStale(true);
        setError('Your account or permissions changed.');
      }
      else setError('SET could not confirm your choice. Check your connection and try again.');
      setBusy(undefined);
    }
  };

  return <AuthFrame>
    <h1 className="set-display mb-5 text-center text-[clamp(2rem,9vw,2.5rem)]">Review access</h1>
    <div className="space-y-5" aria-busy={!!busy}>
      <div className="space-y-2 [overflow-wrap:anywhere]">
        <p><bdi className="font-semibold">{details.clientName}</bdi> wants to connect to SET as <bdi>{details.email}</bdi>.</p>
        <p className="text-sm text-set-dim">Check the return address. The app chooses its own name.</p>
        <p dir="ltr" className="text-sm">{details.redirectUri}</p>
      </div>
      {spaces.length ? <>
        <div>
          <label htmlFor="grant-space" className="mb-2 block text-sm font-medium">Workspace</label>
          <select id="grant-space" className="set-input min-h-12 text-base" value={spaceId} disabled={!!busy}
            onChange={e => { setSpaceId(e.target.value); changeAccess('read'); }}>
            {!spaceId && <option value="">Choose a workspace</option>}
            {spaces.map(space => <option key={space.id} value={space.id}>{space.name} ({space.role})</option>)}
          </select>
        </div>
        <fieldset disabled={!!busy} className="min-w-0">
          <legend className="mb-2 text-sm font-medium">Access level</legend>
          <label className="flex min-h-11 cursor-pointer items-start gap-3 py-1.5">
            <input type="radio" name="access" className="mt-1 size-4 shrink-0 accent-set-accent" checked={access === 'read'} onChange={() => changeAccess('read')} />
            <span>Read only<span className="block text-sm text-set-dim">Search and read pages, databases, notebooks, tasks and activity.</span></span>
          </label>
          {allowReply && <label className="flex min-h-11 cursor-pointer items-start gap-3 py-1.5">
            <input type="radio" name="access" className="mt-1 size-4 shrink-0 accent-set-accent" checked={access === 'reply'} onChange={() => changeAccess('reply')} />
            <span>Read and reply<span className="block text-sm text-set-dim">Also accept, decline and answer assignments sent to this agent. No page edits or publishing.</span></span>
          </label>}
          {allowWrite && <label className="flex min-h-11 cursor-pointer items-start gap-3 py-1.5">
            <input type="radio" name="access" className="mt-1 size-4 shrink-0 accent-set-accent" checked={access === 'write'} onChange={() => changeAccess('write')} />
            <span>Read and write<span className="block text-sm text-set-dim">Also reply to assignments, edit or delete content, publish activities, create share links and use configured providers within your permissions.</span></span>
          </label>}
          {canRun && <label className="mt-2 flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border border-set-border bg-set-panel2/60 p-3">
            <input type="checkbox" className="mt-1 size-4 shrink-0 accent-set-accent" checked={background}
              aria-labelledby="consent-run" aria-describedby="consent-run-detail" onChange={e => setBackground(e.target.checked)}/>
            <span>
              <span id="consent-run" className="font-medium">Run in SET</span>
              <span id="consent-run-detail" className="mt-0.5 block text-sm text-set-dim">
                SET handles searches and learning tasks while this app is closed. The app can still read its assignments. Custom AI replies stay off.
              </span>
            </span>
          </label>}
          {allowDrafts && <label className="mt-2 flex min-h-11 cursor-pointer items-start gap-3 border-t border-set-border pt-3">
            <input type="checkbox" className="mt-1 size-4 shrink-0 accent-set-accent" checked={drafts}
              onChange={e => setDrafts(e.target.checked)} />
            <span>Include my private drafts and study notes
              <span className="block text-sm text-set-dim">
                Includes page and course drafts, personal study notes, saved uploads and any Google files, messages or events copied into drafts here.
                {access === 'write' && ' It can also edit or discard drafts, send text to the workspace AI provider and publish new pages.'}
              </span>
            </span>
          </label>}
        </fieldset>
      </> : <p role="status">You need access to a workspace with MCP enabled. Ask the owner for access, then reconnect.</p>}
      {error && <p role="alert" className="text-sm text-set-err">{error}{stale &&
        <button type="button" className="ml-2 min-h-11 underline" onClick={() => window.location.reload()}>Reload access</button>}
      </p>}
      <div className="flex gap-3">
        <button className="set-btn min-h-12 px-5" disabled={!!busy} onClick={() => decide('deny')}>
          {busy === 'deny' ? 'Denying…' : 'Deny'}
        </button>
        <button className="set-btn-primary min-h-12 flex-1" disabled={!!busy || stale || !current} onClick={() => decide('approve')}>
          {busy === 'approve' ? 'Connecting…' : 'Approve access'}
        </button>
      </div>
      <p className="text-sm text-set-dim">Disconnect in Connections → My access. The app may keep data it already received.</p>
    </div>
  </AuthFrame>;
}
