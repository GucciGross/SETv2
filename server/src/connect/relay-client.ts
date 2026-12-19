import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

export function relayConfig() {
  const url = process.env.SET_CONNECT_RELAY_URL;
  if (!url) return;
  const token = process.env.SET_CONNECT_RELAY_TOKEN || '';
  const target = new URL(url);
  if (
    !/^[a-f0-9]{64}$/.test(token) ||
    target.origin !== url ||
    (!url.startsWith('https://') && url !== 'http://connect-relay:8787' && url !== 'http://127.0.0.1:8787')
  )
    throw Error('SET Connect needs a relay HTTPS origin and dedicated 32-byte hex token.');
  return { url, token, route: createHash('sha256').update(token).digest('hex') };
}
export function startRelay(handle: (packet: unknown) => Promise<unknown>, settings = relayConfig(), revoked?:()=>void) {
  const stop = new AbortController();
  let connected = 0;
  if (settings) {
    const { url, token } = settings;
    async function post(path: string, data: unknown) {
      const res = await fetch(url + path, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
        redirect: 'error',
        signal: AbortSignal.any([stop.signal, AbortSignal.timeout(32000)]),
      });
      if (res.status===403 && revoked) { stop.abort(); connected=0; revoked(); }
      if (!res.ok) throw Error('Connector offline');
      connected = Date.now();
      return res.status === 204 ? null : res.json();
    }
    async function poll() {
      let delay = 500;
      while (!stop.signal.aborted) {
        try {
          const job = await post('/v1/poll', {});
          delay = 500;
          if (!job || typeof job.id !== 'string' || !/^[-a-f0-9]{36}$/.test(job.id)) continue;
          const response = await handle(job.packet).catch(() => null);
          await post('/v1/reply', { id: job.id, response });
        } catch {
          if (stop.signal.aborted) break;
          await sleep(delay, undefined, { signal: stop.signal }).catch(() => {});
          delay = Math.min(15000, delay * 2);
        }
      }
    }
    for (let i = 0; i < 3; i++) void poll();
  }
  return { stop: () => stop.abort(), online: () => Date.now() - connected < 45000 };
}
