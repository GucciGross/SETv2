#!/usr/bin/env node
// Node 22. Self-host operator opt-in. No login credentials, pairing or role changes.
import { randomBytes } from 'node:crypto';
import { lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const keys = ['SET_RELAY_CLOUD_URL', 'SET_RELAY_DOMAIN'];
const domainName = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
export async function checkRelay(origin, request = fetch) {
  if (!origin || !URL.canParse(origin) || new URL(origin).origin !== origin || !origin.startsWith('https://'))
    throw Error('Specify a trusted HTTPS origin without a path, trailing slash or credentials.');
  const get = (path) => request(path, { redirect: 'error', signal: AbortSignal.timeout(15000) });
  const response = await get(origin + '/api/relay/status');
  if (!response.ok)
    throw Error('The Cloud server does not expose Relay status. Check the deployed revision.');
  const { available, domain } = await response.json();
  if (available !== true || typeof domain !== 'string' || domain.length > 218 || !domainName.test(domain))
    throw Error('Relay is unavailable on this Cloud server.');
  const route = randomBytes(16).toString('hex');
  const edge = await get('https://' + route + '.' + domain + '/');
  await edge.body?.cancel();
  if (
    edge.status !== 403 ||
    edge.headers.get('cache-control') !== 'no-store' ||
    !edge.headers.get('content-security-policy')?.includes("frame-ancestors 'none'")
  )
    throw Error('Expected the Relay listener to reject an unknown host. Check DNS, HTTPS and routing.');
  return domain;
}

export function configure(text, target) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const rows = text.split(eol);
  const settings = keys.map((key, i) => key + '=' + (target?.[i] ?? ''));
  const from = rows.indexOf('# BEGIN SET Cloud Relay');
  const to = rows.indexOf('# END SET Cloud Relay');
  if (from !== -1 || to !== -1) {
    if (from < 0 || to !== from + 3 || keys.some((key, i) => !rows[from + i + 1].startsWith(key + '=')))
      throw Error('The Relay section was edited. Review it manually.');
    if (target && settings.some((value, i) => value !== rows[from + i + 1]))
      throw Error('Another service is configured. Disconnect the previous workspace before switching.');
    rows.splice(from, 4);
  }
  if (rows.some((line) => /^\s*(?:export\s+)?SET_RELAY_(CLOUD_URL|DOMAIN|EDGE)\s*=/.test(line)))
    throw Error('Existing operator settings found. Manage Relay through the original configuration.');
  if (!target) return rows.join(eol);
  if (rows.at(-1) !== '') rows.push('');
  rows.splice(-1, 0, '# BEGIN SET Cloud Relay', ...settings, '# END SET Cloud Relay');
  return rows.join(eol);
}

async function main([action, origin, ...extra]) {
  if (!['check', 'on', 'off'].includes(action) || extra.length || (action === 'off' && origin))
    throw Error(
      'Usage: node scripts/ops/relay.mjs check|on https://cloud.example.org  or  node scripts/ops/relay.mjs off',
    );
  const domain = action === 'off' ? undefined : await checkRelay(origin);
  if (domain) console.log('Cloud status and wildcard HTTPS rejection verified for *.' + domain);
  if (action === 'check') return;
  if (process.env.SET_DEPLOYMENT_MODE === 'cloud' || keys.some((key) => process.env[key] !== undefined))
    throw Error('Use the self-host environment with no shell overrides for Relay.');
  const file = new URL('../../.env', import.meta.url);
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1) throw Error('Use a regular self-host .env file.');
  const original = readFileSync(file, 'utf8');
  if (original.includes('\uFFFD') || /^\s*SET_DEPLOYMENT_MODE\s*=\s*["']?cloud/m.test(original))
    throw Error('Expected a UTF-8 self-host .env file.');
  const updated = configure(original, domain ? [origin, domain] : null);
  if (updated !== original) {
    const tmp = new URL('.env.relay-' + randomBytes(12).toString('hex'), file);
    writeFileSync(tmp, updated, { flag: 'wx', mode: 0o600 });
    try {
      if (readFileSync(file, 'utf8') !== original) throw Error('Configuration changed. Retry.');
      renameSync(tmp, file);
    } catch (error) {
      unlinkSync(tmp);
      throw error;
    }
  }
  console.log('Configuration ready. Recreate the server with the existing Compose project and overlays.');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2)).catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
