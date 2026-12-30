import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import Fastify from 'fastify';
import { config } from '../src/config.js';
import { pool } from '../src/db.js';
import { signToken } from '../src/lib/tokens.js';
import { libraryRoutes } from '../src/library/routes.js';

test('Library checks membership and workspace settings before every catalog file request', async t => {
  const app = Fastify();
  const space = randomUUID();
  const prior = config.jwtSecret;
  Object.assign(config, { jwtSecret: randomUUID() });
  t.after(async () => { Object.assign(config, { jwtSecret: prior }); await app.close(); });
  const token = signToken({ id: randomUUID(), email: 'reader@example.test', name: 'Reader' });
  let enabled = false;
  t.mock.method(pool, 'query', async (sql: string, args: string[]) => {
    if (sql.includes('FROM memberships')) return { rows: args[1] === space ? [{ role: 'viewer' }] : [] };
    if (sql.includes('FROM settings')) return { rows: [{ data: { surfaces: { library: enabled } } }] };
    throw Error('Unexpected query');
  });
  let offline = true;
  const hub = t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (offline) throw Error('offline');
    return url.endsWith('/README.md') ? new Response('Field guide') :
      Response.json([{ path: 'guide.md', type: 'file', size: 11 }]);
  });
  await libraryRoutes(app);
  const read = (part: string, id = space) => app.inject({
    url: '/library/datasets/example%2Ffield/' + part + '?spaceId=' + id,
    headers: { authorization: 'Bearer ' + token },
  });
  for (const part of ['browse', 'readme']) {
    assert.equal((await read(part, randomUUID())).statusCode, 404);
    assert.equal((await read(part)).statusCode, 403);
  }
  assert.equal(hub.mock.callCount(), 0);
  enabled = true;
  assert.equal((await read('browse')).statusCode, 502);
  offline = false;
  assert.deepEqual((await read('browse')).json().entries, [{ path: 'guide.md', type: 'file', size: 11 }]);
  assert.deepEqual((await read('readme')).json(), { readme: 'Field guide' });
  enabled = false;
  assert.equal((await read('readme')).statusCode, 403);
  assert.equal(hub.mock.callCount(), 3);
});
