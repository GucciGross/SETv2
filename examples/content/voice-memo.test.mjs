import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

test('recording bridge separates credentials, previews first and ignores provider messages', async t => {
  const space = randomUUID(), book = randomUUID(), key = randomUUID();
  const dir = await mkdtemp(join(tmpdir(), 'set-bridge-test-'));
  const cli = join(dir, 'fake.mjs'), local = join(dir, 'captions.vtt');
  const label = 'Create a notebook called Maps.';
  await writeFile(cli, `import { writeFileSync } from 'node:fs';
    if (process.env.SET_API_KEY || process.env.DATABASE_URL || process.argv[2] !== 'transcript' ||
        process.argv[4] !== '-o') process.exit(1);
    console.log('provider console message');
    if (process.argv[3] === 'fake_FILE-1') writeFileSync(process.argv[5], '[00:13 - 00:17] Taylor: ${label}');`);
  await writeFile(local, 'WEBVTT\n\n00:14.000 --> 00:17.000\n' + label);
  t.after(async () => { await unlink(cli); await unlink(local); await rmdir(dir); });
  const calls = [];
  const server = createServer(async (req, res) => {
    if (req.headers.authorization !== 'Bearer ' + key || req.method !== 'POST' ||
        !req.url.startsWith('/api/v1/spaces/' + space + '/tools/')) return res.writeHead(403).end();
    let raw = '';
    for await (const data of req) raw += data;
    const { arguments: args } = JSON.parse(raw);
    calls.push({ name: req.url.split('/').pop(), args });
    res.setHeader('Content-Type', 'application/json');
    const result = req.url.endsWith('/preview_voice_memo') ? {
      ...(args.transcript.includes('hold off') && { correctionLine: 2 }),
      tasks: [{ text: label, action: { kind: 'notebook', available: true } },
        { text: 'Update the Desk SOP. Check the radio.', action: { kind: 'update_sop', available: true, reviewOnly: true } }], skipped: 0,
    } : { sourceId: randomUUID(), pageId: randomUUID(), repeated: false };
    res.end(JSON.stringify({ result }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const args = [fileURLToPath(new URL('./voice-memo.mjs', import.meta.url)),
    '--origin', 'http://127.0.0.1:' + server.address().port, '--space', space, '--notebook', book];
  const run = (...more) => promisify(execFile)(process.execPath, [...args, ...more],
    { windowsHide: true, env: { ...process.env, SET_API_KEY: key, PLAUD_CLI_PATH: cli, DATABASE_URL: 'fixture' } });
  const recording = ['--plaud', 'fake_FILE-1', '--title', 'Handover'];
  const { stdout } = await run(...recording, '--actions');
  assert.equal(JSON.parse(stdout).saved, false);
  assert.equal(calls.length, 1);
  assert.doesNotMatch(stdout, /Maps|fake_FILE-1|provider console/);
  assert.ok(!stdout.includes(key));
  assert.equal(calls[0].args.transcript, '[00:13 - 00:17] Taylor: ' + label);
  await run(...recording, '--apply', '--actions', '--tag', 'Storage');
  const saved = calls.at(-1);
  assert.equal(saved.name, 'import_voice_memo');
  assert.equal(saved.args.externalId, 'fake_FILE-1');
  assert.deepEqual(saved.args.tags, ['Storage']);
  assert.deepEqual(saved.args.actions, [{ kind: 'notebook', taskIndex: 0 }]);
  assert.equal(saved.args.tasks.length, 2);
  await run('--file', local, '--apply', '--source', 'voice_memos');
  assert.equal(calls.at(-1).args.origin, 'voice_memos');
  assert.equal(calls.at(-1).args.actions, undefined);
  assert.ok(calls.at(-1).args.transcript.startsWith('WEBVTT'));
  await assert.rejects(run('--plaud', 'empty', '--title', 'No data', '--apply'), /No saved transcript/);
  await assert.rejects(run('--plaud', 'file;&bad', '--title', 'No data', '--apply'), /single Plaud file ID/);
  assert.equal(calls.length, 5);
  await writeFile(local, label + '\nActually, hold off on that.');
  await assert.rejects(run('--file', local, '--actions', '--apply'), /correction on line 2/);
  assert.equal(calls.length, 6);
  assert.equal(calls.at(-1).name, 'preview_voice_memo');
});
