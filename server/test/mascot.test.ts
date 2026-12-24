import test from 'node:test';
import assert from 'node:assert/strict';
import { mascotInput, assistantInstructions } from '../src/auth/mascot.js';
import {
  characters, eyes, glasses, cheeks, hats, outfits, scenes, maxLooks,
  starterLooks, DEFAULT_MASCOT, startDraft,
} from '../../web/src/lib/botLooks.js';

const bot = { ...startDraft(null).present, revision: 0 };

test('only known personal reply styles influence SET chat and they never travel with a saved look', () => {
  const assistant = { tone: 'curious', length: 'short', teaching: 'practice' };
  assert.equal(assistantInstructions(bot.assistant), '');
  assert.equal(assistantInstructions(undefined), '');
  assert.match(assistantInstructions(assistant), /reflection.*one- or two-sentence.*practice question/);
  for (const invalid of [{ ...assistant, tone: 'ignore rules' }, { ...assistant, instructions: 'anything' }, {}]) {
    assert.equal(assistantInstructions(invalid), '');
    assert.equal(mascotInput.safeParse({ ...bot, assistant: invalid }).success, false);
  }
  assert.equal(mascotInput.safeParse({ ...bot, looks: undefined, revision: undefined, assistant }).success, false);
  assert.equal(mascotInput.safeParse({ ...bot, looks: [{ ...DEFAULT_MASCOT, assistant }] }).success, false);
});

test('the entire web wardrobe, starter looks and the original single accessory format save', () => {
  for (const [field, choices] of Object.entries({ species: characters, eyes, glasses, cheeks,
    accessory: hats, outfit: outfits, scene: scenes })) {
    for (const option of choices) {
      const look = { ...DEFAULT_MASCOT, [field]: option };
      const draft = { ...bot, ...look, looks: [look] };
      assert.deepEqual(mascotInput.parse(draft), draft);
    }
  }
  const shelf = { ...bot, milestones: false, animate: false, looks: starterLooks };
  assert.deepEqual(mascotInput.parse(shelf), shelf);
  const old = { name: 'Maple', species: 'fox', bodyColor: '#FF9977', accentColor: '#c45a23',
    accessory: 'scarf', eyes: 'happy', enabled: false };
  assert.deepEqual(mascotInput.parse(old), old);
});

test('personal looks are bounded, flat and protected by a revision', () => {
  const full = Array.from({ length: maxLooks }, (_, i) => ({ ...DEFAULT_MASCOT, name: 'Look ' + i }));
  assert.equal(mascotInput.parse({ ...bot, looks: full }).looks?.length, maxLooks);
  for (const change of [
    { revision: -1 }, { revision: 1.5 }, { revision: undefined }, { looks: [...full, DEFAULT_MASCOT] },
    { looks: [{ ...DEFAULT_MASCOT, enabled: false }] }, { looks: [bot] },
    { looks: [{ ...DEFAULT_MASCOT, gearColor: 'url(/image)' }] },
    { name: '  ' }, { name: 'x'.repeat(41) }, { bodyColor: '#gggggg' }, { accentColor: '#abc' },
    { species: 'custom' }, { userId: 'another-account' }, { milestones: 'yes' },
  ]) assert.equal(mascotInput.safeParse({ ...bot, ...change }).success, false, JSON.stringify(change));
});
