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
const mock = (name) =>
  name === 'expo-crypto'
    ? { getRandomBytes: crypto.randomBytes, randomUUID: crypto.randomUUID }
    : name === './servers'
      ? { serverOrigin: (v) => v }
      : require(name);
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
  )(client, mock, (url, o) => (url.endsWith('/info') ? Response.json({ key: qr.key }) : send(url, o)));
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
