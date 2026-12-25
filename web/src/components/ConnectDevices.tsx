import { useEffect, useState, useRef } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Smartphone, X, Check } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';
type Device = {
  full_intelligence: boolean;
  id: string;
  label: string;
  last_seen: string;
  expires_at: string;
};
type State = {
  pending: boolean;
  online: boolean;
  server: { local: string; remote: string; relay: string };
  devices: Device[];
};
type Invite = { code: string; qr: State['server'] & { key: string; ticket: string }; expires: number };
type Props = { spaceId: string; workspace: string };
export default function ConnectDevices(props: Props) {
  return <PhoneAccess key={props.spaceId} {...props}/>;
}

function PhoneAccess({ spaceId, workspace }: Props) {
  const path = '/spaces/' + spaceId + '/connect';
  const dialog = useRef<HTMLDialogElement>(null);
  const { data, error, loading, reload, update } = useApiResource<State>(path);
  const state = data?.server && Array.isArray(data.devices) ? data : undefined;
  const forbidden = error instanceof ApiError && error.status === 403;
  const [invite, setInvite] = useState<Invite>();
  const [busy, lock] = useState(false),
    [message, status] = useState(''),
    [seconds, tick] = useState(120);
  const [full, allow] = useState(false);
  const [confirm, select] = useState('');
  const [failed, warn] = useState('');
  useEffect(() => {
    if (!invite) return;
    const timer = setInterval(() => {
      const n = Math.max(0, Math.ceil((invite.expires - Date.now()) / 1000));
      tick(n);
      if (!n) {
        setInvite(undefined);
        status('Code expired. Create a new invitation to continue.');
        reload();
      } else if (n % 3 === 0) reload();
    }, 1000);
    return () => clearInterval(timer);
  }, [invite, reload]);

  useEffect(() => {
    if (!invite || loading || busy) return;
    if (forbidden || (!error && state && !state.pending)) {
      setInvite(undefined);
      allow(false);
      status(forbidden ? '' : 'Invitation closed. Check Trusted devices.');
    }
  }, [invite, state, loading, error, forbidden, busy]);

  async function run(task: () => Promise<void>) {
    if (busy) return;
    lock(true);
    warn('');
    status('');
    try {
      await task();
    } catch {
      warn('Couldn’t confirm the change. Refresh devices before trying again.');
      reload();
    } finally {
      lock(false);
    }
  }
  function issue() {
    void run(async () => {
      const result = await api.post(path, { full });
      if (!dialog.current?.open) {
        await api.del(path + '/invite');
        return;
      }
      const qr = result.qr;
      if (
        !qr.remote &&
        location.protocol === 'https:' &&
        !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
      )
        qr.remote = location.origin;
      update(s => ({ ...s, pending: true }));
      tick(result.ttl);
      setInvite({ ...result, expires: Date.now() + result.ttl * 1000 });
    });
  }
  function close() {
    if (invite) void api.del(path + '/invite').then(reload, reload);
    setInvite(undefined);
    allow(false);
    select('');
    status('');
    warn('');
  }
  const enabled = invite && (invite.qr.remote || invite.qr.local || invite.qr.relay);
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <button
          className="set-btn inline-flex min-h-11 items-center gap-2"
          onClick={() => {
            dialog.current?.showModal();
            reload();
          }}
        >
          <Smartphone size={17} />
          Connect iPhone
        </button>
        {!error && !!state?.devices.length && (
          <span className="text-sm text-set-dim">{state.devices?.length} paired</span>
        )}
      </div>
      <dialog
        ref={dialog}
        aria-labelledby="connect-title"
        onClose={close}
        className="set-card m-auto w-[min(28rem,94vw)] max-h-[90dvh] overflow-y-auto p-5 text-set-text backdrop:bg-black/55"
      >
        <header className="mb-4 flex items-center justify-between gap-3">
          <h2 id="connect-title" className="set-display text-2xl">
            SET Connect
          </h2>
          <button
            aria-label="Close pairing"
            className="set-btn-ghost grid size-11 shrink-0 place-items-center"
            onClick={() => dialog.current?.close()}
          >
            <X size={20} />
          </button>
        </header>
        <p className="text-sm">
          Your iPhone will use your permissions in <strong>{workspace}</strong>.
        </p>
        {loading && !state ? <p role="status" className="mt-4 text-sm">Checking trusted devices…</p>
          : error || !state ? <div role="alert" className="mt-3 text-sm">
            <p>{forbidden ? 'Sign in directly with phone access for this workspace.'
              : error instanceof ApiError && error.status === 404 ? 'Phone pairing is unavailable on this server.'
              : 'Couldn’t load trusted devices. Check your connection.'}</p>
            <button type="button" className="set-btn mt-2 min-h-11" disabled={loading} onClick={reload}>Retry</button>
          </div> : <>
            <p className="mt-2 text-sm text-set-dim">
              {state.server.relay
                ? state.online ? 'Relay connected' : 'Waiting for relay'
                : state.server.remote || location.protocol === 'https:' ? 'Direct HTTPS' : 'Direct connection'}
            </p>
            <p className="mt-2 text-sm text-set-dim">
              Full Intelligence gives this phone access to restricted search results and reviews.
              Owners can also change providers and send shared content to them.
            </p>
            {state.pending && !invite && <p role="status" className="mt-3 text-sm text-set-warn">
              A new invitation will replace the open one.
            </p>}
            {!invite && (
              <label className="mt-3 flex min-h-11 items-center gap-2 text-sm">
                <input type="checkbox" checked={full} disabled={busy || loading} onChange={(e) => allow(e.target.checked)} />
                Full Intelligence for this invitation
              </label>
            )}
            {invite ? (
              <div className="my-4 text-center">
                {enabled ? (
                  <>
                    <div className="mx-auto w-fit rounded-xl bg-white p-4">
                      <QRCodeSVG
                        value={JSON.stringify(invite.qr)}
                        size={208}
                        level="M"
                        title="One-time SET invitation"
                      />
                    </div>
                    <p className="my-3 text-sm">In SET, choose Self-hosted → Scan dashboard QR.</p>
                  </>
                ) : (
                  <p className="my-3 text-sm">
                    QR pairing needs a configured server address or relay.
                  </p>
                )}
                <p className="text-sm text-set-dim">Use dashboard code · Direct HTTPS only</p>
                <div className="my-1 font-mono text-3xl tracking-widest">
                  {invite.code.slice(0, 4)} {invite.code.slice(4)}
                </div>
                <p className="text-sm text-set-dim">Expires in {seconds}s · Keep this invitation private</p>
                <button
                  disabled={busy}
                  className="set-btn mt-3 min-h-11"
                  onClick={() =>
                    run(async () => {
                      await api.del(path + '/invite');
                      setInvite(undefined);
                      allow(false);
                      update(s => ({ ...s, pending: false }));
                      status('Invitation cancelled.');
                    })
                  }
                >
                  Cancel invitation
                </button>
              </div>
            ) : (
              <button disabled={busy || loading} className="set-btn-primary my-4 min-h-11 w-full" onClick={issue}>
                {state.pending ? 'Replace invitation' : 'Show QR and code'}
              </button>
            )}
            {failed && <p role="alert" className="mb-3 text-sm text-set-err">{failed}</p>}
            {message && (
              <p role="status" className="mb-3 text-sm">
                {message}
              </p>
            )}
            <div className="flex flex-wrap items-center justify-between border-t border-set-border pt-2">
              <h3 className="font-semibold">Trusted devices</h3>
              <button type="button" className="min-h-11 text-sm font-medium text-set-accent underline"
                disabled={busy || loading} onClick={() => { warn(''); reload(); }}>Refresh devices</button>
            </div>
            {!state.devices.length && <p className="mt-2 text-sm text-set-dim">No phones paired yet.</p>}
            {state.devices.map((d) => (
              <div role="group" aria-label={d.label + ' · ' + d.id.slice(0, 8)}
                className="flex flex-wrap items-center justify-between gap-2 py-3" key={d.id}>
                <div className="min-w-0">
                  <div className="flex items-center gap-1 break-all">
                    <Check size={15} />
                    {d.label} · {d.id.slice(0, 8)}
                  </div>
                  <div className="text-xs text-set-dim">Last seen {new Date(d.last_seen).toLocaleString()}</div>
                </div>
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    disabled={busy || loading}
                    checked={d.full_intelligence}
                    onChange={(e) => {
                      const next = e.target.checked;
                      void run(async () => {
                        await api.patch(path + '/devices/' + d.id + '/intelligence', { full: next });
                        reload();
                        status('Device permissions updated.');
                      });
                    }}
                  />
                  Full Intelligence
                </label>
                <button
                  disabled={busy || loading}
                  className="set-btn min-h-11 text-sm"
                  onClick={() =>
                    confirm === d.id
                      ? run(async () => {
                          await api.del(path + '/devices/' + d.id);
                          select('');
                          reload();
                          status('Access revoked.');
                        })
                      : select(d.id)
                  }
                >
                  {confirm === d.id ? 'Confirm sign out' : 'Sign out'}
                </button>
                {confirm === d.id && <button type="button" className="set-btn-ghost min-h-11 text-sm"
                  disabled={busy} onClick={() => select('')}>Cancel</button>}
              </div>
            ))}
        </>}
      </dialog>
    </>
  );
}
