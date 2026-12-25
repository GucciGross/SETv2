import { describe, expect, it } from 'vitest';
import { filterTools, toolNames, toolRestrictions } from './toolPolicy';

const catalog = [
  { name: 'read_document', title: 'Read a document' },
  { name: 'update_document', title: 'Change text' },
  { name: 'request_approval', title: 'Ask for approval' },
];
const names = catalog.map(t => t.name);

describe('agent tool restrictions', () => {
  it('keeps an empty allowlist separate from the original grant', () => {
    expect(toolRestrictions(false, 'read_document', [], names).allowed).toBeNull();
    expect(toolRestrictions(true, ' , ', [], names).allowed).toEqual([]);
  });
  it('preserves pasted names and reports unsupported tools without adding permissions', () => {
    const raw = 'read_document,\nread_document missing';
    expect(toolNames(raw)).toEqual(['read_document', 'missing']);
    expect(toolRestrictions(true, raw, [], names).unknown).toEqual(['missing']);
  });
  it('shows the tools needed for an approval without silently authorizing them', () => {
    const needs = toolRestrictions(true, 'read_document', ['update_document'], names);
    expect(needs.allowed).toEqual(['read_document']);
    expect(needs.missing).toEqual(['request_approval', 'update_document']);
    expect(toolRestrictions(true, names.join(' '), ['update_document'], names).missing).toEqual([]);
  });
  it('searches titles and names inside the current filter', () => {
    expect(filterTools(catalog, 'document CHANGE')).toEqual([catalog[1]]);
    expect(filterTools(catalog, 'read_document')).toEqual([catalog[0]]);
    expect(filterTools(catalog, '', [])).toEqual([]);
    expect(filterTools(catalog, 'read', ['update_document'])).toEqual([]);
    expect(catalog).toHaveLength(3);
  });
});
