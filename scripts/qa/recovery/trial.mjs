// Synthetic restore only. No caller-supplied endpoints, keys, archive, projects or service profiles.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.env.SET_DISPOSABLE_TEST !== '1' || process.argv.length !== 2)
  throw Error('Run only with SET_DISPOSABLE_TEST=1 and no arguments.');
const budgets = { recovery: 180, restart: 90, p95: 500, failures: 0 };
const here = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(here, '../../..');
const base = 'set-training-test-recovery-' + randomBytes(6).toString('hex');
const image = base + '-api';
const baseline = 'd6f93691d56f255cb800fd60cf0faef37bafb597';
const projects = [];
const privateDir = mkdtempSync(join(tmpdir(), 'set-rehearsal-'));
const backup = join(privateDir, 'restore.bin');
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  /^(path|home|userprofile|appdata|localappdata|systemroot|temp|tmp|programfiles)$/i.test(key)));
Object.assign(env, { COMPOSE_PROFILES: '', COMPOSE_DISABLE_ENV_FILE: '1', RECOVERY_IMAGE: image });
let phase = 'verify checkout';
function command(binary, args, input, keys = {}) {
  const r = spawnSync(binary, args, { cwd: root, input, env: { ...env, ...keys }, timeout: 600_000, maxBuffer: 64 << 20 });
  if (r.status !== 0) {
    const reason = r.stderr?.toString().match(/^PROBE [a-z0-9 ,_.=-]+$/im)?.[0];
    throw Error(reason || 'Local ' + binary + ' ' + args[0] + ' failed');
  }
  return r.stdout;
}
const docker = (...args) => command('docker', args).toString().trim();
const seconds = start => +((performance.now() - start) / 1000).toFixed(2);
function start(name, keys, runtime = image) {
  const project = base + '-' + name;
  for (const kind of [['ps', '-a'], ['volume', 'ls'], ['network', 'ls']])
    assert(!docker(...kind, '-q', '--filter', 'name=' + project));
  const dc = (args, data) => command('docker', ['compose', '-f', join(here, 'compose.yml'), '-p', project, ...args], data,
    { ...keys, RECOVERY_IMAGE: runtime });
  const exec = (service, args, data) => dc(['exec', '-T', service, ...args], data);
  const stop = () => dc(['stop', '-t', '4']);
  projects.push(stop);
  dc(['up', '--no-build', '-d', '--wait']);
  const install = () => exec('probe', ['sh', '-ec', 'cat > /app/restore-probe.mjs'], readFileSync(join(here, 'probe.mjs')));
  install();
  const upgrade = () => {
    runtime = image;
    dc(['up','--no-build','--no-deps','--force-recreate','-d','probe']);
    install();
  };
  const probe = (step, sample, objects = [], baselineColumns) => {
    phase = name + ' ' + step;
    const result = exec('probe', ['node', '/app/restore-probe.mjs', step], JSON.stringify({ sample, objects, baselineColumns,
      accessKeyId: keys.RUSTFS_ACCESS_KEY, secretAccessKey: keys.RUSTFS_SECRET_KEY }));
    const line = result.toString().split('\n').find(s => s.startsWith('RESULT '));
    assert(line);
    return JSON.parse(line.slice(7));
  };
  return { probe, stop, exec, upgrade, restart: () => dc(['restart', '-t', '5', 'db', 'objects', 'probe']) };
}

// A single authenticated envelope binds the dump, volume, bucket and keys
// to the same write-free cut. The test wrapping key never enters the bundle.
const wrap = randomBytes(32);
const magic = Buffer.from('SET synthetic recovery v1');
function seal(data) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', wrap, nonce);
  cipher.setAAD(magic);
  const sealed = Buffer.concat([cipher.update(JSON.stringify(data)), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), sealed]);
}
function open(bytes, key = wrap) {
  const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
  decipher.setAAD(magic);
  decipher.setAuthTag(bytes.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString());
}
function compare(expected, row, label) {
  for (const table of Object.keys(expected.inventory)) {
    if (row.inventory[table] !== expected.inventory[table]) throw Error('PROBE changed table ' + table);
  }
  assert.deepEqual(row.inventory, expected.inventory);
  assert.equal(row.denied, expected.denied);
  assert.equal(row.authorized, expected.authorized);
  assert(row.denied > 0 && row.authorized > 0);
  console.log('PASS ' + label + ' | ' + row.rows + ' rows, ' + row.media + ' media, ' +
    row.authorized + ' allowed and ' + row.denied + ' denied controls');
}

try {
  console.log('Source ' + command('git', ['rev-parse', 'HEAD']).toString().trim() + ' with local changes');
  console.log('Limits | recovery 180 s, restart 90 s, p95 500 ms, zero errors and zero lost records');
  phase = 'build baseline from pinned tree';
  command('docker', ['build','--target','runtime','-t',image + '-baseline','-'],
    command('git', ['archive','--format=tar',baseline + ':server']));
  console.log('Baseline ' + baseline + ' | ' + docker('image','inspect','--format','{{.Id}}',image + '-baseline'));
  phase = 'build runtime';
  docker('build', '--target', 'runtime', '-t', image, 'server');
  console.log('Runtime ' + docker('image', 'inspect', '--format', '{{.Id}}', image));
  const key = (length = 32) => randomBytes(length).toString('hex');
  phase = 'create source project';
  const keys = { POSTGRES_PASSWORD: key(), JWT_SECRET: key(), RUSTFS_ACCESS_KEY: key(9), RUSTFS_SECRET_KEY: key(16) };
  const original = start('source', keys, image + '-baseline');
  const ids = Array.from({ length: 4 }, (_, index) => ({ id: randomUUID(), object: index >= 2 }));
  const prior = original.probe('seed', ids);
  phase = 'upgrade server';
  original.upgrade();
  const migrated = original.probe('migrate', prior.sample, [], prior.columns);
  compare(prior, migrated, 'migration from 146 through ' + migrated.schema);
  console.log('PASS older Content API grants retired and replaced with the original course scope');
  const reference = original.probe('inventory', migrated.sample);
  assert.equal(reference.objects.length, 2);
  console.log('PASS source inventory | 4 workspaces, 2 local files, 2 bucket objects, 4 prior receipts');
  phase = 'create encrypted backup';
  const dump = original.exec('db', ['pg_dump', '-U', 'set', '-d', 'set', '-Fc', '--no-owner', '--no-privileges']);
  const data = original.exec('probe', ['tar', '-czf', '-', '-C', '/app/data', '.']);
  writeFileSync(backup, seal({ keys, objects: reference.objects, dump: dump.toString('base64'),
    data: data.toString('base64') }), { mode: 0o600, flag: 'wx' });
  const damaged = readFileSync(backup);
  damaged[damaged.length - 1] ^= 1;
  assert.throws(() => open(damaged));
  assert.throws(() => open(readFileSync(backup), randomBytes(32)));
  console.log('PASS damaged backup and wrong key rejected before restore');
  original.stop();
  projects.shift();
  phase = 'restore to new volumes';
  const then = performance.now();
  const copy = open(readFileSync(backup));
  const destination = start('target', copy.keys);
  destination.exec('db', ['pg_restore', '-U', 'set', '-d', 'set', '--exit-on-error', '--single-transaction',
    '--no-owner', '--no-privileges'], Buffer.from(copy.dump, 'base64'));
  destination.exec('probe', ['tar', '-xzf', '-', '-C', '/app/data'], Buffer.from(copy.data, 'base64'));
  const restored = destination.probe('restore', migrated.sample, copy.objects);
  compare(reference, restored, 'restored database, keys, local files and private bucket');
  const recovery = seconds(then);
  phase = 'restart destination';
  const restartStart = performance.now();
  destination.restart();
  const restarted = destination.probe('restart', migrated.sample);
  compare(reference, restarted, 'restart and idempotent migration');
  const restart = seconds(restartStart);
  const measured = destination.probe('load', migrated.sample);
  compare(reference, measured, 'after concurrent reads');
  const { calls, p95, unexpected, refusals } = measured.load;
  console.log('Recovery ' + recovery + ' s | restart ' + restart + ' s | lost records 0');
  console.log('12 clients | ' + calls + ' calls | ' + refusals + ' intentional denials | ' +
    unexpected + ' unexpected (' + (100 * unexpected / calls).toFixed(2) + '%) | p95 ' + p95 + ' ms');
  phase = 'check budgets';
  assert.equal(calls, 600);
  assert.equal(refusals, 120);
  assert.equal(unexpected, budgets.failures);
  assert(p95 <= budgets.p95 && recovery <= budgets.recovery && restart <= budgets.restart);
  console.log('PASS all local budgets');
} catch (error) {
  // Do not leak raw subprocess failures, account details or fixture tokens.
  const detail = /^PROBE [a-z0-9 ,_.=-]+$/i.test(error.message) ? ' | ' + error.message : '';
  console.error('FAIL ' + phase + detail);
  process.exitCode = 1;
} finally {
  wrap.fill(0);
  for (const stop of projects) {
    try { stop(); } catch { console.error('Could not stop a disposable project under ' + base); process.exitCode = 1; }
  }
  rmSync(privateDir, { force: true, recursive: true });
}
