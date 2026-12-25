import { useState } from 'react';
import { Copy, Scissors } from 'lucide-react';
import { api } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';
import { useApp } from '../stores/app';
import { confirmDialog } from './Confirm';

type Token = {
  id: string; name: string; created_at: string; last_used_at?: string;
  spaceId?: string | null; revoked_at?: string; token_prefix?: string;
};

type Created = Token & { token?: string; plaintext?: string };
type Props = {
  spaceId: string; kind: 'clipper' | 'companion'; canCreate: boolean; refresh?: () => void;
};

export default function DeviceTokens({ spaceId, kind, canCreate, refresh }: Props) {
  const spaces = useApp(s => s.spaces);
  const target = spaces.find(s => s.id === spaceId);
  const clip = kind === 'clipper';
  const url = clip ? '/users/clip-tokens' : '/spaces/' + spaceId + '/companion/tokens';
  const list = useApiResource<{ tokens: Token[] }>(url);
  const [fresh, setFresh] = useState<{ id: string; value: string }>();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const pairing = clip ? 'clip token' : 'pairing token';
  const fallback = clip ? 'Browser bookmark' : 'Companion';
  const items = list.data?.tokens ?? [];
  const active = items.filter(t => !t.revoked_at);
  const archived = items.filter(t => t.revoked_at);

  async function create() {
    if (busy || fresh || !canCreate || !list.data || list.error) return;
    setBusy(true);
    setFailed(false);
    setMessage('');
    try {
      const { token } = await api.post<{ token: Created }>(url, {
        name: name.trim() || fallback, ...(clip ? { spaceId } : {}),
      });
      const value = clip ? token.plaintext : token.token;
      if (!value || !token.id || (clip && token.spaceId !== spaceId)) throw Error();
      setFresh({ id: token.id, value });
      setName('');
      list.reload();
      refresh?.();
    } catch {
      setFailed(true);
      setMessage('Couldn’t confirm token creation. Check the list before creating another.');
      list.reload();
    } finally { setBusy(false); }
  }
  async function revoke(t: Token) {
    if (busy || !await confirmDialog({
      title: 'Revoke ' + t.name + '?',
      body: clip ? 'Bookmarks and apps using this token will stop saving clips.' :
        'The companion using this token will lose access to the workspace.',
      confirmLabel: 'Revoke token', danger: true,
    })) return;
    setBusy(true);
    setFailed(false);
    setMessage('');
    try {
      await api.del((clip ? url : '/companion/tokens') + '/' + t.id);
      if (fresh?.id === t.id) setFresh(undefined);
      setMessage('Revoked ' + t.name + '.');
      list.update(data => ({ tokens: data.tokens.filter(item => item.id !== t.id) }));
      list.reload();
      refresh?.();
    } catch {
      setFailed(true);
      setMessage('Couldn’t confirm revocation. Check the list and try again.');
      list.reload();
    } finally { setBusy(false); }
  }

  return <section aria-label={clip ? 'Web clipper' : 'Pairing tokens'} className="set-card space-y-3 p-4 text-sm [overflow-wrap:anywhere]">
    <h3 className="font-semibold">{clip ? 'Web clipper' : 'Pairing tokens'}</h3>
    {clip && (canCreate ? <p>
      Save your selection or page text (up to 200,000 characters), title and URL to <strong>{target?.name} → Clips</strong>.
      Only use the bookmark on sites you trust.
    </p> : <p>Ask a workspace owner for permission to save clips here.</p>)}
    {list.loading && !list.data && <p role="status">Loading tokens…</p>}
    {list.error && <p role="alert" className="flex flex-wrap items-center gap-2">
      {list.data ? 'Couldn’t refresh tokens. Showing the last list.' : 'Couldn’t load tokens.'}
      <button type="button" className="set-btn min-h-11" onClick={list.reload}>Try again</button>
    </p>}
    {canCreate && list.data && !fresh && <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
      event.preventDefault();
      void create();
    }}>
      <label className="min-w-0 flex-1 basis-52">{clip ? 'Token name' : 'Device name'}
        <input value={name} placeholder={fallback} maxLength={60} disabled={busy} className="set-input mt-1 min-h-11 w-full"
          onChange={e => setName(e.target.value)} />
      </label>
      <button disabled={busy || list.loading || !!list.error} className="set-btn-primary min-h-11">
        {clip ? 'Create clip token' : 'Create token'}
      </button>
    </form>}
    {message && <p role={failed ? 'alert' : 'status'}>{message}</p>}
    {fresh && <OneTimeToken value={fresh.value} label={pairing} close={() => setFresh(undefined)}
      bookmark={clip ? { spaceId, name: target?.name ?? '' } : undefined} />}
    {!!active.length && <ul className="divide-y divide-set-border border-t border-set-border">
      {active.map(t => <li key={t.id} className="flex flex-wrap items-center justify-between gap-x-3 py-2">
        <div className="min-w-0 flex-1 basis-40">
          <span className="font-medium">{t.name}</span>{t.token_prefix && <code className="ml-2 text-xs">{t.token_prefix}…</code>}
          {clip && <p className="text-set-dim">{t.spaceId ? spaces.find(s => s.id === t.spaceId)?.name ?? 'Other workspace'
            : 'Any workspace with clip access'}</p>}
          <p className="text-xs text-set-dim">Created {new Date(t.created_at).toLocaleString()} · {t.last_used_at
            ? 'Last used ' + new Date(t.last_used_at).toLocaleString() : 'Never used'}</p>
        </div>
        <button type="button" aria-label={'Revoke ' + t.name} className="set-btn-ghost min-h-11 text-set-err"
          disabled={busy} onClick={() => revoke(t)}>Revoke</button>
      </li>)}
    </ul>}
    {clip && active.some(t => !t.spaceId) && <p className="text-set-dim">
      Older bookmarks can send clips to your first available workspace. Replace the bookmark and revoke its old token to limit it to one workspace.
    </p>}
    {!list.error && list.data && !active.length && !fresh && <p className="text-set-dim">No active tokens.</p>}
    {!!archived.length && <details>
      <summary className="w-fit cursor-pointer py-2">Revoked tokens ({archived.length})</summary>
      {archived.map(t => <p className="mt-1 text-set-dim" key={t.id}>{t.name} · {new Date(t.revoked_at!).toLocaleString()}</p>)}
    </details>}
  </section>;
}

function OneTimeToken({ value, label, close, bookmark }: {
  value: string; label: string; close: () => void; bookmark?: { spaceId: string; name: string };
}) {
  const [state, setState] = useState<'idle' | 'copy' | 'manual'>('idle');
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setState('copy');
    } catch { setState('manual'); }
  }
  return <div className="space-y-2">
    <p role="status">Save this {label} now. SET shows it only once. Keep it private.</p>
    {bookmark && <div>
      <p>The bookmark contains your token. Drag it to your bookmarks bar.</p>
      <a href={clipperBookmarklet(window.location.origin, value, bookmark.spaceId)} draggable
        onClick={event => event.preventDefault()} title="Drag to your bookmarks bar"
        className="set-btn-primary my-2 inline-flex min-h-11 max-w-full items-center gap-2 no-underline">
        <Scissors size={15} aria-hidden /> Clip to SET · {bookmark.name}
      </a>
    </div>}
    <div className="flex flex-wrap items-center gap-2">
      <input readOnly value={value} className="set-input min-h-11 min-w-0 flex-1 basis-52 font-mono text-xs"
        aria-label={'New ' + label} onFocus={event => event.currentTarget.select()} />
      <button type="button" className="set-btn inline-flex min-h-11 items-center gap-2" onClick={copy}>
        <Copy size={14} aria-hidden /> <span aria-live="polite">{state === 'copy' ? 'Copied' : 'Copy token'}</span>
      </button>
      <button type="button" className="set-btn-ghost min-h-11" onClick={close}>Hide token</button>
    </div>
    {state === 'manual' && <p role="alert">Clipboard access is blocked. Select the token and copy it manually.</p>}
  </div>;
}

/** Bookmarklet source — keeps the token inline so it works from any page. */
function clipperBookmarklet(origin: string, token: string, spaceId: string) {
  const code = `(function(){var s=String(window.getSelection()).trim();var t=s||document.body.innerText;if(!t||!t.trim()){alert('Nothing to clip on this page.');return;}fetch('${origin}/api/clip',{method:'POST',headers:{'content-type':'application/json','authorization':'Bearer ${token}'},body:JSON.stringify({spaceId:${JSON.stringify(spaceId)},url:location.href,title:document.title.slice(0,500),text:t.slice(0,200000)})}).then(function(r){return r.json().then(function(j){return r.ok&&j.ok?'Saved to Clips.':r.status===401?'Clip token revoked or invalid. Replace the bookmark in SET.':r.status===403?'Check your permission to save clips in this workspace.':r.status===429?'Too many clips. Try again in a minute.':'Could not save the clip. Check SET and try again.'})}).then(function(message){alert(message)}).catch(function(){alert('Could not reach SET. Check the connection and try again.')});})()`;
  return 'javascript:' + encodeURIComponent(code);
}
