import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { defaultPermissions, effectivePermissions, permissions, policySchema } from '../src/spaces/permissions.js';

const reviewer = { id: randomUUID(), color: '#5699ab', name: 'Reviewer', rules: { comment: true, share: false } };
const publisher = { id: randomUUID(), color: '#ad5699', name: 'Publisher', rules: { share: true } };
const access = {
  role: 'viewer', defaults: { progress: true }, roles: [reviewer, publisher],
  custom_roles: [publisher.id, reviewer.id], overrides: {},
};

test('member features inherit defaults and can be disabled separately from authoring', () => {
  const granted = effectivePermissions({ ...access, roles: [], defaults: { aiUse: false, mcpUse: false, rows: true } });
  assert.ok(!granted.includes('mcpUse') && !granted.includes('aiUse') && granted.includes('connect'));
  assert.ok(granted.includes('rows') && !granted.includes('databases'));
});

test('workspace defaults, highest explicit role and member exceptions have defined precedence', () => {
  assert.deepEqual(effectivePermissions(access), ['comment', 'progress', ...defaultPermissions]);
  assert.deepEqual(effectivePermissions({ ...access, roles: [publisher, reviewer] }), ['share', 'comment', 'progress', ...defaultPermissions]);
  assert.deepEqual(effectivePermissions({ ...access, overrides: { share: true, progress: false } }), ['share', 'comment', ...defaultPermissions]);
  assert.deepEqual(effectivePermissions({ ...access, custom_roles: [] }), ['progress', ...defaultPermissions]);
  assert.deepEqual(effectivePermissions({ ...access, roles: [], defaults: {} }), [...defaultPermissions]);
});

test('owner and editor guarantees survive role changes without granting workspace administration', () => {
  const denied = { ...access, overrides: { share: false, pages: false, invite: false } };
  assert.deepEqual(effectivePermissions({ ...denied, role: 'owner' }), permissions);
  const editor = effectivePermissions({ ...denied, role: 'editor' });
  assert.ok(editor.includes('pages') && editor.includes('share'));
  assert.ok(!editor.includes('invite') && !editor.includes('reset') && !editor.includes('surfaces'));
});

test('invalid roles, duplicate names and unsupported permissions are rejected', () => {
  const valid = (roles: unknown[]) => policySchema.safeParse({ defaults: {}, roles }).success;
  assert.ok(valid([reviewer, publisher]));
  for (const patch of [{ name: ' Owner ' }, { name: 'reviewer' }, { id: reviewer.id },
    { rules: { billing: true } }, { rules: { comment: 'yes' } }, { color: 'red' }]) {
    assert.equal(valid([reviewer, { ...publisher, ...patch }]), false);
  }
});
