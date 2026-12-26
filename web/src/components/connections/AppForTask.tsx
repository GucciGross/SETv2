import { useState, type ReactNode } from 'react';
import type { SetupApp } from '../../lib/sourceQuestion';
import { toast } from '../Toast';
import AutomaticPickup from './AutomaticPickup';
import type { Connection } from './MyAccess';

export function setupApp(connection: Connection): SetupApp {
  const { id, name, pickup, portrait } = connection;
  return { id, name, nickname: portrait?.look?.name,
    pickup: pickup ? { id: pickup.id, listening: pickup.listening } : null };
}

export type AppOptions = {
  setup?: SetupApp[];
  canConnect?: boolean;
  selection?: string;
  onSelect?: (id: string) => void;
};

export function defaultApp(apps: { id: string }[]) {
  return apps.length === 1 ? apps[0].id : '';
}

// Consent changes pickup for one installation. Only the refreshed task
// form can submit an assignment, with the new pickup ID and current scope.
export default function AppForTask({ spaceId, setup = [], loading, reload, canConnect = true,
  selection, onSelect, intro, children }: AppOptions & {
  spaceId: string; loading: boolean; reload: () => void; intro?: ReactNode; children: ReactNode;
}) {
  const [choice, choose] = useState(() => defaultApp(setup));
  const [busy, lock] = useState(false);
  if (!setup.length) return canConnect ? children : null;
  const value = selection ?? choice;
  const app = setup.find(c => c.id === value);
  const separate = canConnect && value === 'new';
  return <>
    {!separate && intro}
    <label className="mt-3 block font-medium">Run with
      <select className="set-input mt-1 block min-h-11 w-full text-base font-normal" disabled={loading || busy}
        value={app?.id ?? (separate ? 'new' : '')} onChange={e => (onSelect ?? choose)(e.currentTarget.value)}>
        <option disabled value="">Choose an app</option>
        {setup.map(c => <option key={c.id} value={c.id}>
          {c.nickname ? c.nickname + ' · ' : ''}{c.name} · {c.id.slice(0, 8)}
        </option>)}
        {canConnect && <option value="new">New SET agent</option>}
      </select>
    </label>
    {separate ? children : app && <fieldset disabled={loading} className="min-w-0">
      <AutomaticPickup key={app.id + (app.pickup?.id ?? '')} reviewOnly spaceId={spaceId}
        agent={{ id: app.id, pickup: app.pickup, canPickUp: true }} pending={lock} reload={reload}
        saved={() => { toast('Background replies are on.', 'ok'); reload(); }}/>
    </fieldset>}
  </>;
}
