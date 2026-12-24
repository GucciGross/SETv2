// Run only inside the drill's internal test network. Codes arrive on stdin.
// All tokens and routes remain in memory or on the probe's private tmpfs.
import { randomUUID } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as pause } from 'node:timers/promises';
import { checkRelay } from './relay.mjs';

const step = process.argv[2];
const index = Number(process.argv[3]);
const local = 'http://workspace:4000/api';
const file = '/private/drill.json';
let stage = 'startup';
const check = (condition, message) => { if (!condition) throw Error(message); };
async function request(url, key, data, status = 200, method = data ? 'POST' : 'GET') {
  const remote = url.startsWith('https:');
  const result = await fetch(remote ? url : local + url, { method, redirect: 'error',
    signal: AbortSignal.timeout(12000),
    headers: { ...(key && { authorization: 'Bearer ' + key }), ...(data && { 'content-type': 'application/json' }) },
    body: data && JSON.stringify(data) });
  check([status].flat().includes(result.status), 'Expected ' + status + ', received ' + result.status);
  const text = await result.text();
  return text ? JSON.parse(text) : null;
}
async function eventually(fn) {
  const end = Date.now() + 46000;
  do {
    try { if (await fn()) return; } catch { /* a service may still be starting */ }
    await pause(400);
  } while (Date.now() < end);
  throw Error('Timed out');
}
const account = async name => (await request('/auth/register', null,
  { name, email: randomUUID() + '@example.invalid', password: randomUUID() })).token;
const state = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { spaces: [] };
const flags = { browser: true, mobile: false, mcp: true, slack: false };
const rpc = { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} };
const home = { action: 'home' };
async function read(space) {
  const { url, browser, mcp } = space.active;
  await eventually(async () => (await request(url + '/remote', browser, home)).name === space.name);
  const result = await request(url + '/api/mcp', mcp, rpc);
  check(result.result?.tools?.length > 0, 'MCP catalog unavailable');
  check((await request(space.api, state.owner)).link.state === 'Online', 'Not online');
}
async function pair(space, code, domain) {
  const api = space.api;
  const status = await request(api, state.owner);
  check(status.enabled && status.standalone && !status.link, 'Unexpected pairing');
  await request(api + '/pair', state.viewer, { code }, 403);
  await request(api + '/pair', state.owner, { code });
  const { link } = await request(api, state.owner);
  check(new URL(link.url).hostname.endsWith('.' + domain), 'Unexpected operator');
  await request(api + '/channels', state.owner, flags);
  const issue = async (kind, label) => (await request(api + '/devices', state.owner, { kind, label })).key;
  const { url } = link;
  stage = 'issue browser code';
  const key = await issue('browser', 'Browser');
  await eventually(async () => (await request(url + '/remote', key, home, [403, 503]))?.error?.startsWith('Access denied'));
  const browser = (await request(url + '/remote', key, { action: 'pair' })).key;
  await request(url + '/remote', key, home, 401);
  space.active = { url, browser, mcp: await issue('mcp', 'Reader') };
  stage = 'remote read';
  await read(space);
  stage = 'revoke device';
  const other = await issue('browser', 'Revocation test');
  const paired = (await request(url + '/remote', other, { action: 'pair' })).key;
  const device = (await request(api, state.owner)).devices.find(d => d.label === 'Revocation test');
  await request(api + '/devices/' + device.id, state.owner, null, 200, 'DELETE');
  await request(url + '/remote', paired, home, 401);
  if (space.old) {
    await request(url + '/remote', space.old.browser, home, 401);
    await request(url + '/api/mcp', space.old.mcp, rpc, 401);
  }
}
async function disconnect(space) {
  await request(space.api, state.viewer, null, 403, 'DELETE');
  await request(space.api, state.owner, null, 200, 'DELETE');
  const result = await request(space.api, state.owner);
  check(!result.link && result.devices.length === 0, 'Local devices still active');
}
async function run() {
  stage = 'local readiness';
  await eventually(async () => (await request('/ready')).ok);
  stage = 'private DNS';
  const publicHost = await lookup('trainwithset.com').catch(() => null);
  check(!publicHost, 'Public DNS allowed');
  if (step === 'alpha' && index === 0) {
    state.owner = await account('Test owner');
    const member = await request('/auth/register', null, { name: 'Test viewer', email: randomUUID() + '@example.invalid', password: randomUUID() });
    state.viewer = member.token;
    for (const name of ['North books', 'South books']) {
      const path = '/spaces/' + (await request('/spaces', state.owner, { name })).space.id;
      await request(path + '/invite', state.owner, { role: 'viewer', email: member.user.email });
      state.spaces.push({ name, api: path + '/relay' });
    }
  }
  if (step === 'alpha' || step === 'beta') {
    const domain = step + '.example.test';
    stage = 'TLS, status and unpaired wildcard';
    check(await checkRelay('https://' + domain) === domain, 'Wrong operator');
    stage = 'pair and verify workspace ' + (index + 1);
    await pair(state.spaces[index], readFileSync(0, 'utf8').trim(), domain);
    const [first, second] = state.spaces;
    if (index === 1) await request(second.active.url + '/remote', first.active.browser, home, 401);
  } else if (step === 'outage') {
    stage = 'verify standby before disconnect';
    check(await checkRelay('https://beta.example.test') === 'beta.example.test', 'Wrong standby');
    for (const space of state.spaces) {
      stage = 'outage and local disconnect';
      await request(space.active.url + '/remote', space.active.browser, home, 503);
      await disconnect(space);
      space.old = space.active;
    }
  } else if (step === 'restart' || step === 'return') {
    for (const space of state.spaces) {
      stage = 'reconnect and reject previous keys';
      await read(space);
      const old = step === 'return' ? 403 : 503;
      await request(space.old.url + '/remote', space.old.browser, home, old);
      await request(space.old.url + '/api/mcp', space.old.mcp, rpc, old);
      await request(space.active.url + '/remote', space.old.browser, home, 401);
    }
  } else if (step === 'off') {
    for (const space of state.spaces) {
      stage = 'disconnect and revoke';
      await disconnect(space);
      await request(space.active.url + '/remote', space.active.browser, home, 403);
    }
  } else if (step === 'local') {
    for (const space of state.spaces) {
      const status = await request(space.api, state.owner);
      check(!status.enabled && !status.link, 'Connector still active');
    }
  } else throw Error('Unknown test phase');
  const localSpaces = (await request('/spaces', state.owner)).spaces;
  check(state.spaces.every(s => localSpaces.some(row => s.name === row.name)), 'Local workspace lost');
  writeFileSync(file, JSON.stringify(state), { mode: 0o600 });
  console.log('PASS ' + step + (['alpha', 'beta'].includes(step) ? ' workspace ' + (index + 1) : ' · two local workspaces'));
}
run().catch(error => {
  const detail = /^(Expected [0-9,]+, received \d+|Timed out)$/.test(error.message) ? error.message : error.cause?.code;
  console.error('Failed during ' + stage + (detail ? ' (' + detail + ')' : ''));
  process.exitCode = 1;
});
