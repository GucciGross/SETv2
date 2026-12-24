import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, clearToken } from '../lib/api';
import { useApp } from '../stores/app';
import { PasswordField } from '../views/PublicEntry';
import { SignInMethods } from './SignInMethods';

const actions = {
  password: ['Change password', 'Changing your password signs you out of all SET sessions and cancels unused reset links and recovery codes.'],
  code: ['Create recovery code', 'Save the code offline to reset your password without email. It works once within one year and replaces your old code.'],
  revoke: ['Revoke recovery code', 'Your saved recovery code will stop working immediately.'],
  logout: ['Sign out everywhere', 'End all SET sign-ins, including this one. Connected apps have separate access controls.'],
};

export function ConfirmPassword({ value, onChange }: { value: string; onChange: (s: string) => void }) {
  return <label className="block text-sm font-medium">Confirm new password
    <input className="set-input mt-2 min-h-12 text-base" required type="password" autoComplete="new-password"
      value={value} onChange={e => onChange(e.target.value)} maxLength={200} />
  </label>;
}

export default function AccountSecurity() {
  const user = useApp(s => s.user);
  const [action, choose] = useState<keyof typeof actions>('password');
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [code, setCode] = useState('');
  const [error, fail] = useState('');
  const [message, report] = useState('');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(false);
  useEffect(() => { api.get('/meta').then(r => setPreview(!!r.privatePreview)).catch(() => {}); }, []);
  const clear = () => { setCurrent(''); setPassword(''); setConfirm(''); fail(''); report(''); setCode(''); };
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (action === 'password' && confirm !== password) return fail('The passwords don’t match.');
    fail(''); report(''); setBusy(true);
    try {
      const result = await api.post('/auth/security', {
        action, currentPassword: current, ...(action === 'password' ? { password } : {}),
      });
      clear();
      if (action === 'code') setCode(result.code);
      else if (action === 'revoke') report('Recovery code revoked.');
      else {
        clearToken();
        window.location.replace((preview ? '/private/login' : '/login') + (action === 'password' ? '?changed=1' : ''));
      }
    } catch (err: any) { fail(err.message); }
    finally { setBusy(false); }
  }
  return <><SignInMethods/><form className="max-w-xl text-sm" onSubmit={submit}>
    <p className="mb-5 leading-relaxed text-set-dim">These settings apply to <strong className="text-set-text">{user?.email}</strong> across all workspaces. For single sign-on, manage your provider password with your organization.</p>
    <fieldset disabled={busy} className="min-w-0 space-y-5">
      <label className="block font-medium">Account action
        <select className="set-input mt-2 min-h-11" value={action} onChange={e => {
          clear(); choose(e.target.value as keyof typeof actions);
        }}>
          {Object.entries(actions).map(([id, [name]]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>
      <p className="leading-relaxed text-set-dim">{actions[action][1]}</p>
      <label className="block font-medium">Current password
        <input className="set-input mt-2 min-h-12 text-base" type="password" autoComplete="current-password" required
          value={current} onChange={e => setCurrent(e.target.value)} />
      </label>
      {action === 'password' && <>
        <PasswordField reset value={password} onChange={setPassword} />
        <ConfirmPassword value={confirm} onChange={setConfirm} />
      </>}
      {error && <p role="alert" className="text-set-err">{error}</p>}
      {message && <p role="status">{message}</p>}
      {code && <div role="status" className="set-card space-y-3 p-4">
        <strong>Save this code now. It won’t be shown again.</strong>
        <code className="block select-all break-all text-base">{code}</code>
        <button type="button" className="set-btn" onClick={() => setCode('')}>I saved my code</button>
      </div>}
      <div className="flex flex-wrap items-center gap-4">
        <button disabled={!!code} className="set-btn-primary min-h-11">{busy ? 'Saving…' : actions[action][0]}</button>
        <Link to="/reset" className="py-3 underline underline-offset-4">Reset password</Link>
      </div>
    </fieldset>
  </form></>;
}
