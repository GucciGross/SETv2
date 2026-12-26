import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { z } from 'zod';
import { api, ApiError } from '../../lib/api';
import { useApiResource } from '../../lib/useApiResource';
import { useApp } from '../../stores/app';
import GuideMark from '../onboarding/GuideMark';

const setting = z.object({
  device: z.uuid(), mode: z.enum(['off', 'watches', 'all']), revision: z.int().nonnegative(),
});
const snapshot = z.object({ allowed: z.boolean(), current: setting.nullable() });
type Mode = z.infer<typeof setting>['mode'];
const choices: Record<Mode, string> = { off: 'Off', watches: 'Watch updates', all: 'All replies' };

export default function AgentAlerts({ endpoint, disabled }: { endpoint: string; disabled: boolean }) {
  const { spaceId } = useParams();
  const space = useApp(s => s.spaces.find(space => space.id === spaceId));
  const path = '/spaces/' + spaceId + '/push/agent-alerts';
  const { data, loading, error, reload, update } = useApiResource<unknown>(spaceId ? path : null, { endpoint });
  const response = snapshot.safeParse(data).data;
  const current = response?.current;
  const [choice, choose] = useState<Mode>();
  const [busy, setBusy] = useState(false);
  const [problem, warn] = useState('');
  const [notice, announce] = useState('');

  function refresh() {
    choose(undefined);
    warn('');
    announce('');
    reload();
  }

  async function save() {
    if (!current || !choice || busy || disabled || useApp.getState().currentSpaceId !== spaceId) return;
    setBusy(true);
    warn('');
    announce('');
    try {
      const result = setting.parse(await api.put(path, { ...current, mode: choice }));
      if (result.device !== current.device || result.mode !== choice || result.revision !== current.revision + 1)
        throw Error('Unconfirmed preference');
      update(() => ({ ...response, current: result }));
      choose(undefined);
      announce(choice === 'off' ? 'Agent alerts are off.' : 'Agent alerts saved.');
    } catch (e) {
      warn(e instanceof ApiError && [403, 404, 409].includes(e.status)
        ? 'Your access or device settings changed.' : 'Couldn’t confirm agent alerts.');
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <p role="status" className="mt-3">Checking agent alerts…</p>;
  if (error || !response || problem) return <p role="alert" className="mt-3">
    {problem || 'Couldn’t check agent alerts.'}{' '}
    <button type="button" className="set-btn-ghost min-h-11 underline" onClick={refresh}>Refresh alerts</button>
  </p>;
  if (!response.allowed && (!current || current.mode === 'off')) return null;
  if (!current) return <p className="mt-3">Sync this device to get alerts for this account.</p>;
  const mode = choice ?? current.mode;
  return <section aria-label="Agent alerts" className="mt-4 border-t border-set-border pt-4">
    <div className="flex items-center gap-2">
      <GuideMark goal="agent"/>
      <div className="min-w-0">
        <h4 className="font-semibold">Agent alerts</h4>
        <p className="text-[13px] text-set-dim [overflow-wrap:anywhere]">{space?.name} · This device</p>
      </div>
    </div>
    <div className="my-2 flex flex-wrap items-center gap-2">
      <select className="set-input min-h-11 w-full max-w-64" aria-label="Agent alerts" aria-describedby="alert-detail"
        value={mode} disabled={busy || disabled} onChange={e => { choose(e.target.value as Mode); announce(''); }}>
        {(Object.keys(choices) as Mode[]).map(key =>
          <option key={key} disabled={key !== 'off' && !response.allowed} value={key}>{choices[key]}</option>)}
      </select>
      {mode !== current.mode && <button type="button" className="set-btn-primary min-h-11" disabled={busy || disabled}
        onClick={() => void save()}>{busy ? 'Saving…' : 'Save alerts'}</button>}
    </div>
    <p id="alert-detail" className="text-set-dim">
      {!response.allowed ? 'Agent alerts are unavailable. You can still turn them off.'
        : mode === 'off' ? 'Replies stay in Inbox.'
        : (mode === 'all' ? 'Includes watch updates. ' : '') + 'Notifications hide task and reply text.'}
    </p>
    {notice && <p role="status" className="mt-1">{notice}</p>}
  </section>;
}
