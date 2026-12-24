// Local disposable fixtures only. The account password and API token stay on this PC.
import { createServer } from 'node:http';
import { randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';
import { pairing } from './phone-pairing.mjs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
const host = process.env.SET_PHONE_BIND;
if (process.env.SET_DISPOSABLE_TEST !== '1' || !/^192\.168\.\d{1,3}\.\d{1,3}$/.test(host))
  throw Error('Specify a test LAN address.');
const dir = join(process.env.LOCALAPPDATA, 'SET-Phone-Test');
const [email, password] = readFileSync(join(dir, 'login.txt'), 'utf8').trim().split(/\r?\n/);
if (!/^iphone-[a-f0-9]{6}@example\.test$/.test(email) || !password)
  throw Error('Expected synthetic phone account.');
const base = 'http://127.0.0.1:47961/api';
const info = await fetch(base + '/meta', { redirect: 'error' }).then((r) => r.json());
if (
  info.registrationOpen !== false ||
  info.deployment?.edition !== 'self-hosted' ||
  info.deployment.exposure !== 'private'
)
  throw Error('Check isolated instance.');
const codes = pairing();
let active;
const server = createServer(async (req, res) => {
  const fail = (code = 403) => {
    res.writeHead(code);
    res.end();
  };
  res.setHeader('Cache-Control', 'no-store');
  if (
    !req.socket.remoteAddress?.startsWith(host.slice(0, host.lastIndexOf('.') + 1)) ||
    req.headers.origin ||
    req.headers.host !== host + ':47962'
  )
    return fail();
  if (req.method === 'GET' && req.url === '/api/meta') {
    res.setHeader('Content-Type', 'application/json');
    return res.end(
      JSON.stringify({
        version: info.version,
        deployment: { edition: 'self-hosted' },
        registrationOpen: false,
        phoneFixture: true,
      }),
    );
  }
  if (req.method === 'POST' && ['/pair/start', '/pair/finish'].includes(req.url)) {
    if (
      req.headers['content-type'] !== 'application/json' ||
      !(Number(req.headers['content-length']) <= 1024)
    )
      return fail(400);
    try {
      const chunks = [];
      for await (const part of req) chunks.push(part);
      const input = JSON.parse(Buffer.concat(chunks).toString());
      const result = req.url === '/pair/start' ? codes.start(input.publicKey) : codes.finish(input);
      if (result.status !== 200) return fail(result.status);
      if (result.key) active = { key: result.key, replay: new Set() };
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify(result.data));
    } catch {
      return fail(400);
    }
  }
  if (!active) return fail();
  const session = active;
  const { key, replay, token } = session;
  if (req.method !== 'POST' || req.url !== '/paired' || !(Number(req.headers['content-length']) <= 11000000))
    return fail();
  try {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const bytes = Buffer.from(Buffer.concat(chunks).toString(), 'base64');
    const dec = createDecipheriv('aes-128-gcm', key, bytes.subarray(0, 12));
    dec.setAAD(Buffer.from('request'));
    dec.setAuthTag(bytes.subarray(-16));
    const { id, time, path, method, body } = JSON.parse(
      Buffer.concat([dec.update(bytes.subarray(12, -16)), dec.final()]).toString(),
    );
    if (
      !Number.isSafeInteger(time) ||
      Math.abs(Date.now() - time) > 120000 ||
      !/^[-a-f0-9]{36}$/.test(id) ||
      replay.has(id)
    )
      return fail();
    replay.add(id);
    const route = method + ' ' + path;
    const login = route === 'POST /auth/login';
    const logout = route === 'POST /auth/logout';
    if (
      !login &&
      (!token ||
        (!logout &&
          !/^(GET \/(auth\/me|spaces|spaces\/[a-f0-9-]{36}\/(pages|activity|mytasks|procedure-tasks(\/[a-f0-9-]{36})?|mcp\/agents))|(PATCH|GET) \/pages\/[a-f0-9-]{36}|POST \/spaces\/[a-f0-9-]{36}\/(capture|files))(\?[a-zA-Z0-9_=&]+)?$/.test(
            route,
          )))
    )
      return fail();
    const headers = login ? {} : { Authorization: 'Bearer ' + token };
    let payload;
    if (method !== 'GET') {
      if (path.endsWith('/files')) {
        payload = new FormData();
        payload.append('file', new Blob([Buffer.from(body.data, 'base64')], { type: body.type }), body.name);
      } else {
        headers['Content-Type'] = 'application/json';
        payload = JSON.stringify(login ? { email, password } : body);
      }
    }
    const response = await fetch(base + path, {
      method,
      headers,
      body: payload,
      redirect: 'error',
      signal: AbortSignal.timeout(18000),
    });
    let data = await response.json();
    if (login && response.ok) {
      session.token = data.token;
      data = { user: { id: data.user.id } };
    }
    if (logout && active === session) active = undefined;
    const iv = randomBytes(12),
      cipher = createCipheriv('aes-128-gcm', key, iv);
    cipher.setAAD(Buffer.from('response:' + id));
    res.end(
      Buffer.concat([
        iv,
        cipher.update(JSON.stringify({ status: response.status, data })),
        cipher.final(),
        cipher.getAuthTag(),
      ]).toString('base64'),
    );
  } catch {
    fail();
  }
});
server.requestTimeout = 20000;
server.maxConnections = 12;
server.listen(47962, host);
setTimeout(
  () => {
    codes.close();
    server.close();
  },
  6 * 60 * 60 * 1000,
);
