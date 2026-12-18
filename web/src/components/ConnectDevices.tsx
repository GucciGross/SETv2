import { useEffect, useState, useRef } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Smartphone, X, Check } from 'lucide-react';
import { api } from '../lib/api';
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
export default function ConnectDevices({ spaceId, workspace }: { spaceId: string; workspace: string }) {
  const path = '/spaces/' + spaceId + '/connect';
  const dialog = useRef<HTMLDialogElement>(null);
  // Rendered before the first load answers (and when the route is absent on Cloud); never undefined.
  const [state, setState] = useState<State>({ pending: false, online: false, server: { local: '', remote: '', relay: '' }, devices: [] }),
    [invite, setInvite] = useState<Invite>();
  const [busy, lock] = useState(false),
    [message, status] = useState(''),
    [seconds, tick] = useState(120);
  const [full, allow] = useState(false);
  const [confirm, select] = useState('');
  const load = () => api.get<State>(path).then(setState);
  useEffect(() => {
    let live = true;
    api
      .get<State>(path)
      .then((v) => {
        if (live) setState(v);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [path]);
  useEffect(() => {
    if (!invite) return;
    let live = true;
    const timer = setInterval(() => {
      const n = Math.max(0, Math.ceil((invite.expires - Date.now()) / 1000));
      tick(n);
      if (!n) {
        setInvite(undefined);
        status('Code expired. Create another to continue.');
        return;
      }
      if (n % 3 === 0)
        api
          .get<State>(path)
          .then((data) => {
            if (!live) return;
            setState(data);
            if (!data.pending) {
              setInvite(undefined);
              status('Pairing closed. Check your device list below.');
            }
          })
          .catch(() => {});
    }, 1000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [invite, path]);
  if (!state) return null;
  async function run(task: () => Promise<void>) {
    lock(true);
    status('');
    try {
      await task();
    } catch {
      status('Unable to update devices. Refresh and try again.');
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
        !['localhost', '127.0.0.1'].includes(location.hostname)
      )
        qr.remote = location.origin;
      tick(result.ttl);
      setInvite({ ...result, expires: Date.now() + result.ttl * 1000 });
    });
  }
  function close() {
    if (invite) void api.del(path + '/invite').catch(() => {});
    setInvite(undefined);
    allow(false);
    select('');
    status('');
  }
  const enabled = invite && (invite.qr.remote || invite.qr.local || invite.qr.relay);
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <button
          className="set-btn inline-flex min-h-11 items-center gap-2"
          onClick={() => {
            dialog.current?.showModal();
            void run(load);
          }}
        >
          <Smartphone size={17} />
          Connect iPhone
        </button>
        {!!state.devices?.length && (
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
            className="set-btn-ghost"
            onClick={() => dialog.current?.close()}
          >
            <X size={20} />
          </button>
        </header>
        <p className="text-sm">
          Pair your iPhone with <strong>{workspace}</strong>. It will have your permissions in this workspace.
        </p>
        <p className="mt-2 text-sm text-set-dim">
          {state.server?.relay
            ? state.online
              ? 'Relay connected'
              : 'Waiting for relay'
            : state.server?.remote
              ? 'Direct HTTPS enabled'
              : 'Direct connection'}
        </p>
        <p className="mt-2 text-xs text-set-dim">
          Full Intelligence includes your restricted search results and reviews. Owners can also change
          providers and send shared content to them.
        </p>
        {!invite && (
          <label className="mt-3 flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" checked={full} disabled={busy} onChange={(e) => allow(e.target.checked)} />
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
                <p className="my-3 text-sm">Open SET and tap Scan dashboard QR.</p>
              </>
            ) : (
              <p className="my-3 text-sm">
                Configure a reachable HTTPS address or SET Connect relay to enable QR pairing.
              </p>
            )}
            <div className="text-xs text-set-dim">Manual code · Requires direct HTTPS</div>
            <div className="my-1 font-mono text-3xl tracking-widest">
              {invite.code.slice(0, 4)} {invite.code.slice(4)}
            </div>
            <p className="text-sm text-set-dim">Expires in {seconds}s · Keep this invitation private</p>
            <button
              disabled={busy}
              className="set-btn mt-3"
              onClick={() =>
                run(async () => {
                  await api.del(path + '/invite');
                  setInvite(undefined);
                })
              }
            >
              Cancel invitation
            </button>
          </div>
        ) : (
          <button disabled={busy} className="set-btn-primary my-4 min-h-11 w-full" onClick={issue}>
            Show QR and code
          </button>
        )}
        {message && (
          <p role="status" className="mb-3 text-sm">
            {message}
          </p>
        )}
        <h3 className="border-t border-set-border pt-4 font-semibold">Trusted devices</h3>
        {!state.devices?.length && <p className="mt-2 text-sm text-set-dim">No phones paired yet.</p>}
        {(state.devices ?? []).map((d) => (
          <div className="flex flex-wrap items-center justify-between gap-2 py-3" key={d.id}>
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
                disabled={busy}
                checked={d.full_intelligence}
                onChange={(e) => {
                  const next = e.target.checked;
                  void run(async () => {
                    await api.patch(path + '/devices/' + d.id + '/intelligence', { full: next });
                    await load();
                    status('Device permissions updated.');
                  });
                }}
              />
              Full Intelligence
            </label>
            <button
              disabled={busy}
              className="set-btn text-sm"
              onClick={() =>
                confirm === d.id
                  ? run(async () => {
                      await api.del(path + '/devices/' + d.id);
                      select('');
                      await load();
                      status('Access revoked.');
                    })
                  : select(d.id)
              }
            >
              {confirm === d.id ? 'Confirm sign out' : 'Sign out'}
            </button>
          </div>
        ))}
      </dialog>
    </>
  );
}
