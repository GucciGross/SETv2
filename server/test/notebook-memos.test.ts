import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import Fastify from 'fastify';
import multipart from '@fastify/multipart';
import { config } from '../src/config.js';
import { pool } from '../src/db.js';
import { signToken } from '../src/lib/tokens.js';
import { ragRoutes } from '../src/rag/routes.js';

test('voice memo preview checks the notebook and returns editable text without writing', async t => {
  const app = Fastify();
  const prior = { jwtSecret: config.jwtSecret, transcribe: config.transcribe, bootstrapLlm: config.bootstrapLlm };
  const endpoint = 'https://speech.example.test';
  Object.assign(config, { jwtSecret: randomUUID(), transcribe: { model: 'fixture' }, bootstrapLlm: {} });
  t.after(async () => { Object.assign(config, prior); await app.close(); });
  await app.register(multipart);
  await app.register(ragRoutes);
  const user = { id: randomUUID(), name: 'Reader', email: 'reader@example.test' };
  const space = randomUUID(), book = randomUUID();
  let role = 'viewer';
  const writes: string[] = [];
  t.mock.method(pool, 'query', async (sql: string, args: string[]) => {
    if (sql.startsWith('SELECT space_id FROM notebooks') && args[0] === book) return { rows: [{ space_id: space }] };
    if (sql.includes('FROM memberships WHERE user_id')) {
      assert.deepEqual(args, [user.id, space]);
      return { rows: [{ role }] };
    }
    if (/INSERT|DELETE|UPDATE/.test(sql)) writes.push(sql);
    return { rows: [] };
  });
  let result = new Response('Private provider error', { status: 503 });
  const files: File[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    assert.equal(url, endpoint + '/audio/transcriptions');
    files.push((options.body as FormData).get('file') as File);
    return result;
  });
  const token = signToken(user);
  async function submit(names = ['Private name.m4a'], action = 'transcribe/preview') {
    const form = new FormData();
    for (const name of names) form.append('files', new Blob(['fixture audio'], { type: 'audio/mp4' }), name);
    const request = new Request('https://example.test', { method: 'POST', body: form });
    return app.inject({ url: '/notebooks/' + book + '/' + action, method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': request.headers.get('content-type')! },
      payload: Buffer.from(await request.arrayBuffer()) });
  }
  assert.equal((await submit()).statusCode, 403);
  role = 'editor';
  assert.equal((await submit()).statusCode, 400);
  config.transcribe.baseUrl = endpoint;
  assert.equal((await submit([], 'transcribe/preview')).statusCode, 400);
  assert.equal((await submit(['first.mp3', 'second.wav'])).statusCode, 400);
  assert.equal((await submit(['notes.txt'])).statusCode, 415);
  assert.equal((await submit(['memo.m4a'], 'sources')).statusCode, 415);
  assert.equal(files.length, 0);
  const failure = await submit();
  assert.equal(failure.statusCode, 502);
  assert.doesNotMatch(failure.body, /Private provider error/);
  result = Response.json({ text: '  ' });
  assert.equal((await submit(['note.WAV'])).statusCode, 422);
  for (const ext of ['mp3', 'm4a', 'wav']) {
    result = Response.json({ text: 'Check the return tray.' });
    const preview = await submit(['Private name.' + ext]);
    assert.equal(preview.statusCode, 200);
    assert.equal(preview.headers['cache-control'], 'no-store');
    assert.deepEqual(preview.json(), { transcript: 'Check the return tray.' });
    assert.equal(files.at(-1)?.name, 'recording.' + ext);
    assert.equal(await files.at(-1)?.text(), 'fixture audio');
  }
  assert.deepEqual(writes, []);
});
