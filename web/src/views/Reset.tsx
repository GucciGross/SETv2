import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { ConfirmPassword } from '../components/AccountSecurity';
import { api, ApiError, clearToken } from '../lib/api';
import { AuthFrame, PasswordField } from './PublicEntry';

/** Forgot / reset password flow (public). */
export default function Reset() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [token] = useState(() => params.get('token') ?? '');
  const [useCode, setUseCode] = useState(false);
  const [code, setCode] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, fail] = useState('');
  const [mail, setMail] = useState(true);
  const choosing = !!token || useCode;
  const { state } = useLocation();
  const [email, setEmail] = useState<string>(() => typeof state?.email === 'string' ? state.email : '');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [loginPath, setLoginPath] = useState('/login');

  // Private preview: /login renders the public self-host page, so sign-in
  // handoffs use the unlinked private route instead.
  useEffect(() => {
    if (token) window.history.replaceState(window.history.state, '', '/reset');
    api.get('/meta').then((r) => {
      if (r.resetEmail === false) setMail(false);
      if (r.privatePreview) setLoginPath('/private/login');
    }).catch(() => {});
  }, []);

  const requestReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setMsg('');
    fail('');
    try {
      await api.post('/auth/forgot', { email: email.trim() });
      setMsg('If that account exists, check your inbox and spam folder. The link expires in one hour. No email? Contact the server owner.');
    } catch (err) {
      fail(err instanceof ApiError && err.status < 500 && err.message ||
        'Couldn’t confirm delivery. Check your inbox before requesting another link.');
    }
    finally { setBusy(false); }
  };

  const doReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setMsg('');
    fail('');
    try {
      if (password !== confirm) return fail('The passwords don’t match.');
      await api.post('/auth/reset', { token: token || code.trim(), password });
      clearToken();
      // Navigation waits for the async meta probe: in private preview /login is
      // the public self-host page, so the sign-in route is /private/login.
      // Navigating before meta resolves lands fresh teammates on the wrong page.
      await api.get('/meta')
        .then((r) => (r.privatePreview ? '/private/login' : '/login'))
        .then((path) => navigate(path + '?changed=1', { replace: true }))
        .catch(() => navigate('/login?changed=1', { replace: true }));
    } catch (err) {
      fail(err instanceof ApiError && err.status < 500 && err.message ||
        'Couldn’t confirm the change. Try signing in with the new password. If that fails, request a new link or use a recovery code.');
    } finally {
      setBusy(false);
    }
  };

  const status = busy ? (choosing ? 'Saving password…' : 'Sending…') : (choosing ? 'Set password' : 'Send reset link');
  return (
    <AuthFrame>
      <h1 className="set-display mb-7 text-balance text-center text-[2.5rem]">{choosing ? 'Choose a new password' : 'Reset your password'}</h1>
      {!choosing && !mail && <p role="status" className="text-sm leading-relaxed">This server has no reset email. Use a saved recovery code or contact the server owner.</p>}
      {(choosing || mail) && <form onSubmit={choosing ? doReset : requestReset} className="space-y-5" aria-busy={busy} onChange={() => { fail(''); setMsg(''); }}>
        {choosing ? <>
          {useCode && <label className="block text-sm font-medium">Recovery code
            <input className="set-input mt-2 min-h-12 text-base" required type="password" autoComplete="one-time-code"
              value={code} onChange={e => setCode(e.target.value)} />
          </label>}
          <PasswordField reset value={password} onChange={setPassword} />
          <ConfirmPassword value={confirm} onChange={setConfirm} />
          <p className="text-sm text-set-dim">Saving signs you out everywhere and cancels other reset links and recovery codes.</p>
        </> : (
          <div>
            <label htmlFor="email" className="mb-2 block text-sm font-medium">Account email</label>
            <input id="email" name="email" className="set-input min-h-12 text-base" type="email" autoComplete="email"
              value={email} onChange={e => setEmail(e.target.value)} required />
          </div>
        )}
        {msg && <p role="status" className="text-sm leading-relaxed text-set-dim">{msg}</p>}
        {error && <p role="alert" className="text-sm text-set-err">{error}</p>}
        <button type="submit" className="set-btn-primary min-h-12 w-full text-[.9375rem]" disabled={busy}>
          <span aria-live="polite">{status}</span>
        </button>
      </form>}
      {token ? <a href="/reset" className="mt-3 block py-3 text-center text-sm underline">Request another link</a>
        : <button type="button" className="mt-3 min-h-11 w-full text-sm underline" disabled={busy}
          onClick={() => { setUseCode(!useCode); fail(''); setMsg(''); setPassword(''); setConfirm(''); setCode(''); }}>
          {useCode ? 'Back to reset options' : 'Use a recovery code'}
        </button>}
      <div className="mt-6 flex justify-center">
        <Link to={loginPath} className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-set-dim hover:text-set-text">
          <ArrowLeft size={16} aria-hidden /> Back to sign in
        </Link>
      </div>
    </AuthFrame>
  );
}
