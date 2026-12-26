import { useState } from 'react';
import { api } from '../../lib/api';
import { useApp } from '../../stores/app';
import { confirmDialog } from '../Confirm';
import { active, type Work } from './useAssignments';

export default function CancelAssignment({ item, spaceId, refresh, disabled }: {
  item: Work; spaceId: string; refresh: () => void; disabled?: boolean;
}) {
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  async function cancel() {
    const user = useApp.getState().user?.id;
    const warning = item.pickup || item.state !== 'pending'
      ? ' Cancelling blocks a later reply. It can’t undo work already started.' : '';
    if (!user || !await confirmDialog({
      title: 'Cancel this assignment?', body: '“' + item.summary + '”' + warning,
      confirmLabel: 'Cancel assignment', cancelLabel: 'Keep assignment', danger: true,
    })) return;
    if (useApp.getState().currentSpaceId !== spaceId || useApp.getState().user?.id !== user) return;
    // Submit only the version the member saw. A listener may have claimed
    // or finished it while the confirmation was open. Never retry silently.
    setState('saving');
    try {
      await api.post('/v1/spaces/' + spaceId + '/tools/cancel_handoff', {
        arguments: { id: item.id, version: item.version, note: 'Cancelled by the sender.' },
      });
      setState('saved');
    } catch { setState('failed'); }
    finally { refresh(); }
  }

  if (item.state === 'cancelled') return null;
  if (state === 'saved') return <span role="status" className="py-3 text-sm">Assignment cancelled.</span>;
  return <>
    {active(item) && <button type="button" className="min-h-11 text-sm font-medium text-set-err hover:underline"
      disabled={disabled || state === 'saving'} onClick={cancel}>
      {state === 'saving' ? 'Cancelling…' : 'Cancel assignment'}
    </button>}
    {state === 'failed' && <p role="alert" className="basis-full text-sm text-set-err">
      Couldn’t confirm cancellation. Check the latest status.
    </p>}
  </>;
}
