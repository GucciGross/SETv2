import { Agent } from 'node:https';
import { config } from '../config.js';
import { q } from '../db.js';
import { getRole } from '../lib/http.js';
import { allowedEndpoint, publicLookup } from '../llm/endpoint.js';
import { mailboxFrom, personalAssignment, unread } from '../operations/assignment-mailbox.js';
import { sendToDevice, type Device } from './push.js';

const transport = new Agent({ lookup: publicLookup, maxSockets: 6, maxTotalSockets: 24 });

export function pushTarget(endpoint: string) {
  const url = URL.parse(endpoint);
  if (url && !url.username && !url.password && !url.hash && !url.port && allowedEndpoint(url.origin, true))
    return url.href;
}

// Keep titles, people, source IDs, prompts and answers off the lock screen.
// Opening a list never marks an individual assignment read.
export function agentNotice(space: string, change: boolean) {
  return {
    title: 'SET',
    body: change ? 'An agent found a change.' : 'You have an agent update.',
    url: '/app/space/' + space + '/inbox?view=agents&filter=unread',
  };
}

// Called once after a successful commit. Recheck the current recipient,
// receipt and device preference before handing anything to Web Push.
export async function deliverAgentUpdate(space: string, user: string, work: string, send = sendToDevice) {
  if (!config.mcpEnabled) return;
  const devices = await q<Device & { change: boolean }>(
    `SELECT s.id,s.endpoint,s.p256dh,s.auth,w.watch_root IS NOT NULL AS change
     ${mailboxFrom}
     JOIN agent_device_alerts d ON d.space_id=w.space_id AND d.user_id=w.sponsor
     JOIN push_subscriptions s ON s.id=d.subscription_id AND s.user_id=d.user_id
     WHERE ${personalAssignment} AND w.id=$3 AND ${unread} AND a.client_id IS NOT NULL AND a.policy='granted'
       AND d.mode <> 'off' AND d.updated_at <= w.updated_at
       AND (d.mode='all' OR (w.watch_root IS NOT NULL AND d.mode='watches'))
       AND (w.watch_root IS NULL OR (f.enabled AND f.latest_id=w.id AND f.pickup_id=a.pickup_id))`,
    [space, user, work]);
  if (!devices.length) return;
  const role = await getRole(user, space, 'mcpUse');
  if (role !== 'editor' && role !== 'owner') return;
  await Promise.allSettled(devices.map(s => {
    const endpoint = pushTarget(s.endpoint);
    if (!endpoint) return;
    return send({ ...s, endpoint }, agentNotice(space, s.change), {
      agent: transport, TTL: 1800, timeout: 8000, topic: space.replaceAll('-', ''),
    });
  }));
}

export function notifyAgentUpdate(space: string, user: string, work: string) {
  // A delivery failure cannot roll back, retry or delay a completed job.
  void deliverAgentUpdate(space, user, work).catch(() => {
    console.warn('[push] Could not check agent alerts.');
  });
}
