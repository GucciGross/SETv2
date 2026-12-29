import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { encrypt, input } from './snapshot/process.mjs';

const cli = fileURLToPath(new URL('./snapshot.mjs', import.meta.url));
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const available = ['age', 'age-keygen'].every(
  (command) => spawnSync(command, ['--version'], { windowsHide: true }).status === 0,
);

test(
  'identify the failed verification step without printing secrets or paths',
  {
    skip: !available && 'Install age and age-keygen for this check.',
  },
  async (t) => {
    const directory = mkdtempSync(join(tmpdir(), 'set-snapshot-'));
    t.after(() => {
      for (const file of readdirSync(directory)) unlinkSync(join(directory, file));
      rmdirSync(directory);
    });
    function key(name) {
      const identity = join(directory, name);
      assert.equal(spawnSync('age-keygen', ['-o', identity], { windowsHide: true }).status, 0);
      return identity;
    }
    const identity = key('personal');
    const other = key('unrelated');
    const publicKey = spawnSync('age-keygen', ['-y', identity], { windowsHide: true, encoding: 'utf8' });
    assert.equal(publicKey.status, 0);
    const save = (name, data) => encrypt(input(data), publicKey.stdout.trim(), join(directory, name));
    const manifest = {
      format: 'set-local-snapshot-v1',
      database: await save('database.dump.age', 'fictional database'),
      volume: await save('data.tar.gz.age', 'fictional uploads'),
      inventory: {},
      images: {},
    };
    await save('manifest.json.age', JSON.stringify(manifest));
    const fingerprint = sha(readFileSync(join(directory, 'manifest.json.age')));
    function verify(file, digest, error) {
      const result = spawnSync(process.execPath, [cli, 'verify', directory, file, digest], {
        windowsHide: true,
        encoding: 'utf8',
      });
      assert.equal(result.status, error ? 1 : 0);
      for (const secret of [directory, publicKey.stdout.trim(), fingerprint, 'AGE-SECRET', 'fictional'])
        assert.ok(!(result.stdout + result.stderr).includes(secret));
      if (error) assert.ok(result.stderr.includes(error));
      else assert.match(result.stdout, /Verified both/);
    }
    verify(identity, fingerprint);
    verify(other, fingerprint, 'identity file');
    verify(identity, '0'.repeat(64), 'original fingerprint');
    for (const name of ['database.dump.age', 'data.tar.gz.age', 'manifest.json.age']) {
      const path = join(directory, name);
      const original = readFileSync(path);
      const damaged = Buffer.from(original);
      damaged[Math.floor(damaged.length / 2)] ^= 1;
      writeFileSync(path, damaged);
      verify(identity, fingerprint, name.startsWith('manifest') ? 'original fingerprint' : name);
      writeFileSync(path, original);
    }
    verify(identity, fingerprint);
  },
);
