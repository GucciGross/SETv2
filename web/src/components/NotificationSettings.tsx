import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Bell, CloudSun } from 'lucide-react';
import { api } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';
import { useApp } from '../stores/app';
import AgentAlerts from './connections/AgentAlerts';

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export default function NotificationSettings() {
  const supported = window.isSecureContext && 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window;
  return <div className="space-y-4">
    <section className="set-card p-4 text-sm" aria-labelledby="device-push">
      <h3 id="device-push" className="mb-2 flex items-center gap-2 text-base font-semibold"><Bell size={16} aria-hidden /> Push notifications</h3>
      {supported ? <DevicePush /> : <p role="status" className="text-set-dim">{window.isSecureContext
        ? 'Push is unavailable here. Try a supported browser or install SET on your device.'
        : 'Open SET over HTTPS to enable push notifications.'}</p>}
    </section>
    <BriefSchedule />
  </div>;
}

function DevicePush() {
  const [permission, setPermission] = useState(Notification.permission);
  const [endpoint, setEndpoint] = useState<string | null>();
  const subscribed = !!endpoint;
  const [sync, refreshDevice] = useState(0);
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState<'enable' | 'disable'>();
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    setChecking(true);
    setError('');
    navigator.serviceWorker.getRegistration('/sw.js').then(async reg => {
      const sub = await reg?.pushManager.getSubscription();
      if (current) setEndpoint(sub?.endpoint ?? null);
    }).catch(() => {
      if (current) setError('Couldn’t check this device.');
    }).finally(() => { if (current) setChecking(false); });
    const recheck = () => setPermission(Notification.permission);
    window.addEventListener('focus', recheck);
    return () => { current = false; window.removeEventListener('focus', recheck); };
  }, [attempt]);

  const update = async (action: 'enable' | 'disable') => {
    if (busy) return;
    setBusy(action);
    setMessage('');
    setError('');
    try {
      if (action === 'disable') {
        const reg = await navigator.serviceWorker.getRegistration('/sw.js');
        const sub = await reg?.pushManager.getSubscription();
        if (sub) {
          await api.del('/push/subscribe', { endpoint: sub.endpoint });
          await sub.unsubscribe();
        }
        setEndpoint(null);
        setMessage('Push is off on this device.');
        return;
      }
      const next = await Notification.requestPermission();
      setPermission(next);
      if (next !== 'granted') {
        if (next === 'default') setMessage('Permission request dismissed.');
        return;
      }
      const reg = await navigator.serviceWorker.register('/sw.js');
      await navigator.serviceWorker.ready;
      const { publicKey } = await api.get('/push/vapid-key');
      const sub = await reg.pushManager.getSubscription() ?? await reg.pushManager.subscribe({
        userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
      const { endpoint, keys } = sub.toJSON();
      await api.post('/push/subscribe', { endpoint, keys });
      setEndpoint(sub.endpoint);
      refreshDevice(n => n + 1);
      setMessage('Push is on for this device.');
    } catch {
      setError(action === 'enable' ? 'Couldn’t enable push. Check your connection and try again.'
        : 'Couldn’t confirm push is off. Check your connection and try again.');
    } finally {
      setBusy(undefined);
    }
  };

  return <>
    <p className="text-set-dim">Get mentions, comments and assignments on this device, even when SET is closed.{!subscribed && ' Agent alerts are optional.'}</p>
    {permission === 'denied' && <p role="alert" className="mt-3">Allow notifications in your browser’s site settings, then return here.</p>}
    {checking ? <p role="status" className="mt-3">Checking this device…</p>
      : endpoint === undefined ? <p role="alert" className="mt-3">{error}{' '}
          <button className="set-btn min-h-11" onClick={() => setAttempt(n => n + 1)}>Try again</button>
        </p> : <>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {permission !== 'denied' && <button className={subscribed ? 'set-btn min-h-11' : 'set-btn-primary min-h-11'}
            onClick={() => update('enable')} disabled={!!busy}>
            {busy === 'enable' ? 'Connecting…' : subscribed ? 'Sync device' : 'Enable push'}
          </button>}
          {subscribed && <button className="set-btn min-h-11" disabled={!!busy} onClick={() => update('disable')}>
            {busy === 'disable' ? 'Turning off…' : 'Disable push'}
          </button>}
        </div>
        {error ? <p role="alert" className="mt-2 text-set-err">{error}</p>
          : (message || subscribed) && permission !== 'denied' && <p role="status" className="mt-2">{message || 'This browser has a push subscription.'}</p>}
      </>}
    {endpoint && permission === 'granted' && !checking && <AgentAlerts key={sync} endpoint={endpoint} disabled={!!busy}/>}
  </>;
}

interface Preferences {
  briefEnabled?: boolean;
  briefHour?: number;
  briefTz?: string;
}

const formatHour = (value: number) => String(value).padStart(2, '0') + ':00';

function BriefSchedule() {
  const { spaceId } = useParams();
  const navigate = useNavigate();
  const role = useApp(s => s.spaces.find(space => space.id === spaceId)?.role);
  const { data, error, reload, update } = useApiResource<{ preferences: Preferences }>('/users/preferences');
  const saved = data?.preferences;
  const [choice, choose] = useState<number>();
  const [busy, setBusy] = useState<'schedule' | 'deliver'>();
  const [problem, setProblem] = useState('');
  const [notice, setNotice] = useState('');
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const hour = choice ?? saved?.briefHour ?? 8;
  const enabled = !!saved?.briefEnabled;
  const changed = hour !== saved?.briefHour || zone !== saved?.briefTz;

  async function save(on: boolean) {
    if (busy) return;
    setBusy('schedule');
    setProblem(''); setNotice('');
    try {
      const result = await api.put<{ preferences: Preferences }>('/users/preferences',
        on ? { briefEnabled: true, briefHour: hour, briefTz: zone } : { briefEnabled: false });
      update(() => result);
      choose(undefined);
    } catch {
      setProblem('Couldn’t confirm the schedule. Check your connection and try again.');
    } finally {
      setBusy(undefined);
    }
  }

  async function deliverNow() {
    if (!spaceId || busy) return;
    setBusy('deliver');
    setProblem(''); setNotice('');
    try {
      const { results } = await api.post<{ results: { pageId?: string; skipped?: string }[] }>(`/spaces/${spaceId}/brief/deliver`);
      const delivery = results[0];
      if (delivery?.pageId) navigate(`/app/space/${spaceId}/page/${delivery.pageId}`);
      else if (delivery?.skipped === 'empty') setNotice('Nothing to include in today’s brief.');
      else setProblem('Couldn’t confirm delivery. Check today’s note before trying again.');
    } catch {
      setProblem('Couldn’t confirm delivery. Check today’s note before trying again.');
    } finally {
      setBusy(undefined);
    }
  }

  return <section className="set-card p-4 text-sm" aria-labelledby="brief-title">
    <h3 id="brief-title" className="mb-2 flex items-center gap-2 text-base font-semibold"><CloudSun size={16} aria-hidden /> Daily brief</h3>
    <p className="mb-3 text-set-dim">Add reviews and next steps to the daily note in every workspace where you’re an editor or owner.</p>
    {error ? <p role="alert">Couldn’t load your schedule.{' '}
      <button className="set-btn min-h-11" onClick={reload}>Try again</button>
    </p> : !data ? <p role="status">Checking schedule…</p> : <>
      <p role="status" className="mb-2">{enabled ? `Scheduled for ${formatHour(saved?.briefHour ?? 8)} ${saved?.briefTz ?? zone}` : 'Scheduling is off.'}</p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="max-w-full">Delivery time · {zone}
          <select className="set-input mt-1 min-h-11" disabled={!!busy} value={hour}
            onChange={e => { choose(Number(e.target.value)); setProblem(''); setNotice(''); }}>
            {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{formatHour(h)}</option>)}
          </select>
        </label>
        {(!enabled || changed) && <button className="set-btn-primary min-h-11" disabled={!!busy}
          onClick={() => save(true)}>{enabled ? 'Save time' : 'Turn on'}</button>}
        {enabled && <button className="set-btn min-h-11" disabled={!!busy} onClick={() => save(false)}>Turn off</button>}
        {(role === 'editor' || role === 'owner') && <button className="set-btn min-h-11" disabled={!!busy} onClick={deliverNow}>
          {busy === 'deliver' ? 'Delivering…' : 'Deliver here now'}
        </button>}
      </div>
      {busy === 'schedule' && <p className="mt-2" role="status">Saving schedule…</p>}
      {problem && <p role="alert" className="mt-2 text-set-err">{problem}</p>}
      {notice && <p role="status" className="mt-2">{notice}</p>}
    </>}
  </section>;
}
