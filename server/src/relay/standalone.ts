import { mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { createEdge } from './edge.js';
import { digest, domain, hex, isRelayDomain, secret } from './protocol.js';

const routePattern = /^[a-f0-9]{32}$/;
const claim = z.object({ code: hex, keyHash: hex }).strict();
const lifetime = 10 * 60_000;

// A single operator on a private volume. The operator CLI is the only way to
// issue a pairing code or administer other routes. No public admin listener.
export class RelayStore {
  private readonly folder: string;
  constructor(
    root: string,
    readonly hostname: string,
  ) {
    if (!isRelayDomain(hostname)) throw new Error('Set a dedicated relay domain, such as relay.example.org.');
    this.folder = join(root, hostname);
    mkdirSync(this.folder, { recursive: true, mode: 0o700 });
  }

  private read(name: string) {
    try {
      return readFileSync(join(this.folder, name), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }

  issue(now = Date.now()) {
    const code = secret();
    const tmp = join(this.folder, '.pair-' + secret());
    writeFileSync(tmp, digest(code) + ' ' + (now + lifetime), { mode: 0o600, flag: 'wx' });
    renameSync(tmp, join(this.folder, 'pair'));
    return code;
  }

  // Consume the code and publish a route synchronously on the single server
  // process. A failed write can cost a code but can never re-enable it.
  claim(code: string, keyHash: string, now = Date.now()) {
    const [expected, expires] = this.read('pair')?.split(' ') ?? [];
    if (!hex.safeParse(keyHash).success || expected !== digest(code) || !(Number(expires) > now)) return;
    const route = keyHash.slice(0, 32);
    if (this.read(route) !== undefined) return;
    unlinkSync(join(this.folder, 'pair'));
    writeFileSync(join(this.folder, route), keyHash, { mode: 0o600, flag: 'wx' });
    return 'https://' + route + '.' + this.hostname;
  }

  valid(route: string, key?: string) {
    if (!routePattern.test(route)) return false;
    const hash = this.read(route);
    return !!hash && hex.safeParse(hash).success && hash.startsWith(route) && (!key || digest(key) === hash);
  }

  routes() {
    return readdirSync(this.folder).filter((route) => routePattern.test(route));
  }

  revoke(route: string) {
    if (!routePattern.test(route)) throw Error('Provide the 32-character route from host list.');
    try {
      unlinkSync(join(this.folder, route));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
}

export function standaloneRelay(store: RelayStore) {
  const app = createEdge(async (route, key) => store.valid(route, key), store.hostname);
  app.register(async (control) => {
    control.addHook('onRequest', async (req, reply) => {
      reply.header('Cache-Control', 'no-store');
      if (req.hostname !== store.hostname || req.headers.origin) return reply.code(403).send();
    });
    control.get('/api/relay/status', async () => ({
      available: true,
      domain: store.hostname,
      standalone: true,
    }));
    control.post('/api/relay/claim', { bodyLimit: 512 }, async (req, reply) => {
      const parsed = claim.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send();
      const url = store.claim(parsed.data.code, parsed.data.keyHash);
      if (!url) return reply.code(403).send();
      return { url };
    });
    control.post('/api/relay/release', { bodyLimit: 512 }, async (req, reply) => {
      const key = req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
      if (!key) return reply.code(401).send();
      const route = digest(key).slice(0, 32);
      if (store.valid(route, key)) store.revoke(route);
      return { ok: true };
    });
  });
  return app;
}

async function main([command, route, ...extra]: string[]) {
  process.umask(0o077);
  const store = new RelayStore(process.env.SET_RELAY_DATA || './data/relay', domain);
  if (extra.length || (command !== 'revoke' && route)) throw Error('Unexpected arguments.');
  switch (command) {
    case 'code':
      console.log(store.issue());
      return;
    case 'list':
      console.log('Operator https://' + domain);
      for (const id of store.routes()) console.log(id + '  https://' + id + '.' + domain);
      return;
    case 'revoke':
      store.revoke(route ?? '');
      return;
    case 'serve': {
      const app = standaloneRelay(store);
      await app.listen({ host: process.env.SET_RELAY_BIND || '127.0.0.1', port: 8790 });
      const close = () => void app.close();
      process.once('SIGINT', close);
      process.once('SIGTERM', close);
      return;
    }
    default:
      throw Error('Expected serve, code, list or revoke.');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2)).catch(() => {
    console.error('Relay command failed. Check the domain, route, private volume and listener.');
    process.exitCode = 1;
  });
