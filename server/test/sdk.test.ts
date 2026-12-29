import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { declarations, toolTypes } from '../scripts/tool-types.js';
import { contentClient, SetError } from '../../examples/content/set.mjs';

test('standalone SDK follows registered input and result schemas', async () => {
  const content = (await readFile(declarations, 'utf8')).replaceAll('\r\n', '\n');
  assert.ok(
    content === toolTypes(),
    'Regenerate SDK types with node --import tsx scripts/tool-types.ts --write',
  );
});

test('an empty proxy response cannot look like a successful operation', async (t) => {
  const client = contentClient('https://set.invalid', crypto.randomUUID(), 'synthetic');
  const responses = [new Response('Bad gateway', { status: 502 }), Response.json({})];
  t.mock.method(globalThis, 'fetch', async () => responses.shift());
  for (let i = 0; i < 2; i++)
    await assert.rejects(
      client.tool('issue_assignees'),
      (e) => e instanceof SetError && e.status === 502 && /saved state/.test(e.message),
    );
});
