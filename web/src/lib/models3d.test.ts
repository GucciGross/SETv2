import { expect, it } from 'vitest';
import { matchParts, modelParts, type Robot } from './models3d';

it('links a unique part without replacing manual links or guessing between duplicate pages', () => {
  const parts = [{ node: 'Arm' }, { node: 'Bed' }, { node: 'c3', name: 'Clamp', linkedPageId: 'manual' }];
  const links = matchParts(parts, [
    { id: '1', title: ' arm ' }, { id: '2', title: 'Bed' }, { id: '3', title: 'BED ' },
    { id: '4', title: 'Clamp' },
  ]);
  expect(links).toEqual([{ node: 'Arm', linkedPageId: '1' }, parts[1], parts[2]]);
  expect(parts[0]).toEqual({ node: 'Arm' });
});

it('keeps the page attached to a robot link without mutating the model', () => {
  const robot: Robot = {
    links: [{ name: 'Frame', linkedPageId: 'frame', visual: { geometry: { type: 'box', size: '1 2 3' } } }],
    joints: [],
  };
  const parts = modelParts(robot);
  expect(parts).toEqual([{ node: 'Frame', name: 'Frame', linkedPageId: 'frame' }]);
  parts[0].linkedPageId = null;
  expect(robot.links[0].linkedPageId).toBe('frame');
  expect(robot.links[0].visual?.geometry.size).toBe('1 2 3');
});
