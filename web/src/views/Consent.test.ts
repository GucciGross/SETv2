import { expect, it } from 'vitest';
import { consentAccess } from './Consent';

const all = { canWrite: true, canDrafts: true };

it('starts with read only and treats private drafts as an independent choice', () => {
  for (const author of ['editor', 'owner']) {
    expect(consentAccess(all, author)).toEqual({ allowWrite: true, allowDrafts: true, scope: 'mcp:read' });
    expect(consentAccess(all, author, true).scope).toBe('mcp:read mcp:write');
    expect(consentAccess(all, author, false, true).scope).toBe('mcp:read mcp:drafts');
    expect(consentAccess(all, author, true, true).scope).toBe('mcp:read mcp:write mcp:drafts');
  }
});

it('never adds drafts or writes beyond the request or the selected workspace role', () => {
  for (const role of ['viewer', undefined]) {
    expect(consentAccess(all, role, true, true)).toEqual({ allowWrite: false, allowDrafts: false, scope: 'mcp:read' });
  }
  expect(consentAccess({ ...all, canDrafts: false }, 'owner', true, true).scope).toBe('mcp:read mcp:write');
  expect(consentAccess({ ...all, canWrite: false }, 'owner', true, true).scope).toBe('mcp:read mcp:drafts');
});
