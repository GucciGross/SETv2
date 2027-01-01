import { useEffect, useState, useRef } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Smartphone, X } from 'lucide-react';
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

// Preview the same HTTPS fallback that will go into the invitation.
function withDashboardAddress<T extends State['server']>(server: T) {
  if (server.remote || location.protocol !== 'https:' ||
      /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(location.hostname)) return server;
  return { ...server, remote: location.origin };
}

// Connector activity says nothing about a phone or a different invitation route.
export function pairingStatus(routes: State['server'], { server, online }: Pick<State, 'server' | 'online'>) {
  const direct = !!(routes.local || routes.remote);
  const scanDirect = 'Scan the QR code if your phone can reach SET directly.';
  if (!routes.relay || !server.relay) return {
    relay: 'Unavailable for this invitation',
    hint: direct ? scanDirect
      : 'Use the dashboard code with a trusted direct HTTPS address. For QR pairing, ask your operator to set a server address.',
    showScanStep: direct,
  };
  if (routes.relay !== server.relay) return {
    relay: 'Relay address changed',
    hint: (direct ? scanDirect + ' ' : '') + 'For Relay, cancel this invitation and create a new one.',
    showScanStep: direct,
  };
  if (online === true) return {
    relay: 'Connector online',
    hint: direct ? 'Scan the QR code. Your phone tries direct connections before Relay.'
      : 'Scan the QR code to pair through Relay. The dashboard code requires direct HTTPS.',
    showScanStep: true,
  };
  return {
    relay: online === false ? 'Connector offline' : 'Connector status unknown',
    hint: direct ? scanDirect + ' For Relay, choose Refresh devices.'
      : 'Choose Refresh devices. Wait for the connector to come online before scanning.',
    showScanStep: direct,
  };
}

function ConnectionOptions({ routes, status }: { routes: State['server']; status: ReturnType<typeof pairingStatus> }) {
  return (
    <div className="my-3 rounded-xl border border-set-border p-3 text-sm">
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        {routes.local && <>
          <dt className="font-medium">Local network</dt>
          <dd>Use the same network or VPN</dd>
        </>}
        {routes.remote && <>
          <dt className="font-medium">Direct HTTPS</dt>
          <dd>Address in QR code</dd>
        </>}
        {!routes.local && !routes.remote && <>
          <dt className="font-medium">Direct</dt>
          <dd>No address set</dd>
        </>}
        <dt className="font-medium">Relay (optional)</dt>
        <dd role="status">{status.relay}</dd>
      </dl>
      <p className="mt-2 text-set-dim">{status.hint}</p>
    </div>
  );
}

export default function ConnectDevices(props: Props) {
  return <PhoneAccess key={props.spaceId} {...props}/>;
}

function PhoneAccess({ spaceId, workspace }: Props) {
  const path = '/spaces/' + spaceId + '/connect';
  const dialog = useRef<HTMLDialogElement>(null);
  const { data, error, loading, reload, update } = useApiResource<State>(path);
  const state = data?.server && Array.isArray(data.devices) ? data : undefined;
  const denied = error instanceof ApiError && [401, 403, 404].includes(error.status);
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
        allow(false);
        status('Code expired. Create a new invitation to continue.');
        reload();
      } else if (n % 3 === 0) reload();
    }, 1000);
    return () => clearInterval(timer);
  }, [invite, reload]);

  useEffect(() => {
    if (!invite || loading || busy) return;
    if (denied || (!error && state && !state.pending)) {
      setInvite(undefined);
      allow(false);
      status(denied ? '' : 'Invitation closed. Check Trusted devices.');
    }
  }, [invite, state, loading, error, denied, busy]);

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
      const result = await api.post<{ qr: Invite['qr']; code: string; ttl: number }>(path, { full });
      if (!dialog.current?.open) {
        await api.del(path + '/invite');
        return;
      }
      update(s => ({ ...s, pending: true }));
      tick(result.ttl);
      setInvite({ ...result, qr: withDashboardAddress(result.qr), expires: Date.now() + result.ttl * 1000 });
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
  const routes = invite?.qr ?? (state && withDashboardAddress(state.server));
  const hasQR = routes && (routes.remote || routes.local || routes.relay);
  const pairing = state && routes && pairingStatus(routes, state);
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
        <p className="break-words text-sm">
          This pairing uses your permissions in <strong>{workspace}</strong> only.
        </p>
        {loading && !state ? <p role="status" className="mt-4 text-sm">Checking trusted devices…</p>
          : error || !state || !routes || !pairing ? <div role="alert" className="mt-3 text-sm">
            <p>{error instanceof ApiError && error.status === 404
              ? 'Phone pairing is unavailable here. Check that you opened your local SET server.'
              : denied ? 'Sign in directly on your local SET server. If you still can’t pair, ask the workspace owner for SET Connect access.'
              : 'Couldn’t load trusted devices. Check that your local SET server is running and try again.'}</p>
            <button type="button" className="set-btn mt-2 min-h-11" disabled={loading} onClick={reload}>Retry</button>
          </div> : <>
            <p className="mt-2 text-sm text-set-dim">
              Keep your local SET server running, even with Relay.
            </p>
            {!!state.devices.length && !invite && (
              <p className="mt-2 text-sm">
                On a paired phone, open this workspace under <strong>Self-hosted → Saved workspaces</strong>.
                Check your network before retrying. Pair again if the server or Relay address changed.
              </p>
            )}
            <ConnectionOptions routes={routes} status={pairing} />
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
                {hasQR && (
                  <>
                    <div className="mx-auto w-fit max-w-full rounded-xl bg-white p-4">
                      <QRCodeSVG
                        value={JSON.stringify(invite.qr)}
                        size={208}
                        className="h-auto max-w-full"
                        level="M"
                        title="One-time SET invitation"
                      />
                    </div>
                    {pairing.showScanStep && (
                      <p className="my-3 text-sm">In SET, choose Self-hosted → Scan dashboard QR.</p>
                    )}
                  </>
                )}
                <p className="text-sm text-set-dim">
                  Enter your trusted direct HTTPS address on the phone, then choose <strong>Use dashboard code</strong>.
                </p>
                <div className="my-1 font-mono text-3xl tracking-widest">
                  {invite.code.slice(0, 4)} {invite.code.slice(4)}
                </div>
                <p className="text-sm text-set-dim">One use · Expires in {seconds}s · Keep this invitation private</p>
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
                {state.pending ? 'Replace invitation' : hasQR ? 'Show QR and code' : 'Show dashboard code'}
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
                  <div className="break-all">{d.label} · {d.id.slice(0, 8)}</div>
                  <div className="text-xs text-set-dim">
                    {Number.isFinite(Date.parse(d.last_seen))
                      ? <>Last seen <time dateTime={d.last_seen}>{new Date(d.last_seen).toLocaleString()}</time></>
                      : 'Last seen unavailable'}
                    {Number.isFinite(Date.parse(d.expires_at)) &&
                      <> · Expires <time dateTime={d.expires_at}>{new Date(d.expires_at).toLocaleDateString()}</time></>}
                  </div>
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
