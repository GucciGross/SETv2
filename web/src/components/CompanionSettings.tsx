import { useEffect, useState } from 'react';
import { Camera, HeartPulse } from 'lucide-react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';
import DeviceTokens from './DeviceTokens';

type Health = {
  id: string; name: string; online: boolean; token_prefix: string;
  health_at?: string; revoked_at?: string;
  health?: {
    daemon?: { running?: boolean }; atspi?: { ok?: boolean; windows?: number };
    allow_input?: boolean; host?: string;
  };
};

type Preferences = { settings: { captures?: { retentionDays?: number } } };

function CaptureRetention({ spaceId }: { spaceId: string }) {
  const url = '/spaces/' + spaceId + '/settings';
  const settings = useApiResource<Preferences>(url);
  const [draft, setDraft] = useState<number>();
  const [state, setState] = useState<'idle' | 'pending' | 'saved' | 'failed'>('idle');
  if (settings.error) return <p role="alert">Couldn’t load capture retention.{' '}
    <button type="button" className="set-btn min-h-11" onClick={settings.reload}>Try again</button>
  </p>;
  if (!settings.data) return <p role="status">Loading capture retention…</p>;
  const current = settings.data.settings.captures?.retentionDays ?? 30;
  const days = draft ?? current;
  const shorter = days > 0 && (current === 0 || days < current);
  async function save() {
    if (days === current || state === 'pending') return;
    setState('pending');
    try {
      await api.patch(url, { settings: { captures: { retentionDays: days } } });
      settings.update(data => ({ settings: { ...data.settings, captures: { retentionDays: days } } }));
      setDraft(undefined);
      setState('saved');
    } catch { setState('failed'); }
  }
  return <div className="space-y-2">
    <div className="flex flex-wrap items-center gap-2">
      <label>Keep captures
        <select className="set-input ml-2 min-h-11 w-28" value={days} disabled={state === 'pending'}
          onChange={e => { setDraft(Number(e.target.value)); setState('idle'); }}>
          {![7, 30, 90, 365, 0].includes(current) && <option value={current}>{current} days</option>}
          <option value={7}>7 days</option>
          <option value={30}>30 days</option>
          <option value={90}>90 days</option>
          <option value={365}>1 year</option>
          <option value={0}>Forever</option>
        </select>
      </label>
      {days !== current && <button type="button" className="set-btn min-h-11" disabled={state === 'pending'} onClick={save}>
        {state === 'pending' ? 'Saving…' : 'Save retention'}
      </button>}
    </div>
    {shorter && <p role="status">After you save, the next capture deletes screenshots older than {days} days.</p>}
    {state === 'failed' && <p role="alert">Couldn’t confirm retention. Try saving again.</p>}
    {state === 'saved' && <p role="status">Capture retention saved.</p>}
  </div>;
}

export default function CompanionSettings({ spaceId, manage, owner }: { spaceId: string; manage: boolean; owner: boolean }) {
  const root = '/spaces/' + spaceId + '/companion';
  const { data, loading, error, reload } = useApiResource<{ companions: Health[] }>(root + '/health');
  const [stop, setStop] = useState<'idle' | 'pending' | 'saved' | 'failed'>('idle');
  const devices = data?.companions?.filter(c => !c.revoked_at) ?? [];
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden) reload(); }, 30_000);
    return () => clearInterval(timer);
  }, [reload]);

  async function stopPending() {
    if (stop === 'pending' || !manage) return;
    setStop('pending');
    try {
      await api.post(root + '/stop', {});
      setStop('saved');
    } catch { setStop('failed'); }
  }
  return <div className="min-w-0 space-y-4 text-sm leading-relaxed [overflow-wrap:anywhere]">
    <section className="set-card space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-semibold"><HeartPulse size={16} aria-hidden /> Devices</h3>
        <Link className="set-btn inline-flex min-h-11 items-center gap-2" to={`/app/space/${spaceId}/captures`}>
          <Camera size={15} aria-hidden /> Capture history
        </Link>
      </div>
      {error ? <p role="alert" className="flex flex-wrap items-center gap-2">Couldn’t check devices.
        <button className="set-btn min-h-11" type="button" onClick={reload}>Try again</button>
      </p> : !data && loading ? <p role="status">Checking devices…</p> :
        !devices.length ? <p className="text-set-dim">No paired devices.</p> : devices.map(c => {
          const h = c.health ?? {};
          const daemon = h.daemon ?? {};
          const atspi = h.atspi ?? {};
          return (
            <div key={c.id} className="border border-set-border rounded-lg px-3 py-2.5">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${c.online ? 'bg-set-ok' : 'bg-set-dim'}`} />
                <span className="text-set-text font-medium">{c.name}</span>
                <span className="text-xs text-set-dim font-mono">{c.token_prefix}…</span>
                <span className={`text-xs ml-auto shrink-0 ${c.online ? 'text-set-ok' : 'text-set-dim'}`}>
                  {c.online ? 'online' : 'offline'}
                  {c.health_at ? ' · ' + new Date(c.health_at).toLocaleString() : ' · Never connected'}
                </span>
              </div>
              {c.online && (
                <div className="flex flex-wrap gap-1.5 mt-2">
                  <span className={`set-chip text-xs border ${daemon.running ? 'border-set-ok/40 bg-set-ok/10 text-set-ok' : 'border-set-err/40 bg-set-err/10 text-set-err'}`}>
                    cua-driver {daemon.running ? 'running' : 'down'}
                  </span>
                  <span className={`set-chip text-xs border ${atspi.ok ? 'border-set-ok/40 bg-set-ok/10 text-set-ok' : 'border-set-err/40 bg-set-err/10 text-set-err'}`}>
                    AT-SPI {atspi.ok ? `${atspi.windows ?? 0} ${atspi.windows === 1 ? 'window' : 'windows'}` : 'unavailable'}
                  </span>
                  <span className={`set-chip text-xs border ${h.allow_input ? 'border-set-warn/40 bg-set-warn/10 text-set-warn' : 'border-set-border bg-set-panel2 text-set-dim'}`}>
                    {h.allow_input ? 'input enabled' : 'observe-only'}
                  </span>
                  {h.host && <span className="set-chip text-xs border-set-border bg-set-panel2 text-set-dim">{h.host}</span>}
                </div>
              )}

            </div>
          );
        })}
      <p>Confirm the capture window in your terminal and keep it focused. Input stays off unless you start with <code>SET_ALLOW_INPUT=1</code>.</p>
      <p>Press <kbd>Ctrl+C</kbd> on the device to quit.{manage && ' Stopping pending work cancels the whole workspace queue.'}</p>
      {manage && <button type="button" className="set-btn-ghost min-h-11 text-set-err"
        disabled={stop === 'pending'} onClick={stopPending}>
        {stop === 'pending' ? 'Stopping…' : 'Stop pending work'}
      </button>}
      {stop === 'saved' && <p role="status">Pending tasks stopped.</p>}
      {stop === 'failed' && <p role="alert">Couldn’t confirm the stop. Press Ctrl+C on the companion device.</p>}
      {owner && <CaptureRetention spaceId={spaceId} />}
    </section>
    {manage ? <>
      <DeviceTokens spaceId={spaceId} kind="companion" canCreate refresh={reload} />
      <details className="set-card px-4">
        <summary className="cursor-pointer py-3 font-medium">Set up a companion</summary>
        <ol className="list-decimal space-y-3 pb-4 pl-5">
          <li>Create a token for this device. Revoke it to disconnect the device.</li>
          <li>For browser demos, start Chrome or Brave with a separate profile and local debugging on port 9222.
            Keep this port private.
            <code className="mt-1 block rounded bg-set-panel2 p-2 text-xs">chrome --remote-debugging-port=9222 --user-data-dir=./set-demo-profile</code>
          </li>
          <li>In the SET <code>companion</code> folder, set <code>SET_URL</code> to <code>{location.origin}</code> and
            {' '}<code>COMPANION_TOKEN</code> to the private token in your local environment.</li>
          <li>Run <code>uv run companion.py --doctor</code> to check the token, browser, permissions and accessibility.</li>
          <li>Start with <code>uv run companion.py</code>. Ask Copilot to show you the knowledge graph.</li>
        </ol>
        <p className="pb-4 text-set-dim">Native desktop demos require Linux AT-SPI and <code>cua-driver serve</code> on the device.</p>
      </details>
    </> : <p className="text-set-dim">Ask a workspace owner for permission to pair devices.</p>}
  </div>;
}
