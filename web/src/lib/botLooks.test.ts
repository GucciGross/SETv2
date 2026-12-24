import { expect, it } from 'vitest';
import { activeBot, DEFAULT_MASCOT, editDraft, lookOf, randomLook, randomName, starterLooks, startDraft } from './botLooks';

it('applies only the current workspace profile and respects a reset or signed-out session', () => {
  const user = { mascot: { ...DEFAULT_MASCOT, name: 'Account' } };
  const profile = { ...DEFAULT_MASCOT, name: 'Lab', milestones: false };
  const spaces = [{ id: 'a', personalBot: { revision: 1, profile } },
    { id: 'b', personalBot: { revision: 2, profile: null } }];
  expect(activeBot({ user, spaces, currentSpaceId: 'a' })).toBe(profile);
  expect(activeBot({ user, spaces, currentSpaceId: 'b' })).toBe(user.mascot);
  expect(activeBot({ user, spaces, currentSpaceId: null })).toBe(user.mascot);
  expect(activeBot({ user: null, spaces, currentSpaceId: 'a' })).toBe(DEFAULT_MASCOT);
});

it('converts an older scarf into an outfit and keeps preferences out of snapshots', () => {
  const draft = startDraft({
    species: 'cat', name: ' Pip ', accessory: 'scarf', eyes: 'happy', bodyColor: '#FF7722', accentColor: '#0CD4FA',
    looks: [starterLooks[0]], enabled: false, animate: false, milestones: false, revision: 3,
  });
  expect(draft.present).toMatchObject({ accessory: 'none', outfit: 'scarf', name: 'Pip', bodyColor: '#ff7722',
    accentColor: '#0cd4fa', enabled: false, animate: false, milestones: false });
  expect(Object.keys(lookOf(draft.present)).sort()).toEqual(Object.keys(DEFAULT_MASCOT).sort());
  expect(editDraft(draft, { edit: starterLooks[2] }).present).toMatchObject({
    enabled: false, animate: false, milestones: false, looks: [starterLooks[0]],
  });
  expect(startDraft(null).present).toMatchObject({ enabled: true, animate: true, milestones: true, looks: [] });
});

it('undo coalesces typing, restores removed looks and clears redo on a new edit', () => {
  const before = startDraft(null);
  let draft = before;
  for (const name of ['B', 'Bi', 'Bit']) draft = editDraft(draft, { edit: { name }, group: 'name' });
  expect(editDraft(draft, 'undo').present).toEqual(before.present);
  const kept = editDraft(draft, { edit: { looks: [lookOf(draft.present)] } });
  const removed = editDraft(kept, { edit: { looks: [] } });
  const restored = editDraft(removed, 'undo');
  expect(restored.present.looks).toEqual(kept.present.looks);
  expect(editDraft(restored, 'redo').present.looks).toEqual([]);
  const branched = editDraft(restored, { edit: starterLooks[0] });
  expect(editDraft(branched, 'redo')).toBe(branched);
  expect(editDraft(branched, { load: DEFAULT_MASCOT })).toEqual(before);
});

it('randomize preserves the name and scene and respects the character lock', () => {
  for (const look of starterLooks) {
    const locked = randomLook(look, true);
    expect(locked).toMatchObject({ name: look.name, scene: look.scene, species: look.species });
    expect(locked.bodyColor).not.toBe(look.bodyColor);
    expect(randomLook(look, false).species).not.toBe(look.species);
    expect(randomName(look.name)).not.toBe(look.name);
  }
});
