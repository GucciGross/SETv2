const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness.cjs');

const user = { origin: 'https://set.example.test', userId: 'one' };
const token = 'ExpoPushToken[synthetic-device]';

function fixture(projectId = 'test-project') {
  const state = { secure: new Map(), server: true, granted: true, calls: [] };
  const api = load('../push.ts', {
    'react-native': { Platform: { OS: 'ios' } },
    'expo-device': { isDevice: false },
    'expo-constants': { __esModule: true, default: { easConfig: { projectId } } },
    'expo-crypto': { CryptoDigestAlgorithm: {}, digestStringAsync: async (_, owner) => owner },
    'expo-secure-store': {
      getItemAsync: async key => state.secure.get(key),
      setItemAsync: async (key, value) => {
        if (state.writeError) throw Error('storage unavailable');
        state.secure.set(key, value);
      },
      deleteItemAsync: async key => state.secure.delete(key),
    },
    'expo-notifications': {
      requestPermissionsAsync: async () => {
        state.calls.push('permission');
        return { granted: state.granted };
      },
      getExpoPushTokenAsync: async options => {
        assert.equal(options.projectId, projectId);
        state.calls.push('token');
        return { data: token };
      },
    },
    './session': {
      request: async (_, path, body) => {
        if (path === '/meta') return { mobilePush: state.server };
        assert.equal(path, '/mobile/device');
        assert.equal(body.token, token);
        state.calls.push(body.enable ? 'register' : 'revoke');
        if (state.error) throw state.error;
      },
    },
  });
  return { ...api, state };
}

test('unconfigured builds and paired sessions never start notification registration', async () => {
  for (const [app, session] of [[fixture(null), user], [fixture(), { ...user, connection: {} }]]) {
    assert.equal(await app.pushState(session), 'unavailable');
    await assert.rejects(app.enable(session));
    assert.deepEqual(app.state.calls, []);
  }
});

test('a disabled server or denied permission stops before token exchange', async () => {
  const app = fixture();
  app.state.server = false;
  assert.equal(await app.enable(user), 'disabled');
  assert.deepEqual(app.state.calls, []);
  app.state.server = true;
  app.state.granted = false;
  assert.equal(await app.enable(user), 'denied');
  assert.deepEqual(app.state.calls, ['permission']);
});

test('revoke an existing registration even if a later build lacks a project ID', async () => {
  const app = fixture();
  assert.equal(await app.enable(user), 'enabled');
  assert.equal(await app.pushState(user), 'on');
  assert.equal(await app.pushState({ ...user, userId: 'two' }), 'off');
  assert.equal(await app.pushState({ ...user, origin: 'https://other.example.test' }), 'off');
  const next = fixture(null);
  next.state.secure = app.state.secure;
  assert.equal(await next.pushState(user), 'on');
  await next.disable(user);
  assert.deepEqual(next.state.calls, ['revoke']);
  assert.equal(await next.pushState(user), 'unavailable');
});

test('a lost reply keeps the exact token revocable until the server confirms removal', async () => {
  const app = fixture();
  app.state.error = new TypeError('timeout');
  await assert.rejects(app.enable(user));
  assert.equal(await app.pushState(user), 'unconfirmed');
  await assert.rejects(app.disable(user));
  assert.equal(await app.pushState(user), 'unconfirmed');
  app.state.error = null;
  await app.disable(user);
  assert.equal(await app.pushState(user), 'off');
  assert.deepEqual(app.state.calls, ['permission', 'token', 'register', 'revoke', 'revoke']);
});

test('never register without local storage and clear a refused registration on older servers', async () => {
  const app = fixture();
  app.state.writeError = true;
  await assert.rejects(app.enable(user));
  assert.equal(app.state.calls.includes('register'), false);
  app.state.writeError = false;
  app.state.server = undefined;
  app.state.error = { status: 409 };
  assert.equal(await app.enable(user), 'disabled');
  assert.equal(await app.pushState(user), 'off');
});
