import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { AlertCircle, BookOpen, KeyRound } from 'lucide-react';
import { api, ApiError, setToken } from '../lib/api';
import { consentRequest } from '../lib/mcpUrl';
import { useApp } from '../stores/app';
import { AuthFrame, PasswordField, TwoWayChoice } from './PublicEntry';
import SelfHost from './SelfHost';

const pendingConsent = 'set_oidc_mcp';

export default function Login() {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [invalid, setInvalid] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [sso, setSso] = useState<{ enabled: boolean; name: string } | null>(null);
  const [preview, setPreview] = useState<boolean | null>(null);
  const [registration, setRegistration] = useState<boolean | null>(null);
  const [cloud, setCloud] = useState(false);
  const [checkEmail, setCheckEmail] = useState(false);
  const [params, setParams] = useSearchParams();
  const request = consentRequest(params.get('mcp'));
  const navigate = useNavigate();
  const location = useLocation();

  // SSO callback handoff: /login?set_token=<jwt> from the OIDC redirect
  useEffect(() => {
    const token = params.get('set_token');
    if (token) {
      setToken(token);
      params.delete('set_token');
      const id = consentRequest(sessionStorage.getItem(pendingConsent));
      sessionStorage.removeItem(pendingConsent);
      navigate(id ? '/oauth/consent?request=' + id : '/app', { replace: true });
      return;
    }
    const ssoError = params.get('sso_error');
    if (ssoError) {
      const id = consentRequest(sessionStorage.getItem(pendingConsent));
      sessionStorage.removeItem(pendingConsent);
      if (id) params.set('mcp', id);
      setError(`Single sign-on failed (${ssoError}) — try again or use email/password.`);
      params.delete('sso_error');
      setParams(params, { replace: true });
    }
  }, [params, setParams, navigate]);

  useEffect(() => {
    api.get('/meta').then((r) => {
      setSso(r.sso);
      setRegistration(r.registrationOpen === true);
      setCloud(r.deployment?.edition === 'cloud');
      setPreview(!!r.privatePreview);
      if (r.privatePreview || !r.registrationOpen) setMode('login');
      else if (r.deployment?.edition === 'cloud' && params.get('signup') === '1') setMode('register');
    }).catch(() => setPreview(false));
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError('');
    setInvalid(undefined);
    const address = email.trim();
    if (mode === 'register' && !address.split('@')[1]?.includes('.')) {
      setInvalid('email');
      setError('Include the full domain after @, like name@company.com.');
      document.getElementById('email')?.focus();
      return;
    }
    setBusy(true);
    try {
      const res = mode === 'login'
        ? await api.post('/auth/login', { email: address, password })
        : await api.post('/auth/register', { email: address, name: name.trim() || undefined, ...(!cloud && { password }) });
      if (res.checkEmail) {
        setEmail(address);
        setCheckEmail(true);
        setBusy(false);
        setPassword('');
        return;
      }
      setToken(res.token);
      useApp.setState({ user: res.user });
      if (request) {
        navigate('/oauth/consent?request=' + request, { replace: true });
        return;
      }
      // return to a pending workspace invite if Login was reached from /join
      const pendingJoin = sessionStorage.getItem('set_join_token');
      if (pendingJoin) {
        sessionStorage.removeItem('set_join_token');
        navigate(`/join?token=${encodeURIComponent(pendingJoin)}`);
      } else {
        navigate('/app');
      }
    } catch (err: any) {
      if (mode === 'register' && err instanceof ApiError && err.field && ['email', 'name', 'password'].includes(err.field)) {
        setInvalid(err.field);
        document.getElementById(err.field)?.focus();
      }
      setError(err.message);
      setBusy(false);
    }
  };

  if (preview === null) return <AuthFrame><p role="status" className="text-center text-sm text-set-dim">Loading sign-in options…</p></AuthFrame>;
  if (preview && location.pathname !== '/private/login') return <SelfHost />;
  if (checkEmail) return (
    <AuthFrame>
      <h1 className="set-display mb-5 text-center text-[2.5rem]">Check your email</h1>
      <p role="status" className="break-words leading-relaxed">For a new account, open the link sent to <strong>{email}</strong> to choose a password. Then come back to sign in.</p>
      <p className="my-5 text-sm leading-relaxed text-set-dim">Already registered? Sign in or use <Link className="text-set-text underline" to="/reset">Forgot password</Link> to get a new link.</p>
      <button className="set-btn min-h-12 w-full" onClick={() => { setMode('login'); setCheckEmail(false); }}>Back to sign in</button>
    </AuthFrame>
  );

  const login = mode === 'login';
  const status = login ? (busy ? 'Signing in…' : 'Sign in')
    : cloud ? (busy ? 'Sending setup link…' : 'Email me a setup link')
    : (busy ? 'Creating account…' : 'Create account');
  return (
    <AuthFrame stableTop>
      <h1 className="set-display mb-7 text-balance text-center text-[clamp(2.25rem,11vw,2.65rem)]">{preview ? 'Private tester sign in' : cloud ? 'Welcome to SET Cloud' : 'Welcome to SET Community'}</h1>
      {params.get('changed') === '1' && <p role="status" className="mb-5 text-center text-sm text-set-ok">Password saved. Sign in with your new password.</p>}
      {request && <p className="mb-5 text-center text-sm text-set-dim">Sign in to review an MCP access request. You can approve or deny it next.</p>}
      <form onSubmit={submit} className="space-y-5" aria-busy={busy}
        onChange={() => { setInvalid(undefined); setError(''); }}>
        {!preview && registration && <div className="pb-1 text-sm">
          <TwoWayChoice label="Account access" options={['Sign in', 'Create account']} second={!login} disabled={busy}
            onSelect={register => { setMode(register ? 'register' : 'login'); setInvalid(undefined); setError(''); }} />
        </div>}
        {!preview && registration === false && <p className="text-sm text-set-dim">Registration is closed. Sign in with an existing account.</p>}
        {registration === null && <p role="status" className="text-sm text-set-dim">Couldn’t check registration options. <button type="button" className="underline" onClick={() => window.location.reload()}>Try again</button></p>}
        {!login && cloud && <p className="text-sm text-set-dim">SET Cloud requires a paid plan. If you’ve been invited, the workspace owner handles billing.</p>}
        {!login && <div>
          <label htmlFor="name" className="mb-2 block text-sm font-medium">
            Your name <span className="font-normal text-set-dim">(optional)</span>
          </label>
          <input id="name" name="name" className="set-input min-h-12 text-base" autoComplete="name" maxLength={120}
            aria-invalid={invalid === 'name'} aria-describedby={invalid === 'name' ? 'account-error' : undefined}
            value={name} onChange={event => setName(event.target.value)} />
        </div>}
        <div>
          <label htmlFor="email" className="mb-2 block text-sm font-medium">Email</label>
          <input id="email" name="email" className="set-input min-h-12 text-base" type="email" required autoComplete="email"
            aria-invalid={invalid === 'email'} aria-describedby={invalid === 'email' ? 'account-error' : !login && cloud ? 'signup-info' : undefined}
            autoCapitalize="none" spellCheck={false}
            value={email} onChange={event => setEmail(event.target.value)} />
        </div>
        {login || !cloud ? <PasswordField key={mode} current={login} value={password} onChange={setPassword} />
          : <p id="signup-info" className="text-sm text-set-dim">Custom domains are welcome. You’ll choose your password through a link sent to this address.</p>}
        {error && <div id="account-error" role="alert" className="flex items-start gap-2 text-sm text-set-err">
          <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden />
          <span className="min-w-0 break-words">{error}</span>
        </div>}
        <button type="submit" className="set-btn-primary min-h-12 w-full text-[.9375rem]" disabled={busy}>
          <span aria-live="polite">{status}</span>
        </button>
        {sso?.enabled && <>
          <div className="flex items-center gap-3 text-sm text-set-dim" aria-hidden>
            <span className="h-px flex-1 bg-set-border" /> or <span className="h-px flex-1 bg-set-border" />
          </div>
          <a href="/api/auth/oidc/login" className="set-btn flex min-h-12 items-center justify-center gap-2"
            onClick={() => request ? sessionStorage.setItem(pendingConsent, request) : sessionStorage.removeItem(pendingConsent)}>
            <KeyRound size={16} aria-hidden className="shrink-0" />
            <span className="min-w-0 break-words">Continue with {sso.name}</span>
          </a>
        </>}
      </form>
      <div className="mt-6 flex justify-center">
        <Link to="/docs" className="inline-flex min-h-11 items-center gap-2 text-sm text-set-dim hover:text-set-text">
          <BookOpen size={16} aria-hidden /> New to SET? Read the docs
        </Link>
      </div>
    </AuthFrame>
  );
}
