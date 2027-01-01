// node --experimental-strip-types --test web/scripts/import-history-check.mjs
// Or, if Node lacks type stripping, (cd server && node --import tsx --test ../web/scripts/import-history-check.mjs)
import assert from 'node:assert/strict';
import test from 'node:test';
import { describeImport, groupNotes, noteCount } from '../src/notes/importRecords.ts';

const batchId = '10000000-0000-4000-8000-000000000001';
const record = {
  batchId, title: 'Plot 2', folder: 'Field/West', createdAt: '2026-01-12T01:12:30.125Z',
  count: 4, undone: false,
};
const digest = 'a'.repeat(64);
const notes = ['ready', 'edited', 'in_use', 'trashed'].map((status, i) => ({
  id: '20000000-0000-4000-8000-00000000000' + i, name: 'Field/Log ' + i, status,
}));

test('history keeps the first note at import, exact time, original count and undo receipt separate', () => {
  assert.deepEqual(describeImport(record), {
    id: batchId, firstNote: 'Field/West/Plot 2',
    date: { value: record.createdAt, label: '2026-01-12 01:12:30.125 UTC' },
    count: 4, status: 'No undo recorded',
  });
  const undone = describeImport({ ...record, undone: true, folder: '', createdAt: '2026-01-12' });
  assert.equal(undone.firstNote, 'Plot 2');
  assert.equal(undone.date.label, '2026-01-12');
  assert.equal(undone.count, 4);
  assert.equal(undone.status, 'Undo recorded');
  assert.equal(undone.id, undefined);
  assert.equal(noteCount(describeImport({ ...record, count: 0 }).count), '0 notes');
  assert.equal(noteCount(1), '1 note');
});

test('missing fields and impossible dates stay unknown without inferring a source or success', () => {
  assert.deepEqual(describeImport({ batchId, source: 'example.zip', filename: 'example.zip' }), {
    id: undefined, firstNote: 'First note unknown', date: undefined, count: undefined, status: 'Undo status unknown',
  });
  assert.equal(describeImport({ ...record, title: ' ' }).firstNote, 'Field/West · Title unknown');
  assert.equal(describeImport({ ...record, folder: null }).firstNote, 'Plot 2 · Folder unknown');
  for (const createdAt of [null, '', 'yesterday', '2026-02-29', '2026-02-31T12:00:00Z', '2026-01-12T24:00:00Z'])
    assert.equal(describeImport({ ...record, createdAt }).date, undefined);
  for (const count of [null, -1, 1.5, '4', Number.MAX_SAFE_INTEGER + 1])
    assert.equal(describeImport({ ...record, count }).count, undefined);
  for (const undone of [null, 0, 'false']) assert.equal(describeImport({ ...record, undone }).id, undefined);
});

test('only unambiguous current note IDs are openable, never titles, batch paths or Trash', () => {
  const { grouped, complete } = groupNotes({ notes, digest }, record.count);
  assert.equal(complete, true);
  for (const { id, name, status } of notes) {
    assert.equal(grouped[status][0].name, name);
    assert.equal(grouped[status][0].openId, status === 'trashed' ? undefined : id);
  }
  for (const id of [null, 'new', '../other', batchId + '?q=title', 'https://example.invalid/', [batchId]]) {
    assert.equal(describeImport({ ...record, batchId: id }).id, undefined);
    const invalid = groupNotes({ notes: [{ ...notes[0], id }], digest }, 1);
    assert.equal(invalid.grouped.ready[0].openId, undefined);
    assert.equal(invalid.complete, false);
  }
  const duplicate = groupNotes({ notes: [notes[0], { ...notes[1], id: notes[0].id }], digest }, 2);
  assert.equal(duplicate.complete, false);
  assert.equal(duplicate.grouped.ready[0].openId, undefined);
  assert.equal(duplicate.grouped.edited[0].openId, undefined);
});

test('partial reviews retain known names without treating unknown rows as eligible for undo', () => {
  const partial = groupNotes({ digest, notes: [
    notes[0], { ...notes[1], status: 'pending' }, { ...notes[2], status: '__proto__' }, null,
  ] }, 4);
  assert.equal(partial.complete, false);
  assert.equal(partial.grouped.ready.length, 1);
  assert.deepEqual(partial.grouped.unknown.map(row => row.name), ['Field/Log 1', 'Field/Log 2', '']);
  assert.ok(partial.grouped.unknown.every(row => !row.openId));
  assert.equal(groupNotes({ notes }, 4).complete, false);
  assert.equal(groupNotes({ notes, digest }, 5).complete, false);
  assert.equal(groupNotes({ notes, digest }, undefined).complete, false);
});
