import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { gameHost, installGameModel, knownGameModel } from '../src/llm/gameBuilder.js';
import { gameModels, type GameModel, type GameOllama } from '../src/llm/gameOllama.js';

const model = gameModels[0].id;
test('owning a workspace does not itself grant access to the host model runner', () => {
  const id = randomUUID();
  const env = { SET_DEPLOYMENT_MODE: 'self-hosted', SET_LOCAL_GAME_SPACES: randomUUID() + ', ' + id };
  assert.equal(gameHost(id, env), 'compose');
  assert.equal(gameHost(id.toUpperCase(), { ...env, SET_GAME_OLLAMA: 'host' }), 'host');
  assert.equal(gameHost(randomUUID(), env), undefined);
  assert.equal(gameHost(id, { ...env, SET_DEPLOYMENT_MODE: 'cloud' }), undefined);
  assert.equal(gameHost(id, { ...env, SET_LOCAL_GAME_SPACES: '*' }), undefined);
  assert.equal(gameHost(id, { ...env, SET_GAME_OLLAMA: 'https://example.test' }), undefined);
  for (const item of gameModels) assert.ok(knownGameModel(item.id));
  for (const value of [undefined, [], 'gemma4:latest', model + ':cloud', '']) assert.equal(knownGameModel(value), false);
});

function setup() {
  const calls: string[] = [];
  const state = { inventory: [] as GameModel[], fail: false };
  const service: GameOllama = {
    async installed() { calls.push('list'); return state.inventory; },
    async pull(tag, signal, report) {
      calls.push('pull');
      report(42);
      signal.throwIfAborted();
      state.inventory = [tag];
    },
    async test(tag) {
      calls.push('test');
      assert.equal(tag, model);
      if (state.fail) throw Error('inference unavailable');
    },
    async ask() { throw Error('a setup request must never use lesson data'); },
  };
  const run = (controller = new AbortController(), cancel = false) =>
    installGameModel(service, model, controller.signal, (phase, percent) => {
      calls.push(phase + ' ' + percent);
      if (cancel) controller.abort();
    });
  return { state, service, calls, run };
}

test('retry after a failed inference test reuses the download and checks it again', async () => {
  const { state, calls, run } = setup();
  state.fail = true;
  await assert.rejects(run(), /inference unavailable/);
  state.fail = false;
  await run();
  assert.deepEqual(calls, ['list', 'pull', 'downloading 42', 'list', 'testing null', 'test', 'list', 'testing null', 'test']);
});

test('an incomplete download and a cancelled one cannot activate the model', async () => {
  const { service, calls, run } = setup();
  await assert.rejects(run(new AbortController(), true), { name: 'AbortError' });
  service.pull = async () => {};
  await assert.rejects(run(), /Missing download/);
  assert.ok(!calls.includes('test'));
});

test('a cold GPU timeout gets one verification retry without another pull', async t => {
  const { service, calls, run } = setup();
  const cold = new AbortController();
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, 'timeout', (ms: number) => ms === 240_000 ? cold.signal : timeout(ms));
  let attempts = 0;
  service.test = async (_, signal) => {
    if (++attempts === 1) cold.abort();
    signal.throwIfAborted();
  };
  await run();
  assert.equal(attempts, 2);
  assert.equal(calls.filter(call => call === 'pull').length, 1);
});

test('stopping during warmup never starts a second verification', async () => {
  const { service, run } = setup();
  const cancel = new AbortController();
  let attempts = 0;
  service.test = async (_, signal) => {
    attempts++;
    cancel.abort();
    signal.throwIfAborted();
  };
  await assert.rejects(run(cancel), { name: 'AbortError' });
  assert.equal(attempts, 1);
});
