import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, ApiError } from '../../lib/api';
import { useApp } from '../../stores/app';
import { uuid } from '../../lib/utils';
import { connectSetAgent, type Starter, type Work } from './useAssignments';

export function useFirstTask(spaceId: string, connected: (id: string) => void, recheck?: () => void) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, warn] = useState('');
  const retry = useRef<{ key: string; requestId: string }>();
  const active = useRef(false);
  const panel = useRef<HTMLElement>(null);

  async function start(choice?: string, task?: Starter) {
    const user = useApp.getState().user?.id;
    if (active.current || !user || spaceId !== useApp.getState().currentSpaceId) return;
    const current = () => panel.current?.isConnected && useApp.getState().user?.id === user &&
      useApp.getState().currentSpaceId === spaceId;
    const key = JSON.stringify([spaceId, user, choice, task]);
    if (task && retry.current?.key !== key) retry.current = { key, requestId: uuid() };
    const requestId = retry.current?.requestId;
    const first = task && requestId ? { ...task, requestId } : undefined;
    const open = () => navigate('/app/space/' + spaceId + '/inbox?view=agents&requestId=' + requestId);
    active.current = true;
    setBusy(true);
    warn('');
    try {
      const saved = await connectSetAgent(spaceId, choice, first);
      if (!current()) return;
      if (first && saved.requestId === first.requestId) open();
      else connected(saved.id);
    } catch (e) {
      if (!current()) return;
      const denied = e instanceof ApiError && [400, 403, 404, 409].includes(e.status);
      // Read only this request after an uncertain POST. Never repeat
      // connection consent or dispatch a second task to verify the first.
      if (first && !denied) {
        const receipt = await api.get<{ items: Work[] }>('/spaces/' + spaceId +
          '/mcp/mine/handoffs?requestId=' + first.requestId).catch(() => null);
        if (!current()) return;
        if (receipt?.items?.some(w => w.requestId === first.requestId && w.native)) return open();
      }
      if (!first && !denied) recheck?.();
      warn(denied ? first ? e.message : 'Access or workspace AI changed. Refresh connections and try again.'
        : first ? 'Couldn’t confirm your task. Retry here or check Agent work.'
        : 'Couldn’t confirm the connection. Refresh or try again.');
    } finally {
      active.current = false;
      setBusy(false);
    }
  }
  return { panel, start, busy, error, warn };
}
