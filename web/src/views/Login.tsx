import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { AlertCircle, BookOpen, KeyRound } from 'lucide-react';
import { api, ApiError, setToken } from '../lib/api';
import { consentRequest } from '../lib/mcpUrl';
import { saveWorkspaceLink, savedWorkspaceLink, workspaceLink } from '../lib/workspaceLink';
import { useApp } from '../stores/app';
import { AuthFrame, PasswordField, TwoWayChoice } from './PublicEntry';
import SelfHost from './SelfHost';

const pendingConsent = 'set_oidc_mcp';

// Let the browser cache one immutable script while the member types. A failed
// modulepreload would poison the module map for this tab. Prefetch is optional
// and never evaluates workspace code or requests account data.
function prefetchWorkspace() {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (connection?.saveData || connection?.effectiveType?.endsWith('2g') || !navigator.onLine) return;
  const path = document.querySelector<HTMLMetaElement>('meta[name="set-workspace-script"]')?.content;
  if (!path || !/^\/assets\/[\w.-]+\.js$/.test(path) || document.querySelector('link[data-set-prefetch]')) return;
  const link = document.createElement('link');
  link.rel = 'prefetch';
  link.as = 'script';
  link.crossOrigin = 'anonymous';
  link.referrerPolicy = 'no-referrer';
  link.dataset.setPrefetch = '';
  link.href = location.origin + path;
  document.head.append(link);
}

export default function Login() {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [invalid, setInvalid] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [sso, setSso] = useState<{enabled:boolean; name:string; providers?:{id:string;name:string}[]} | null>(null);
  const exchanging=useRef(false);
  const [preview, setPreview] = useState<boolean | null>(null);
  const [registration, setRegistration] = useState<boolean | null>(null);
  const [cloud, setCloud] = useState(false);
  const [company, setCompany] = useState(false);
  const [checkEmail, setCheckEmail] = useState(false);
  const [params, setParams] = useSearchParams();
  const request = consentRequest(params.get('mcp'));
  const navigate = useNavigate();
  const location = useLocation();
  const destination = !request && (workspaceLink(location.state?.workspace) ??
    (params.get('resume') === 'workspace' ? savedWorkspaceLink() : null));

  const typing = mode === 'login' && !busy && !checkEmail && !request && !!email;
  useEffect(() => {
    if (!typing) return;
    // Skip instant password-manager submissions and cancelled sign-ins.
    const timer = window.setTimeout(prefetchWorkspace, 350);
    return () => window.clearTimeout(timer);
  }, [typing]);

  // The one-use handoff stays in an HTTP-only cookie. A pasted URL cannot
  // set a session or choose which identity the browser signs in as.
  useEffect(() => {
    if (params.get('oidc')==='complete') {
      if (exchanging.current) return;
      exchanging.current=true;
      setBusy(true);
      void fetch('/api/auth/oidc/finish',{method:'POST',headers:{'x-set-login':'oidc'}}).then(async response=>{
        if (!response.ok) throw Error();
        const {token}=await response.json();
        if (!token) throw Error();
        setToken(token);
        const id=consentRequest(sessionStorage.getItem(pendingConsent));
        sessionStorage.removeItem(pendingConsent);
        const link = savedWorkspaceLink();
        saveWorkspaceLink(null);
        window.location.replace(id ? '/oauth/consent?request=' + id : link ?? '/app');
      }).catch(()=>{
        setError('Sign-in expired. Try again.');
        setBusy(false);
        params.delete('oidc');
        setParams(params,{replace:true});
      });
      return;
    }
    const ssoError = params.get('sso_error');
    if (ssoError) {
      const id = consentRequest(sessionStorage.getItem(pendingConsent));
      sessionStorage.removeItem(pendingConsent);
      if (id) params.set('mcp', id);
      else if (savedWorkspaceLink()) params.set('resume', 'workspace');
      setError(ssoError==='link_required'
        ? 'This email already has a SET account. Sign in as usual, then link the provider in Settings → Account security.'
        : ssoError==='registration_closed' ? 'Registration is closed. Use an existing sign-in method.'
        : 'Single sign-on failed. Try again or use another sign-in method.');
      params.delete('sso_error');
      setParams(params, { replace: true });
    }
  }, [params, setParams, navigate]);

  useEffect(() => {
    api.get('/meta').then((r) => {
      setSso(r.sso);
      setRegistration(r.registrationOpen === true);
      setCloud(r.deployment?.edition === 'cloud');
      setCompany(r.companyAddress === true);
      setPreview(!!r.privatePreview);
      if (r.privatePreview || r.registrationOpen !== true) setMode('login');
      else if (params.get('signup') === '1') setMode('register');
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
      saveWorkspaceLink(null);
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
        navigate(destination || '/app', { replace: true });
      }
    } catch (err: any) {
      if (mode === 'register' && err instanceof ApiError && err.field && ['email', 'name', 'password'].includes(err.field)) {
        setInvalid(err.field);
        document.getElementById(err.field)?.focus();
      }
      const message = err instanceof ApiError && err.status < 500 && err.message;
      setError(message || (mode === 'login'
        ? 'Couldn’t sign in. Check your connection and try again.'
        : cloud ? 'Couldn’t confirm delivery. Check your inbox before requesting another link.'
        : 'Couldn’t confirm account creation. Check your connection, then try signing in.'));
      setBusy(false);
    }
  };

  if (preview === null) return <AuthFrame><p role="status" className="text-center text-sm text-set-dim">Loading sign-in options…</p></AuthFrame>;
  if (preview && location.pathname !== '/private/login') return <SelfHost />;
  if (checkEmail) return (
    <AuthFrame>
      <h1 className="set-display mb-5 text-center text-[2.5rem]">Check your email</h1>
      <p role="status" className="break-words leading-relaxed">Check <strong>{email}</strong> for a setup link. It expires in one hour.</p>
      <p className="my-5 text-sm leading-relaxed text-set-dim">No email? Check spam or <Link className="text-set-text underline" to="/reset" state={{ email }}>request a new link</Link>.</p>
      <button className="set-btn min-h-12 w-full" onClick={() => { setMode('login'); setCheckEmail(false); }}>Back to sign in</button>
    </AuthFrame>
  );

  const login = mode === 'login';
  const status = login ? (busy ? 'Signing in…' : 'Sign in')
    : cloud ? (busy ? 'Sending setup link…' : 'Email me a setup link')
    : (busy ? 'Creating account…' : 'Create account');
  return (
    <AuthFrame stableTop>
      <h1 className="set-display mb-7 text-balance text-center text-[clamp(2.25rem,11vw,2.65rem)]">{preview ? 'Private tester sign in' : registration === null ? 'Sign in' : cloud ? 'SET Cloud' : 'SET Community'}</h1>
      {params.get('changed') === '1' && <p role="status" className="mb-5 text-center text-sm text-set-ok">Password saved. Sign in with your new password.</p>}
      {request && <p className="mb-5 text-center text-sm text-set-dim">Sign in to review the app’s access request. You can approve or deny it.</p>}
      {destination && <p className="mb-5 text-center text-sm text-set-dim">Sign in to open your workspace link.</p>}
      <form onSubmit={submit} className="space-y-5" aria-busy={busy}
        onChange={() => { setInvalid(undefined); setError(''); }}>
        {!preview && registration && <div className="pb-1 text-sm">
          <TwoWayChoice label="Account access" options={['Sign in', 'Create account']} second={!login} disabled={busy}
            onSelect={register => { setMode(register ? 'register' : 'login'); setInvalid(undefined); setError(''); }} />
        </div>}
        {company && <p className="text-center text-sm text-set-dim [overflow-wrap:anywhere]">{window.location.hostname}</p>}
        {!company && !preview && registration === false && <p className="text-sm text-set-dim">Registration is closed. Use an existing account.</p>}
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
          : <p id="signup-info" className="text-sm text-set-dim">We’ll email a link to set your password. Custom domains are supported.</p>}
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
          {(sso.providers ?? [{id:'primary',name:sso.name}]).map(provider=><a key={provider.id}
            href={'/api/auth/oidc/login?provider='+provider.id} className="set-btn flex min-h-12 items-center justify-center gap-2"
            onClick={() => {
              saveWorkspaceLink(destination || null);
              if (request) sessionStorage.setItem(pendingConsent, request);
              else sessionStorage.removeItem(pendingConsent);
            }}>
            <KeyRound size={16} aria-hidden className="shrink-0" />
            <span className="min-w-0 break-words">Continue with {provider.name}</span>
          </a>)}
        </>}
      </form>
      <div className="mt-6 flex justify-center">
        <Link to="/docs" className="inline-flex min-h-11 items-center gap-2 text-sm text-set-dim hover:text-set-text">
          <BookOpen size={16} aria-hidden /> SET documentation
        </Link>
      </div>
    </AuthFrame>
  );
}
