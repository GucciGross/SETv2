#!/usr/bin/env node
// Encrypted offline backup for the standard local Compose installation.
// Use an independently recorded manifest fingerprint. See docs/RECOVERY.md.
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { mkdirSync, lstatSync, realpathSync, readFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { collect, encrypt, decrypt, input, sink, run } from './snapshot/process.mjs';
import { installation } from './snapshot/installation.mjs';

const usage = `Run with Node 22 from your SET installation
  node scripts/ops/snapshot.mjs status PROJECT
  node scripts/ops/snapshot.mjs create PROJECT NEW_DIRECTORY AGE_RECIPIENT
  node scripts/ops/snapshot.mjs verify DIRECTORY IDENTITY_FILE FINGERPRINT
  node scripts/ops/snapshot.mjs restore NEW_PROJECT DIRECTORY IDENTITY_FILE FINGERPRINT

Stop writers during backup. Restore only to an empty, isolated Compose project.
Keep the fingerprint and original operator secrets separately from the backup.`;
const format = 'set-local-snapshot-v1';
const files = { database: 'database.dump.age', volume: 'data.tar.gz.age', manifest: 'manifest.json.age' };
const path = (dir, key) => join(dir, files[key]);

function fingerprint(dir) {
  const file = path(dir, 'manifest');
  if (lstatSync(file).size > 128 * 1024) throw Error('Invalid backup manifest.');
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}
function outside(dir) {
  const location = join(realpathSync(dirname(resolve(dir))), basename(resolve(dir)));
  const local = relative(realpathSync('.'), location);
  if (!local.startsWith('..' + sep) && !/^[A-Za-z]:[\\/]/.test(local)) {
    throw Error('Use a new directory outside the installation.');
  }
  return location;
}
async function create(project, target, recipient) {
  if (!/^age1[a-z0-9]{50,4096}$/.test(recipient)) throw Error('Provide a native public age recipient.');
  run('age', ['--version']);
  const dir = outside(target);
  const source = installation(project);
  const state = source.stopped();
  const status = source.status();
  if (status.bucketFiles)
    throw Error('This installation uses bucket files. Use a coordinated database, data and bucket backup.');
  if (!status.migration) throw Error('Run the SET migrations before taking a snapshot.');
  mkdirSync(dir, { mode: 0o700 });
  const inventory = await source.inventory();
  const database = await encrypt(source.dump, recipient, path(dir, 'database'));
  const volume = await encrypt(source.archive, recipient, path(dir, 'volume'));
  if (
    !database.bytes ||
    !volume.bytes ||
    !isDeepStrictEqual(inventory, await source.inventory()) ||
    state !== source.stopped()
  ) {
    throw Error('Installation changed during capture. Keep writers stopped and retry in a new directory.');
  }
  const record = {
    format,
    createdAt: new Date().toISOString(),
    images: source.images,
    inventory,
    database,
    volume,
  };
  await encrypt(input(JSON.stringify(record)), recipient, path(dir, 'manifest'));
  console.log('Encrypted snapshot created. Record this fingerprint separately and run verify.');
  console.log(fingerprint(dir));
}
async function verify(dir, identity, expected) {
  for (const key in files)
    if (!lstatSync(path(dir, key)).isFile()) throw Error('Expected three regular backup files.');
  if (fingerprint(dir) !== expected)
    throw Error(
      'Manifest differs from the original fingerprint. Check the backup date and your separately recorded fingerprint.',
    );
  const manifest = collect();
  try {
    await decrypt(path(dir, 'manifest'), identity, manifest.output);
  } catch {
    throw Error(
      'Could not open the backup manifest. Check that age is installed and the identity file matches this backup.',
    );
  }
  const record = manifest.json();
  if (record.format !== format || !record.database || !record.volume || !record.inventory || !record.images) {
    throw Error('Unrecognized backup format.');
  }
  for (const key of ['database', 'volume']) {
    try {
      await decrypt(path(dir, key), identity, sink(), record[key]);
    } catch {
      throw Error(
        'Could not verify ' +
          files[key] +
          '. Check file access and retrieve an intact copy from the same backup.',
      );
    }
  }
  console.log('Verified both encrypted archives and the original manifest.');
  return record;
}
async function restore(project, dir, identity, expected) {
  // Do not start any service or touch target data before validating both payloads.
  const record = await verify(dir, identity, expected);
  const target = installation(project);
  if (!isDeepStrictEqual(record.images, target.images))
    throw Error('Recreate the empty target with the original db and server images.');
  await target.checkEmpty();
  await decrypt(path(dir, 'volume'), identity, target.extract, record.volume);
  target.stopped(true);
  await decrypt(path(dir, 'database'), identity, target.load, record.database);
  if (!isDeepStrictEqual(record.inventory, await target.inventory())) {
    throw Error('Restored rows or files differ. Keep the target offline and investigate.');
  }
  target.stopped(true);
  console.log('Restored and compared database rows, sequences and files. The server remains unstarted.');
  console.log(
    'Review operator keys and outbound connections before running the isolated application checks.',
  );
}

const [action, ...args] = process.argv.slice(2);
try {
  if (action === 'status' && args.length === 1)
    console.log(JSON.stringify(installation(...args).status(), null, 2));
  else if (action === 'create' && args.length === 3) await create(...args);
  else if (action === 'verify' && args.length === 3) await verify(...args);
  else if (action === 'restore' && args.length === 4) await restore(...args);
  else if (action === '--help') console.log(usage);
  else throw Error(usage);
} catch (error) {
  // Filesystem and parser exceptions can contain paths or contents.
  console.error(
    error instanceof SyntaxError || error.code
      ? 'Check directory and identity-file permissions, backup files, installation and available space.'
      : error.message,
  );
  if (action === 'restore')
    console.error('Leave the target offline. Use a fresh project for any further restore attempt.');
  process.exitCode = 1;
}
