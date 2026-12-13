import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api, getToken } from '../lib/api';
import { AuthFrame } from './PublicEntry';

/** Redeem an emailed workspace invite. Requires being signed in as the invited email. */
export default function Join() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const navigate = useNavigate();
  const [state, setState] = useState<'working' | 'done' | 'error' | 'missing'>('working');
  const [error, setError] = useState('');
  const [spaceName, setSpaceName] = useState('');
  const started = useRef(false);
  // Private preview: /login renders the public self-host page, so the sign-in
  // handoff goes to the unlinked private route. Resolved before any navigation
  // (both effects wait on this promise) so Join never lands on the wrong page.
  const loginPathRef = useRef<Promise<string>>(Promise.resolve('/login'));
  useEffect(() => {
    loginPathRef.current = api.get('/meta')
      .then((r) => (r.privatePreview ? '/private/login' : '/login'))
      .catch(() => '/login');
  }, []);

  useEffect(() => {
    if (!token) {
      setState('missing');
      return;
    }
    if (!getToken()) {
      // stash the invite so Login can route back here after auth
      sessionStorage.setItem('set_join_token', token);
      void loginPathRef.current.then((path) => navigate(path));
      return;
    }
    if (started.current) return;
    started.current = true;
    (async () => {
      try {
        const res = await api.post('/spaces/join', { token });
        setSpaceName(res.spaceName ?? 'your workspace');
        setState('done');
        setTimeout(() => navigate(`/app/space/${res.spaceId}`), 1400);
      } catch (e: any) {
        setError(e.message);
        setState('error');
      }
    })();
  }, [token, navigate]);

  const title = {
    working: 'Accepting your invite…',
    done: 'Welcome aboard!',
    missing: 'Missing invite token',
    error: 'Invite not accepted',
  }[state];

  return (
    <AuthFrame>
      <div className="text-center" aria-live="polite">
        <h1 className="set-display mb-4 text-balance text-[2.5rem]">{title}</h1>
        {state === 'working' && <p className="text-set-dim">Checking the invite link.</p>}
        {state === 'done' && <p className="break-words text-set-dim">
          You’ve joined <strong className="text-set-text">{spaceName}</strong>. Opening your workspace…
        </p>}
        {(state === 'error' || state === 'missing') && <>
          <p className="break-words leading-relaxed text-set-dim">
            {state === 'missing' ? 'Open the invite link from your email, or ask the workspace owner to resend it.' : error}
          </p>
          <GoToSignIn />
        </>}
      </div>
    </AuthFrame>
  );
}

function GoToSignIn() {
  const [path, setPath] = useState('/login');
  useEffect(() => {
    api.get('/meta').then((r) => { if (r.privatePreview) setPath('/private/login'); }).catch(() => {});
  }, []);
  return <a href={path} className="set-btn mt-7 inline-flex min-h-11 items-center px-5">Go to sign in</a>;
}
