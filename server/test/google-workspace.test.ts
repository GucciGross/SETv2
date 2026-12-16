import assert from 'node:assert/strict';
import test from 'node:test';
import { googleWorkspaceConfig } from '../src/drafts/google.js';

const fixture = {
  SET_GOOGLE_CLIENT_ID: '1234-demo.apps.googleusercontent.com',
  SET_GOOGLE_API_KEY: 'AIza-browser-fixture',
  SET_GOOGLE_APP_ID: '1234',
};

test('both editions expose only explicitly configured Google browser values', () => {
  for (const edition of ['cloud', 'self-hosted']) {
    const env = { SET_DEPLOYMENT_MODE: edition, OIDC_CLIENT_SECRET: 'private', OIDC_CLIENT_ID: 'different' };
    assert.equal(googleWorkspaceConfig(env), null);
    assert.deepEqual(googleWorkspaceConfig({ ...env, ...fixture }), {
      clientId: fixture.SET_GOOGLE_CLIENT_ID, apiKey: fixture.SET_GOOGLE_API_KEY, appId: '1234',
    });
  }
});

test('disable Google Docs when configuration is partial, invalid or includes a client secret', () => {
  for (const key of Object.keys(fixture)) assert.equal(googleWorkspaceConfig({ ...fixture, [key]: ' ' }), null);
  for (const change of [
    { SET_GOOGLE_APP_ID: 'my-project' }, { SET_GOOGLE_CLIENT_ID: 'wrong.example' },
    { SET_GOOGLE_API_KEY: 'GOCSPX-incorrect-field' },
  ]) assert.equal(googleWorkspaceConfig({ ...fixture, ...change }), null);
});
