import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { canvasSchema, canvasWrite, references } from '../src/canvas/model.js';

const page = { id: randomUUID(), kind: 'page', pageId: randomUUID(), x: 0, y: -10, width: 184, height: 64 };
const photo = { id: randomUUID(), kind: 'image', fileId: randomUUID(), alt: 'Blue tile', x: 280, y: 80, width: 180, height: 130 };
const frame = { id: randomUUID(), x: -50, y: -60, width: 800, title: 'Color notes', notes: '', activityId: randomUUID() };
const board = { format: 1, frames: [frame], objects: [page, photo], links: [{ source: page.id, target: photo.id }] };
const parse = (patch = {}, version = 0) => canvasWrite.safeParse({ version, board: { ...board, ...patch } });

test('canvas schema can describe an ordered lesson, with local references checked separately', () => {
  const copy = { ...photo, id: randomUUID() };
  const parsed = parse({ objects: [...board.objects, copy] });
  assert.ok(parsed.success);
  assert.deepEqual(references(parsed.data.board), { pages: [page.pageId], images: [photo.fileId], activities: [frame.activityId] });
  assert.equal(canvasSchema.type, 'object');
  assert.deepEqual(canvasSchema.required, ['version', 'board']);
});

test('canvas rejects invalid geometry, future formats, duplicate IDs, unsafe text and external assets', () => {
  for (const change of [
    { format: 2 }, { spaceId: randomUUID() }, { frames: [{ ...frame, id: page.id }] },
    { frames: Array(101).fill(frame) }, { frames: [{ ...frame, notes: '\ud800' }] },
    { frames: [{ ...frame, title: 'bad\0title' }] }, { frames: [{ ...frame, width: Infinity }] },
    { objects: [page, photo, photo] }, { objects: [page, { ...photo, src: 'https://example.invalid/' }] },
    { objects: [page, { ...photo, width: -1 }] }, { objects: [page, { ...photo, x: 0.2 }] },
    { objects: [{ ...page, kind: 'script' }, photo] }, { objects: [page, { ...photo, fileId: 'blob:x' }] },
  ]) assert.equal(parse(change).success, false);
  assert.equal(parse({}, -1).success, false);
});

test('connectors always join distinct objects on this canvas', () => {
  for (const target of [page.id, frame.id, randomUUID()]) {
    assert.equal(parse({ links: [{ source: page.id, target }] }).success, false);
  }
  assert.equal(parse({ links: [...board.links, { source: photo.id, target: page.id }] }).success, false);
});
