import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { digest, secret } from '../src/relay/protocol.js';
import { RelayStore, standaloneRelay } from '../src/relay/standalone.js';

const host = 'relay.example.test';
test('a private relay binds codes to the operator and keeps only digests across restarts', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'set-operator-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.throws(() => new RelayStore(root, '../other'));
  const first = new RelayStore(root, host);
  const stale = first.issue(0),
    key = secret(),
    hash = digest(key),
    route = hash.slice(0, 32);
  assert.equal(first.claim(stale, hash, 600_000), undefined);
  const replaced = first.issue(),
    current = first.issue();
  assert.equal(first.claim(replaced, hash), undefined);
  assert.equal(first.claim(current, hash), 'https://' + route + '.' + host);
  assert.equal(first.claim(current, digest(secret())), undefined);
  const second = new RelayStore(root, host);
  assert.deepEqual(second.routes(), [route]);
  assert.equal(second.valid(route, key), true);
  assert.equal(second.valid(route, secret()), false);
  assert.equal(new RelayStore(root, 'other.example.test').valid(route, key), false);
  assert.deepEqual(readdirSync(join(root, host)), [route]);
  assert.equal(readFileSync(join(root, host, route), 'utf8'), hash);
  assert.throws(() => second.revoke('../pair'));
  second.revoke(route);
  assert.equal(first.valid(route), false);
  assert.deepEqual(first.routes(), []);
});

test('pairing requires an operator code and the private edge only permits an authorized connector', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'set-operator-'));
  const store = new RelayStore(root, host);
  const app = standaloneRelay(store);
  t.after(async () => {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  });
  const post = (path: string, payload: object, headers: Record<string, string> = {}) =>
    app.inject({ method: 'POST', url: '/api/relay/' + path, headers: { host, ...headers }, payload });
  const code = store.issue(),
    key = secret(),
    keyHash = digest(key),
    route = keyHash.slice(0, 32);
  const address = route + '.' + host;
  const get = (host: string, url: string) => app.inject({ method: 'GET', url, headers: { host } });
  assert.deepEqual((await get(host, '/api/relay/status')).json(), {
    domain: host,
    available: true,
    standalone: true,
  });
  assert.equal((await get(address, '/api/relay/status')).statusCode, 403);
  assert.equal((await get(address, '/')).statusCode, 403);
  assert.equal((await post('code', {})).statusCode, 404);
  assert.equal((await post('claim', { code, keyHash }, { origin: 'https://elsewhere.example' })).statusCode, 403);
  assert.equal((await post('claim', { code, keyHash }, { host: address })).statusCode, 403);
  assert.equal((await post('claim', { code: secret(), keyHash })).statusCode, 403);
  const claims = await Promise.all([post('claim', { code, keyHash }), post('claim', { code, keyHash })]);
  assert.deepEqual(claims.map((r) => r.statusCode).sort(), [200, 403]);
  assert.equal((await get(address, '/')).statusCode, 200);
  assert.equal((await post('release', {})).statusCode, 401);
  assert.equal((await post('release', {}, { authorization: 'Bearer ' + secret() })).statusCode, 200);
  assert.equal((await get(address, '/')).statusCode, 200);
  assert.equal((await post('release', {}, { authorization: 'Bearer ' + key })).statusCode, 200);
  assert.equal((await get(address, '/')).statusCode, 403);
});
