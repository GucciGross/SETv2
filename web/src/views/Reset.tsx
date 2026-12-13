import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { api } from '../lib/api';
import { AuthFrame, PasswordField } from './PublicEntry';

/** Forgot / reset password flow (public). */
export default function Reset() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const token = params.get('token') ?? '';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [loginPath, setLoginPath] = useState('/login');

  // Private preview: /login renders the public self-host page, so sign-in
  // handoffs use the unlinked private route instead.
  useEffect(() => {
    api.get('/meta').then((r) => {
      if (r.privatePreview) setLoginPath('/private/login');
    }).catch(() => {});
  }, []);

  const requestReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setMsg('');
    await api.post('/auth/forgot', { email }).catch(() => {});
    setMsg('If that account exists, check your email for a reset link. If it doesn’t arrive, contact the server owner.');
    setBusy(false);
  };

  const doReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setMsg('');
    try {
      await api.post('/auth/reset', { token, password });
      // Navigation waits for the async meta probe: in private preview /login is
      // the public self-host page, so the sign-in route is /private/login.
      // Navigating before meta resolves lands fresh teammates on the wrong page.
      await api.get('/meta')
        .then((r) => (r.privatePreview ? '/private/login' : '/login'))
        .then((path) => navigate(path))
        .catch(() => navigate('/login'));
    } catch (err: any) {
      setMsg(err.message);
    } finally {
      setBusy(false);
    }
  };

  const status = busy ? (token ? 'Saving password…' : 'Sending…') : (token ? 'Set password' : 'Send reset link');
  return (
    <AuthFrame>
      <h1 className="set-display mb-7 text-balance text-center text-[2.5rem]">{token ? 'Choose a new password' : 'Reset your password'}</h1>
      <form onSubmit={token ? doReset : requestReset} className="space-y-5" aria-busy={busy}>
        {token ? (
          <PasswordField reset value={password} onChange={setPassword} />
        ) : (
          <div>
            <label htmlFor="email" className="mb-2 block text-sm font-medium">Your account email</label>
            <input id="email" name="email" className="set-input min-h-12 text-base" type="email" autoComplete="email"
              value={email} onChange={e => setEmail(e.target.value)} required />
          </div>
        )}
        {msg && <p role={token ? 'alert' : 'status'} className={'break-words text-sm leading-relaxed ' + (token ? 'text-set-err' : 'text-set-dim')}>{msg}</p>}
        <button type="submit" className="set-btn-primary min-h-12 w-full text-[.9375rem]" disabled={busy}>
          <span aria-live="polite">{status}</span>
        </button>
      </form>
      <div className="mt-6 flex justify-center">
        <Link to={loginPath} className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-set-dim hover:text-set-text">
          <ArrowLeft size={16} aria-hidden /> Back to sign in
        </Link>
      </div>
    </AuthFrame>
  );
}
