import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Outlet, Navigate, useLocation, useMatch } from 'react-router-dom';
import { useApp } from './stores/app';
import { ACCESS_REQUIRED, api, bindWorkspaceLogin, getToken, loginChanged } from './lib/api';
import { WorkspaceAccess } from './components/CloudSubscription';
import { workspaceLink } from './lib/workspaceLink';

export default function App() {
  const location = useLocation();
  const route = useMatch('/app/space/:spaceId/*')?.params;
  const enterprise = useMatch('/enterprise');
  const routeId = route?.spaceId;
  const initialId = useRef(routeId);
  const spaces = useApp(s => s.spaces);
  const user = useApp(s => s.user);
  const currentId = useApp(s => s.currentSpaceId);
  const loadSpaces = useApp(s => s.loadSpaces);
  const [boot, setBoot] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [login] = useState(getToken);
  const [interrupted, interrupt] = useState(false);
  const space = spaces.find(s => s.id === (routeId ?? currentId));

  useLayoutEffect(() => {
    if (!login) return;
    bindWorkspaceLogin(login);
    const recheck = () => {
      if (!loginChanged()) return;
      const { ws } = useApp.getState();
      if (ws) { ws.onclose = null; ws.close(); }
      useApp.setState({ ws: null });
      interrupt(true);
    };
    recheck();
    window.addEventListener('storage', recheck);
    window.addEventListener('pageshow', recheck);
    document.addEventListener('visibilitychange', recheck);
    return () => {
      window.removeEventListener('storage', recheck);
      window.removeEventListener('pageshow', recheck);
      document.removeEventListener('visibilitychange', recheck);
    };
  }, [login]);

  useEffect(() => {
    if (!getToken()) return;
    let stopped = false;
    const onAccessRequired = (event: Event) => {
      const state = useApp.getState();
      const id = (event as CustomEvent<string>).detail ?? state.currentSpaceId;
      const denied = state.spaces.find(s => s.id === id);
      if (!denied?.cloud?.active) return;
      state.updateSubscription(denied.id, { ...denied.cloud, active: false, status: 'checking', checkoutEnabled: false });
    };
    window.addEventListener(ACCESS_REQUIRED, onAccessRequired);
    (async () => {
      try {
        const { user } = await api.get('/auth/me');
        if (stopped) return;
        useApp.setState({ user });
        await loadSpaces(initialId.current);
        if (!stopped) setBoot('ready');
      } catch {
        if (!stopped) setBoot('failed');
      }
    })();
    return () => {
      stopped = true;
      window.removeEventListener(ACCESS_REQUIRED, onAccessRequired);
    };
  }, [loadSpaces]);

  const switching = space?.cloud && space.id !== currentId;
  useEffect(() => {
    if (boot === 'ready' && switching && space) useApp.getState().setCurrentSpace(space.id);
  }, [boot, switching, space]);

  if (interrupted || loginChanged()) return <main className="mx-auto flex min-h-screen max-w-md flex-col items-start justify-center gap-4 p-6">
    <h1 className="set-display text-3xl">Your sign-in changed</h1>
    <p role="alert">This tab stopped syncing. Sign back in with the original account to recover local drafts.</p>
    <a href="/app" className="set-btn-primary min-h-11">Reopen SET</a>
  </main>;
  if (!getToken()) return <Navigate to="/login" replace state={{
    workspace: workspaceLink(location.pathname + location.search + location.hash),
  }} />;
  if (boot === 'failed') return <main className="min-h-screen flex flex-col items-center justify-center gap-4 p-5">
    <p role="alert">Couldn’t load your workspaces. Check your connection and try again.</p>
    <button className="set-btn" onClick={() => window.location.reload()}>Try again</button>
    <button className="set-btn-ghost" onClick={useApp.getState().logout}>Sign out</button>
  </main>;
  if (boot === 'loading' || switching) return <div role="status" className="h-screen flex items-center justify-center text-set-dim">Loading SET…</div>;
  if (enterprise) return user?.enterpriseOperator ? <Outlet /> : <Navigate to="/app" replace />;
  if (user?.enterpriseOperator && !routeId && !spaces.some(s => s.cloud?.active)) return <Navigate to="/enterprise" replace />;
  if ((routeId && !space) || (user?.companyAddress && !spaces.length)) return <main className="mx-auto flex min-h-screen max-w-lg flex-col items-center justify-center gap-4 p-5 text-center">
    <h1 className="set-display text-3xl">Workspace unavailable</h1>
    <p>This account can’t open the workspace in that link. Check which account you used or ask the workspace owner for access.</p>
    {!!spaces.length && <a className="set-btn-primary inline-flex min-h-11 items-center" href="/app">Open my workspace</a>}
    <button type="button" className="set-btn-ghost min-h-11" onClick={useApp.getState().logout}>Sign out</button>
  </main>;
  if (space?.cloud && !space.cloud.active) {
    if (!routeId) return <Navigate to={`/app/space/${space.id}`} replace />;
    return <WorkspaceAccess key={space.id} space={space} cloud={space.cloud} />;
  }
  // Bookmarks for the self-hosted research service cannot start a Cloud run.
  if (space?.cloud && route?.['*']?.split('/')[0] === 'research') {
    return <Navigate to={`/app/space/${space.id}/notebooks`} replace />;
  }
  return <Outlet />;
}
