#!/usr/bin/env node
// The kit has no package dependencies. Only the preparation step needs a checkout.
import { createHash, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createReadStream, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkRelay, hostCommand } from './relay.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const compose = 'docker-compose.relay-standalone.yml';
const archive = 'relay-image.tar';
const files = ['Caddyfile.example', 'README.md', compose, 'recover.mjs', archive, 'relay-kit.json', 'relay.mjs'];
const digest = (data) => createHash('sha256').update(data).digest('hex');
const usage = 'Use node recover.mjs verify [manifest-sha256], up <domain>, check <https-origin>, code, list, revoke <route> or stop.';

function run(directory, binary, args, env = process.env, interactive = false) {
  const result = spawnSync(binary, args, { cwd: directory, env, stdio: interactive ? 'inherit' : 'pipe', encoding: 'utf8' });
  if (result.error || result.status !== 0)
    throw Error(binary + ' ' + args[0] + ' failed. Check the local engine, image platform, disk space and project settings.');
  return result.stdout?.trim();
}

export async function sums(directory) {
  const lines = [];
  for (const file of files) {
    const path = join(directory, file);
    if (!lstatSync(path).isFile()) throw Error('Expected a regular file for ' + file);
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(path)) hash.update(chunk);
    lines.push(hash.digest('hex') + '  ' + file);
  }
  return lines.join('\n') + '\n';
}

export async function verify(directory, trusted) {
  const list = readFileSync(join(directory, 'SHA256SUMS'), 'utf8');
  if ((trusted !== undefined && digest(list) !== trusted) || list !== await sums(directory))
    throw Error('Recovery kit checksum mismatch. Get a fresh copy from the trusted operator.');
  const kit = JSON.parse(readFileSync(join(directory, 'relay-kit.json'), 'utf8'));
  if (kit.version !== 1 || !/^set-relay-recovery:[a-f0-9]{32}$/.test(kit.image) ||
      !/^[a-f0-9]{64}$/.test(kit.fingerprint) || !/^linux\/[a-z0-9_]+$/.test(kit.platform))
    throw Error('Unsupported recovery kit.');
  return kit;
}

// Image IDs can denote a manifest or config on different Docker engines.
// Pin the actual ordered filesystem layers and runtime settings as well.
function identify(directory, image) {
  const [item] = JSON.parse(run(directory, 'docker', ['image', 'inspect', image]));
  const { User, Entrypoint, Cmd, Env, WorkingDir } = item.Config;
  if (User !== 'node' || WorkingDir !== '/app' || JSON.stringify(Cmd) !== '["node","dist/relay/standalone.js","serve"]')
    throw Error('Expected the standalone relay image.');
  const platform = item.Os + '/' + item.Architecture;
  const fingerprint = digest(JSON.stringify([platform, item.RootFS.Layers, User, Entrypoint, Cmd, Env, WorkingDir]));
  return { platform, fingerprint, imageId: item.Id };
}

export async function prepare(output) {
  const directory = resolve(output);
  const root = resolve(here, '../..');
  const revision = run(root, 'git', ['rev-parse', 'HEAD']);
  const modified = !!run(root, 'git', ['status', '--porcelain', '--', 'server/relay.Dockerfile',
    'server/package.json', 'server/package-lock.json', 'server/src/relay', 'scripts/ops', compose]);
  const image = 'set-relay-recovery:' + randomBytes(16).toString('hex');
  // An existing directory could contain live configuration or a previous kit.
  mkdirSync(directory, { mode: 0o700 });
  const put = (name, bytes) => writeFileSync(join(directory, name), bytes, { flag: 'wx', mode: 0o600 });
  const template = readFileSync(join(root, compose), 'utf8').replaceAll('\r\n', '\n');
  const offline = template.replace('    build:\n      context: ./server\n      dockerfile: relay.Dockerfile',
    '    image: ' + image + '\n    pull_policy: never');
  if (offline === template || /^\s*build:/m.test(offline)) throw Error('Review the standalone Compose template.');
  run(root, 'docker', ['build', '--provenance=false', '-t', image, '-f', 'server/relay.Dockerfile', 'server'], process.env, true);
  const kit = { version: 1, revision, modified, image, ...identify(directory, image) };
  run(directory, 'docker', ['image', 'save', '-o', archive, image]);
  put('relay-kit.json', JSON.stringify(kit, null, 2) + '\n');
  put(compose, offline);
  for (const name of ['relay.mjs', 'recover.mjs']) put(name, readFileSync(join(here, name)));
  for (const name of ['README.md', 'Caddyfile.example']) put(name, readFileSync(join(here, 'relay-recovery', name)));
  const list = await sums(directory);
  put('SHA256SUMS', list);
  console.log('Prepared ' + kit.platform + ' relay at ' + revision + (modified ? ' with local changes.' : '.'));
  console.log('Store the SHA256SUMS digest separately and verify it before trusting the kit.\n' + digest(list));
}

export function offlineCommand(input, env = process.env) {
  const { args, domain, port } = hostCommand(input, { SET_RELAY_PROJECT: 'set-relay-recovery', ...env });
  const build = args.indexOf('--build');
  if (build !== -1) args.splice(build, 1, '--no-build', '--pull', 'never');
  return { args, domain, port };
}

async function main([action, value, ...extra]) {
  if (!action || action === '--help') return console.log(usage);
  if (extra.length) throw Error(usage);
  if (action === 'check') {
    console.log('Verified wildcard HTTPS and unpaired rejection for ' + await checkRelay(value));
    return;
  }
  if (action === 'verify') {
    const kit = await verify(here, value);
    console.log('Verified ' + kit.platform + ' kit from ' + kit.revision + (kit.modified ? ' with local changes.' : '.'));
    return;
  }
  const { args, domain, port } = offlineCommand([action, value]);
  if (action === 'up') {
    const kit = await verify(here);
    const platform = run(here, 'docker', ['version', '--format', '{{.Server.Os}}/{{.Server.Arch}}']);
    if (platform !== kit.platform) throw Error('Use a recovery host matching ' + kit.platform + '.');
    run(here, 'docker', ['image', 'load', '--input', archive]);
    if (identify(here, kit.image).fingerprint !== kit.fingerprint)
      throw Error('The loaded relay does not match the prepared image.');
  }
  run(here, 'docker', args, { ...process.env, COMPOSE_PROFILES: '', COMPOSE_DISABLE_ENV_FILE: '1',
    SET_RELAY_DOMAIN: domain, SET_RELAY_EDGE_PORT: port }, true);
  if (domain) console.log('Relay ready at 127.0.0.1:' + port + '. Verify DNS and HTTPS before issuing a code.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
