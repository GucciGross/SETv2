import { expect, it } from 'vitest';
import { consentAccess, offerBackground } from './Consent';

const all = { canReply: true, canWrite: true, canDrafts: true };

it('starts with read only and treats private drafts as an independent choice', () => {
  for (const author of ['editor', 'owner']) {
    expect(consentAccess(all, author)).toEqual({ allowReply: true, allowWrite: true, allowDrafts: true, scope: 'mcp:read' });
    expect(consentAccess(all, author, 'write').scope).toBe('mcp:read mcp:write');
    expect(consentAccess(all, author, 'read', true).scope).toBe('mcp:read mcp:drafts');
    expect(consentAccess(all, author, 'write', true).scope).toBe('mcp:read mcp:write mcp:drafts');
  }
});

it('never adds drafts or writes beyond the request or the selected workspace role', () => {
  for (const role of ['viewer', undefined]) {
    expect(consentAccess(all, role, 'write', true)).toEqual({ allowReply: false, allowWrite: false, allowDrafts: false, scope: 'mcp:read' });
  }
  expect(consentAccess({ ...all, canDrafts: false }, 'owner', 'write', true).scope).toBe('mcp:read mcp:write');
  expect(consentAccess({ ...all, canWrite: false }, 'owner', 'write', true).scope).toBe('mcp:read mcp:drafts');
});

it('grants replies only when requested by the app and chosen by an author', () => {
  expect(consentAccess(all, 'editor', 'reply').scope).toBe('mcp:read mcp:reply');
  expect(consentAccess({ ...all, canWrite: false }, 'owner', 'reply').scope).toBe('mcp:read mcp:reply');
  expect(consentAccess({ ...all, canReply: false }, 'owner', 'reply').scope).toBe('mcp:read');
  expect(consentAccess(all, 'viewer', 'reply', true).scope).toBe('mcp:read');
});

it('offers Run in SET for the chosen reply or write grant only on supporting servers', () => {
  for (const role of ['editor', 'owner']) {
    expect(offerBackground(true, consentAccess(all, role, 'reply').scope)).toBe(true);
    expect(offerBackground(true, consentAccess(all, role, 'write', true).scope)).toBe(true);
    expect(offerBackground(true, consentAccess(all, role, 'read', true).scope)).toBe(false);
    expect(offerBackground(false, consentAccess(all, role, 'write').scope)).toBe(false);
    expect(offerBackground(undefined, consentAccess(all, role, 'reply').scope)).toBe(false);
  }
  expect(offerBackground(true, consentAccess(all, 'viewer', 'reply').scope)).toBe(false);
  expect(offerBackground(true, consentAccess({ ...all, canReply: false }, 'editor', 'reply').scope)).toBe(false);
});
