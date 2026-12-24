#!/usr/bin/env node
// Node 22. Self-host operator opt-in. No login credentials, pairing or role changes.
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const keys = ['SET_RELAY_CLOUD_URL', 'SET_RELAY_DOMAIN'];
const domainName = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
export async function checkRelay(origin, request = fetch) {
  if (!origin || !URL.canParse(origin) || new URL(origin).origin !== origin || !origin.startsWith('https://'))
    throw Error('Specify a trusted HTTPS origin without a path, trailing slash or credentials.');
  const get = async (path, wildcard = false) => {
    try {
      return await request(path, { redirect: 'error', signal: AbortSignal.timeout(15000) });
    } catch {
      throw Error(wildcard
        ? 'The operator answered but wildcard HTTPS failed. Check wildcard DNS, certificate coverage and proxy redirects.'
        : 'Cannot reach the operator status endpoint. Check DNS, outbound HTTPS and the certificate chain.');
    }
  };
  const response = await get(origin + '/api/relay/status');
  if (!response.ok)
    throw Error('This server does not expose Relay status. Check the operator address and deployed revision.');
  const { available, domain } = await response.json().catch(() => {
    throw Error('Expected Relay status JSON. Check the operator domain and proxy upstream.');
  });
  if (available !== true || typeof domain !== 'string' || domain.length > 218 || !domainName.test(domain))
    throw Error('Relay is unavailable on this server.');
  const route = randomBytes(16).toString('hex');
  const edge = await get('https://' + route + '.' + domain + '/', true);
  await edge.body?.cancel();
  if (
    edge.status !== 403 ||
    edge.headers.get('cache-control') !== 'no-store' ||
    !edge.headers.get('content-security-policy')?.includes("frame-ancestors 'none'")
  )
    throw Error('Expected the Relay listener to reject an unknown host. Check wildcard routing, Host preservation and proxy caching.');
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

const usage = `Run on the public relay host (Docker Compose required):
  node scripts/ops/relay.mjs host up relay.example.org
  node scripts/ops/relay.mjs host prepare <new-directory>
  node scripts/ops/relay.mjs host code
  node scripts/ops/relay.mjs host list
  node scripts/ops/relay.mjs host revoke <route>
  node scripts/ops/relay.mjs host stop

Run on the workspace server:
  node scripts/ops/relay.mjs check https://relay.example.org
  node scripts/ops/relay.mjs on https://relay.example.org
  node scripts/ops/relay.mjs off
See docs/CLOUD_RELAY.md for HTTPS setup and switching operators.`;

// Keep the operator in a dedicated project. Never load a workspace .env,
// attach its database, or append an overlay to a running SET installation.
export function hostCommand([action, value, ...extra], env = process.env) {
  const project = env.SET_RELAY_PROJECT || 'set-relay';
  const port = env.SET_RELAY_EDGE_PORT || '8790';
  if (!/^set-relay(?:-[a-z0-9-]+)?$/.test(project) || !/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535)
    throw Error('Use a dedicated set-relay project name and a valid loopback port.');
  if (extra.length || !['up', 'code', 'list', 'revoke', 'stop'].includes(action)) throw Error(usage);
  if (action === 'up') {
    if (!value || !domainName.test(value) || value.length > 218)
      throw Error('Specify a domain like relay.example.org, without https:// or *.');
  } else if (action === 'revoke') {
    if (!/^[a-f0-9]{32}$/.test(value ?? '')) throw Error('Specify the route from host list.');
  } else if (value !== undefined) throw Error(usage);
  const args = ['compose', '-p', project, '-f', 'docker-compose.relay-standalone.yml'];
  if (action === 'up') args.push('up', '-d', '--build', '--wait', 'relay');
  else if (action === 'stop') args.push('stop', 'relay');
  else args.push('exec', '-T', 'relay', 'node', 'dist/relay/standalone.js', action, ...(value ? [value] : []));
  return { args, port, domain: action === 'up' ? value : '' };
}

function host(input) {
  const { args, port, domain } = hostCommand(input);
  const result = spawnSync('docker', args, {
    cwd: fileURLToPath(new URL('../../', import.meta.url)),
    stdio: 'inherit',
    env: {
      ...process.env,
      COMPOSE_DISABLE_ENV_FILE: '1',
      COMPOSE_PROFILES: '',
      SET_RELAY_DOMAIN: domain,
      SET_RELAY_EDGE_PORT: port,
    },
  });
  if (result.error || result.status !== 0)
    throw Error('Relay operator command failed. Check Docker Compose and the dedicated relay project.');
  if (domain)
    console.log(`Local relay ready on 127.0.0.1:${port}.
Proxy HTTPS for ${domain} and *.${domain} here, preserving Host.
Verify from the workspace server with node scripts/ops/relay.mjs check https://${domain}
Then run node scripts/ops/relay.mjs host code here in a private terminal.`);
}

async function main([action, ...params]) {
  if (action === 'host' && params[0] === 'prepare') {
    if (params.length !== 2) throw Error(usage);
    const { prepare } = await import('./recover.mjs');
    return prepare(params[1]);
  }
  if (action === 'host') return host(params);
  if (!action || action === '--help') return console.log(usage);
  const [origin, ...extra] = params;
  if (!['check', 'on', 'off'].includes(action) || extra.length || (action === 'off' && origin)) throw Error(usage);
  const domain = action === 'off' ? undefined : await checkRelay(origin);
  if (domain) console.log('Relay status and wildcard HTTPS rejection verified for *.' + domain);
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
