// Pipe one fresh pairing code from the disposable operator CLI into this test.
// Connect only to loopback. The synthetic Host values never require DNS or TLS.
import { createHash, randomBytes } from 'node:crypto';
import { request } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';

const port = Number(process.env.SET_TEST_PORT);
if (process.env.SET_DISPOSABLE_TEST !== '1' || !Number.isInteger(port) || port < 1 || port > 65535)
  throw Error('Set SET_DISPOSABLE_TEST=1 and SET_TEST_PORT for a disposable local standalone relay.');

const domain = 'relay.example.test';
const secret = () => randomBytes(32).toString('hex');
const digest = (value) => createHash('sha256').update(value).digest('hex');
const connector = secret();
const device = secret();
const keyHash = digest(connector);
const host = keyHash.slice(0, 32) + '.' + domain;
let step = 'reading a fresh pairing code from stdin';

// Avoid printing pairing codes, browser credentials, request URLs or response bodies on failure.
const deadline = setTimeout(() => {
  console.error('Timed out while ' + step);
  process.exit(1);
}, 30000);

async function call(target, path, status, body, token) {
  const result = await new Promise((resolve, reject) => {
    const req = request({
      hostname: '127.0.0.1', port, path, method: body ? 'POST' : 'GET', agent: false,
      signal: AbortSignal.timeout(8000),
      headers: {
        host: target,
        ...(body && { 'content-type': 'application/json' }),
        ...(token && { authorization: 'Bearer ' + token }),
      },
    }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        text += chunk;
        if (text.length > 1024 * 1024) req.destroy(Error('Response too large'));
      });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end(body && JSON.stringify(body));
  });
  if (![status].flat().includes(result.status)) throw Error('Unexpected response');
  return result;
}

async function forward() {
  const poll = await call(host, '/v1/poll', 200, {}, connector);
  const { id, packet } = JSON.parse(poll.text);
  if (!id || packet.kind !== 'browser' || packet.token !== device || packet.body.action !== 'home')
    throw Error('Incorrect forwarded packet');
  const reply = { id, response: { status: 200, data: { title: 'Fictional workshop' } } };
  await call(host, '/v1/reply', 403, reply, device);
  await call(host, '/v1/reply', 204, reply, connector);
  await call(host, '/v1/reply', 404, reply, connector);
}

async function browser() {
  // A browser request may arrive just before the connector starts polling.
  for (let attempt = 0; attempt < 20; attempt++) {
    const res = await call(host, '/remote', [200, 503], { action: 'home' }, device);
    if (res.status === 200) {
      if (JSON.parse(res.text).title !== 'Fictional workshop') throw Error('Incorrect reply');
      return;
    }
    await sleep(50);
  }
  throw Error('Connector unavailable');
}

async function run() {
  let input = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) {
    input += chunk;
    if (input.length > 128) throw Error('Invalid input');
  }
  const code = input.trim();
  if (!/^[a-f0-9]{64}$/.test(code)) throw Error('Invalid input');

  step = 'checking standalone status and unknown route rejection';
  const status = JSON.parse((await call(domain, '/api/relay/status', 200)).text);
  if (status.available !== true || status.domain !== domain) throw Error('Wrong operator');
  const unknown = await call(host, '/', 403);
  if (unknown.headers['cache-control'] !== 'no-store' ||
      !unknown.headers['content-security-policy']?.includes("frame-ancestors 'none'"))
    throw Error('Missing relay protections');

  step = 'claiming a route';
  const claim = await call(domain, '/api/relay/claim', 200, { code, keyHash });
  if (JSON.parse(claim.text).url !== 'https://' + host) throw Error('Unexpected route');
  try {
    step = 'checking pairing code replay and host isolation';
    await call(domain, '/api/relay/claim', 403, { code, keyHash: digest(secret()) });
    await call(host, '/api/relay/status', [403, 404]);
    await call(host, '/api/auth/login', 404, {});
    await call(host, '/v1/poll', 403, {});
    await call(host, '/v1/poll', 403, {}, device);
    await call(host, '/remote', 401, { action: 'home' });
    step = 'opening the paired browser portal';
    const portal = await call(host, '/', 200);
    if (!portal.text.includes('/relay.js')) throw Error('Missing relay portal');
    step = 'forwarding a browser request and rejecting an unauthorized or repeated reply';
    await Promise.all([forward(), browser()]);
  } finally {
    await call(domain, '/api/relay/release', 200, {}, connector);
  }
  step = 'checking revocation after release';
  await call(domain, '/api/relay/release', 200, {}, connector);
  await call(domain, '/api/relay/claim', 403, { code, keyHash });
  await call(host, '/', 403);
  await call(host, '/v1/poll', 403, {}, connector);
  await call(host, '/remote', 403, { action: 'home' }, device);
  await call(host, '/api/mcp', 403, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, device);
  console.log('PASS standalone relay pairing, replay protection, host isolation, browser forwarding and release');
}

try {
  await run();
} catch {
  console.error('Standalone relay smoke failed while ' + step);
  process.exitCode = 1;
} finally {
  clearTimeout(deadline);
}
