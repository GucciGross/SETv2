const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const ts = require('typescript');
const nacl = require('tweetnacl');
const js = ts.transpileModule(fs.readFileSync(require.resolve('../connect.ts'), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
}).outputText;
const hex = (b) => Buffer.from(b).toString('hex');
const platform = (OS, isPad = false) => (name) => {
  if (name === 'react-native') return { Platform: { OS, isPad } };
  if (name === 'expo-crypto') return { getRandomBytes: crypto.randomBytes, randomUUID: crypto.randomUUID };
  if (name === './servers') return { serverOrigin: (v) => v };
  return require(name);
};

test('new pairings use the device type without a personal device name', () => {
  for (const [os, isPad, expected] of [
    ['ios', true, 'iPad'], ['ios', false, 'iPhone'], ['android', false, 'Android device'],
  ]) {
    const client = {};
    Function('exports', 'require', js)(client, platform(os, isPad));
    assert.equal(client.pairingDevice, expected);
  }
});

test('QR pins server, retries a lost read on the relay, returns home and honors revocation', async (t) => {
  const client = {},
    server = nacl.box.keyPair();
  const local = 'http://192.168.1.2:4000',
    relay = 'https://example.org/v1/r/' + 'a'.repeat(64);
  const qr = { v: 1, key: hex(server.publicKey), ticket: hex(crypto.randomBytes(32)), local, relay };
  let drop = false,
    revoked = false;
  const seen = new Set();
  async function send(url, options) {
    assert.ok(!options.body.includes(qr.ticket));
    const wire = JSON.parse(options.body);
    const peer = Buffer.from(wire.key, 'hex');
    const payload = nacl.box.open(
      Buffer.from(wire.box, 'base64'),
      Buffer.from(wire.nonce, 'hex'),
      peer,
      server.secretKey,
    );
    const req = JSON.parse(Buffer.from(payload).toString());
    if (req.path === '/pair') assert.match(req.body.label, /^iPhone · /);
    assert.ok(!seen.has(req.id));
    seen.add(req.id);
    if (drop && url.startsWith(local)) throw new TypeError('response lost');
    const data = req.path === '/pair' ? { id: 'phone', space_id: 'space', user_id: 'alice' } : { ok: true };
    const nonce = crypto.randomBytes(24);
    const box = nacl.box(
      Buffer.from(JSON.stringify({ id: req.id, status: revoked ? 401 : 200, data })),
      nonce,
      peer,
      server.secretKey,
    );
    return Response.json({ nonce: hex(nonce), box: Buffer.from(box).toString('base64') });
  }
  Function(
    'exports',
    'require',
    'fetch',
    js,
  )(client, platform('ios'), (url, o) => (url.endsWith('/info') ? Response.json({ key: qr.key }) : send(url, o)));
  const read = (opts) => client.readQR(JSON.stringify({ ...qr, ...opts }));
  assert.throws(() => read({ local: 'http://example.org' }));
  assert.throws(() => read({ relay: relay.replace('https', 'http') }));
  assert.throws(() => read({ ticket: '12345678' }));
  const session = await client.pair(read({}));
  const get = () => client.encrypted(session, '/spaces', 'GET');
  await get();
  assert.equal(client.linkLabel(session), 'Local network');
  drop = true;
  await get();
  assert.equal(client.linkLabel(session), 'SET Connect relay');
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 31000);
  drop = false;
  await get();
  assert.equal(client.linkLabel(session), 'Local network');
  revoked = true;
  await assert.rejects(get(), (e) => e.status === 401);
});

test('manual pairing accepts the dashboard format and fails before sending a malformed code', async () => {
  const client = {}, calls = [];
  let info = 'offline';
  const server = nacl.box.keyPair();
  const origin = 'https://study.example.test';
  async function handle(url, options) {
    calls.push(url);
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal);
    if (url === origin + '/api/connect/info') {
      assert.ok(!options.body);
      if (info === 'offline') throw new TypeError('offline');
      if (info === 'invalid') return Response.json({ key: 'bad' });
      return Response.json({ key: hex(server.publicKey) });
    }
    assert.equal(url, origin + '/api/connect/rpc');
    const wire = JSON.parse(options.body);
    const peer = Buffer.from(wire.key, 'hex');
    const bytes = nacl.box.open(Buffer.from(wire.box, 'base64'), Buffer.from(wire.nonce, 'hex'), peer, server.secretKey);
    const request = JSON.parse(Buffer.from(bytes).toString());
    assert.equal(request.path, '/pair');
    assert.equal(request.body.ticket, '00123456');
    assert.match(request.body.label, /^iPad · /);
    const data = { id: 'device', user_id: 'reader', space_id: 'library' };
    const nonce = crypto.randomBytes(24);
    const box = nacl.box(Buffer.from(JSON.stringify({ id: request.id, status: 200, data })), nonce, peer, server.secretKey);
    return Response.json({ nonce: hex(nonce), box: Buffer.from(box).toString('base64') });
  }
  Function('exports', 'require', 'fetch', js)(client, platform('ios', true), handle);
  for (const code of ['00123456', '0012 3456', ' 0012 3456\n']) assert.equal(client.dashboardCode(code), '00123456');
  for (const value of ['1234567', '123456789', '0012x3456', '7654 3210 0']) {
    await assert.rejects(client.manual(origin, value), /eight digits/);
  }
  await assert.rejects(client.manual('http://example.test', '00123456'), /HTTPS/);
  assert.deepEqual(calls, []);
  for (const state of ['offline', 'invalid']) {
    info = state;
    await assert.rejects(client.manual(origin, '0012 3456'), (error) => {
      assert.ok(error instanceof client.ServerCheckError);
      assert.match(error.message, /Check the HTTPS address/);
      return true;
    });
  }
  assert.deepEqual(calls, Array(2).fill(origin + '/api/connect/info'));
  info = 'online';
  const connected = await client.manual(origin, '0012 3456');
  assert.equal(calls.length, 4);
  assert.equal(connected.connection.remote, origin);
  assert.equal(connected.connection.workspace, 'library');
});
