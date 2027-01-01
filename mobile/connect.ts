import nacl from 'tweetnacl';
import { getRandomBytes, randomUUID } from 'expo-crypto';
import { fromByteArray, toByteArray } from 'base64-js';
import { Platform } from 'react-native';
import type { Session } from './session';
import { serverOrigin } from './servers';

// Use the same generic device type in the confirmation and Trusted devices.
// A personal device name can contain the owner's full name.
export const pairingDevice = Platform.OS === 'ios' ? (Platform.isPad ? 'iPad' : 'iPhone')
  : Platform.OS === 'android' ? 'Android device' : 'device';

export type Connection = {
  key: string;
  local: string;
  remote: string;
  relay: string;
  device: string;
  workspace: string;
};
type Ticket = Omit<Connection, 'workspace' | 'device'> & { ticket: string; v: number };
const hex = (bytes: Uint8Array) => Array.from(bytes, (n) => n.toString(16).padStart(2, '0')).join('');
function decode(value: string, length: number) {
  if (typeof value !== 'string' || value.length !== length * 2 || !/^[a-f0-9]+$/.test(value))
    throw Error('Invalid SET key.');
  return Uint8Array.from(value.match(/../g)!, (h) => parseInt(h, 16));
}
function origin(value: string, local = false) {
  if (!value) return '';
  const u = new URL(value);
  if (
    local &&
    u.origin === value &&
    u.protocol === 'http:' &&
    /^(192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|[a-z0-9-]+\.local)$/.test(
      u.hostname,
    )
  )
    return value;
  if (u.protocol !== 'https:') throw Error('Only local addresses can use HTTP.');
  return serverOrigin(value, false);
}
export function readQR(data: string): Ticket {
  if (data.length > 2500) throw Error('Invalid invitation.');
  const input = JSON.parse(data);
  if (input?.v !== 1 || !/^([a-f0-9]{64})$/.test(input.ticket))
    throw Error('Scan the QR in your SET dashboard.');
  decode(input.key, 32);
  const local = origin(input.local, true),
    remote = origin(input.remote);
  const relay = input.relay || '';
  if (relay) {
    const url = new URL(relay);
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !/^\/v1\/r\/[a-f0-9]{64}$/.test(url.pathname)
    )
      throw Error('Invalid relay address.');
  }
  if (!local && !remote && !relay) throw Error('This server has no reachable address.');
  return { key: input.key, local, remote, relay, ticket: input.ticket, v: 1 };
}
const recent = new Map<string, { url: string; until: number }>();
export function linkLabel(session: Session) {
  const c = session.connection;
  if (!c) return session.origin;
  const last = recent.get(c.device)?.url;
  return !last
    ? 'Saved device'
    : last === c.relay
      ? 'SET Connect relay'
      : last === c.local + '/api/connect/rpc'
        ? 'Local network'
        : 'Direct HTTPS';
}
export async function encrypted(session: Session, path: string, method: string, body?: unknown) {
  const c = session.connection!;
  const keys = nacl.box.keyPair.fromSecretKey(decode(session.token, 32));
  const peer = decode(c.key, 32);
  const urls = [
    ...new Set(
      [c.local && c.local + '/api/connect/rpc', c.remote && c.remote + '/api/connect/rpc', c.relay].filter(
        Boolean,
      ),
    ),
  ];
  const preferred = recent.get(c.device);
  if (preferred && preferred.until > Date.now())
    urls.sort((a, b) => Number(b === preferred.url) - Number(a === preferred.url));
  for (const url of urls) {
    const requestId = randomUUID();
    const payload = new TextEncoder().encode(
      JSON.stringify({ id: requestId, time: Date.now(), method, path, body }),
    );
    const nonce = getRandomBytes(24);
    const packet = JSON.stringify({
      key: hex(keys.publicKey),
      nonce: hex(nonce),
      box: fromByteArray(nacl.box(payload, nonce, peer, keys.secretKey)),
    });
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      urls.length > 1 && url !== c.relay && method === 'GET' ? 3500 : path.includes("/intelligence/")?60000:20000,
    );
    try {
      if (method !== 'GET' && url !== c.relay && urls.length > 1) {
        const abort = new AbortController(),
          end = setTimeout(() => abort.abort(), 2200);
        try {
          const res = await fetch(url.slice(0, -3) + 'info', {
            signal: abort.signal,
            credentials: 'omit',
            redirect: 'error',
          });
          if (!res.ok || (await res.json()).key !== c.key) continue;
        } catch {
          continue;
        } finally {
          clearTimeout(end);
        }
      }
      const send = () =>
        fetch(url, {
          method: 'POST',
          signal: controller.signal,
          headers: { 'Content-Type': 'application/json' },
          credentials: 'omit',
          redirect: 'error',
          body: packet,
        });
      let r = await send();
      if (method === 'GET' && url === c.relay && r.status === 503) {
        await new Promise((resolve) => setTimeout(resolve, 350));
        r = await send();
      }
      if (!r.ok) {
        if (method === 'GET') continue;
        throw Error('Connection interrupted. Check the result before retrying.');
      }
      const wire = await r.json();
      const raw = nacl.box.open(toByteArray(wire.box), decode(wire.nonce, 24), peer, keys.secretKey);
      if (!raw) throw Error('Could not verify your SET server.');
      const msg = JSON.parse(new TextDecoder().decode(raw));
      if (msg.id !== requestId || typeof msg.status !== 'number') throw Error('Unexpected server response.');
      recent.set(c.device, { url, until: Date.now() + 30000 });
      if (msg.status >= 400)
        throw Object.assign(Error(msg.data?.error || 'Request failed.'), { status: msg.status });
      return msg.data;
    } catch (e) {
      if ((e as any)?.status || method !== 'GET') throw e;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new TypeError('Cannot reach SET. Check the server or your remote connection.');
}
export async function pair(invite: Ticket) {
  const session: Session = {
    origin: 'connect://' + invite.key,
    token: hex(getRandomBytes(32)),
    connection: {
      local: invite.local,
      remote: invite.remote,
      relay: invite.relay,
      key: invite.key,
      workspace: '',
      device: '',
    },
  };
  const data = await encrypted(session, '/pair', 'POST', {
    ticket: invite.ticket,
    label: pairingDevice + ' · ' + new Date().toLocaleDateString(),
  });
  session.userId = data.user_id;
  session.connection!.device = data.id;
  session.connection!.workspace = data.space_id;
  session.origin += '/' + data.space_id;
  if (invite.ticket.length === 8 && data.server) {
    const settings = readQR(
      JSON.stringify({ ...data.server, remote: invite.remote, ticket: '0'.repeat(64) }),
    );
    session.connection!.local = settings.local;
    session.connection!.relay = settings.relay;
  }
  return session;
}
// Accept the dashboard's two groups of four digits, including leading zeros.
// Never truncate a longer value into a different, valid invitation.
export function dashboardCode(value: string) {
  return /^\d{4}\s*\d{4}$/.test(value.trim()) ? value.replace(/\s/g, '') : '';
}

// The dashboard code has not been sent if the initial server check fails.
export class ServerCheckError extends Error {}

export async function manual(host: string, value: string) {
  const remote = serverOrigin(host, false);
  const code = dashboardCode(value);
  if (!remote.startsWith('https://') || !code) throw Error('Enter an HTTPS address and eight digits.');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  let key: string;
  try {
    const req = await fetch(remote + '/api/connect/info', {
      credentials: 'omit', redirect: 'error', signal: controller.signal,
    });
    if (!req.ok) throw Error();
    key = (await req.json()).key;
    decode(key, 32);
  } catch {
    throw new ServerCheckError('Couldn’t verify SET Connect. Your code wasn’t sent. Check the HTTPS address or scan the dashboard QR.');
  } finally {
    clearTimeout(timer);
  }
  return pair({ remote, local: '', relay: '', key, v: 1, ticket: code });
}
