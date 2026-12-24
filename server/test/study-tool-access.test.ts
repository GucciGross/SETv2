import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import Fastify from 'fastify';
import { contentRoutes } from '../src/api/routes.js';
import { config } from '../src/config.js';
import { pool } from '../src/db.js';
import { signToken } from '../src/lib/tokens.js';
import { issueTokenPair } from '../src/mcp/oauth.js';
import { mcpRoutes } from '../src/mcp/routes.js';
import { callTool } from '../src/mcp/tools.js';
import { visibleDeck } from '../src/study/quiz.js';
import { studyRoutes } from '../src/study/routes.js';

const questions = [
  { question: 'Which color?', options: ['Red', 'Blue'], answerIndex: 1, explanation: 'The blue card.' },
  { type: 'open', question: 'Why?', answerReference: 'Sample solution', points: 3 },
];
const visible = [
  { type: 'mcq', question: 'Which color?', options: ['Red', 'Blue'], points: 1 },
  { type: 'open', question: 'Why?', points: 3 },
];

test('each assessment setting hides keys from viewers across both quiz formats without breaking practice', () => {
  for (const settings of [{ shuffle: true }, { shuffleOptions: true }, { timeLimitSec: 90 }, { attemptLimit: 1 }, { drawCount: 1 }]) {
    for (const items of [questions, { items: questions, answerKey: 'private' }]) {
      const deck = { kind: 'quiz', items, settings };
      assert.deepEqual(visibleDeck(deck, 'viewer').items, Array.isArray(items) ? visible : { items: visible });
      for (const role of ['editor', 'owner']) assert.equal(visibleDeck(deck, role), deck);
    }
  }
  const practice = { kind: 'quiz', items: { items: questions }, settings: { shuffle: false, drawCount: null } };
  assert.equal(visibleDeck(practice, 'viewer'), practice);
  const cards = { kind: 'flashcards', items: { cards: [{ front: 'Hello', back: 'Bonjour' }] } };
  assert.equal(visibleDeck(cards, 'viewer'), cards);
});

test('browser, named HTTP and read-only MCP tools consistently scope quiz results and list generated decks', async t => {
  const app = Fastify();
  const user = { id: randomUUID(), email: 'viewer@example.invalid', name: 'Fixture' };
  const spaceId = randomUUID(), deckId = randomUUID();
  const deck = { id: deckId, kind: 'quiz', title: 'Colors', settings: { timeLimitSec: 60 }, items: { items: questions } };
  const summary = { id: deckId, kind: deck.kind, title: deck.title, item_count: questions.length };
  const learner = { id: randomUUID(), name: 'Learner', email: 'learner@example.invalid', role: 'viewer' };
  let role = 'viewer', resultReads = 0;
  const prior = { jwtSecret: config.jwtSecret, mcpEnabled: config.mcpEnabled };
  Object.assign(config, { jwtSecret: randomUUID(), mcpEnabled: true });
  t.after(async () => { Object.assign(config, prior); await app.close(); });
  t.mock.method(pool, 'query', async (sql: string, args: unknown[]) => {
    if (sql.includes('INSERT INTO mcp_tokens')) return { rows: [{ agent_id: crypto.randomUUID() }] };
    if (sql.includes('SELECT t.status, a.policy')) return { rows: [{ status: 'active', policy: 'granted' }] };
    if (/^(INSERT INTO|UPDATE) (mcp_|activities)/.test(sql.trim())) return { rows: [] };
    if (sql.includes('FROM memberships WHERE user_id')) {
      assert.deepEqual(args, sql.includes('access_rules') ? [user.id, spaceId, 'mcpUse'] : [user.id, spaceId]);
      return { rows: [{ role, active: true }] };
    }
    if (sql.startsWith('SELECT space_id FROM decks')) return { rows: [{ space_id: spaceId }] };
    if (sql.startsWith('SELECT * FROM decks') || sql.startsWith('SELECT decks.*,')) {
      if (sql.startsWith('SELECT decks.*,')) {
        assert.match(sql, /h.space_id=decks.space_id AND h.page_id=decks.page_id/);
        assert.match(sql, /owned.release_id=h.release_id AND owned.deck_id=decks.id/);
        assert.match(sql, /item-'recall'-'note'/);
      }
      assert.ok(args.includes(deckId));
      if (args.length > 1) assert.ok(args.includes(spaceId));
      return { rows: [deck] };
    }
    if (sql.includes('AS item_count') && sql.includes('FROM decks')) {
      assert.deepEqual(args, [spaceId, null]);
      assert.match(sql, /WHEN jsonb_typeof\(items\) = 'array' THEN jsonb_array_length\(items\)/);
      for (const key of ['cards', 'items', 'segments']) {
        assert.ok(sql.includes("WHEN jsonb_typeof(items->'" + key + "') = 'array' THEN jsonb_array_length(items->'" + key + "')"));
      }
      assert.match(sql, /ELSE 0 END/);
      return { rows: [summary] };
    }
    if (sql.includes('FROM quiz_attempts a JOIN users')) {
      resultReads++;
      assert.deepEqual(args, [deckId]);
      return { rows: [{ student_email: learner.email, final_score: 3 }] };
    }
    if (sql.includes('FROM memberships m JOIN users')) {
      resultReads++;
      assert.deepEqual(args, [spaceId]);
      return { rows: [learner] };
    }
    if (sql.includes('FROM reviews') || sql.includes('FROM quiz_attempts') || sql.includes('FROM learning_paths') ||
        sql.includes('FROM path_progress') || sql.includes('AS historical FROM decks')) return { rows: [] };
    throw Error('Unexpected study query');
  });
  await app.register(studyRoutes, { prefix: '/api' });
  await app.register(contentRoutes, { prefix: '/api/v1' });
  await app.register(mcpRoutes, { prefix: '/api' });
  const headers = { authorization: 'Bearer ' + signToken(user) };
  const token = await issueTokenPair(user.id, spaceId, 'fixture', 'mcp:read');
  const http = (name: string, args: object = {}) => app.inject({
    method: 'POST', url: '/api/v1/spaces/' + spaceId + '/tools/' + name, headers, payload: { arguments: args },
  });
  const mcp = async (name: string, args: object = {}) => (await app.inject({
    method: 'POST', url: '/api/mcp', headers: { authorization: 'Bearer ' + token.access_token },
    payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
  })).json().result;
  const browser = (path: string) => app.inject({ method: 'GET', url: '/api' + path, headers });
  assert.deepEqual((await browser('/spaces/' + spaceId + '/decks')).json(), { decks: [summary] });
  assert.deepEqual((await http('list_study_decks')).json().result, { decks: [summary] });
  assert.deepEqual((await mcp('list_study_decks')).structuredContent, { decks: [summary] });
  const safe = { ...deck, items: { items: visible } };
  assert.deepEqual((await browser('/decks/' + deckId)).json(), { deck: safe, attempts: [], reviews: [] });
  assert.deepEqual((await http('get_deck', { deckId })).json().result, safe);
  assert.deepEqual((await mcp('get_deck', { deckId })).structuredContent, safe);
  const reports = [['list_quiz_attempts', { deckRef: deckId }], ['get_gradebook', {}]] as const;
  for (const [name, args] of reports) {
    assert.equal((await http(name, args)).statusCode, 403);
    assert.equal((await mcp(name, args)).isError, true);
    await assert.rejects(callTool(name, args, { userId: user.id, spaceId, role: 'editor' }), /Requires editor/);
  }
  assert.equal(resultReads, 0);
  for (role of ['editor', 'owner']) {
    assert.deepEqual((await browser('/decks/' + deckId)).json().deck, deck);
    assert.deepEqual((await mcp('get_deck', { deckId })).structuredContent, deck);
    for (const [name, args] of reports) {
      const response = await http(name, args);
      assert.equal(response.statusCode, 200);
      assert.ok(response.body.includes(learner.email));
      assert.ok(JSON.stringify((await mcp(name, args)).structuredContent).includes(learner.email));
    }
  }
});
