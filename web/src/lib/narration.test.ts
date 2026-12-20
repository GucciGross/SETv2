import { expect, it } from 'vitest';
import { speechParts } from './narration';

it('chunks long narration without missing text or splitting Unicode characters', () => {
  const short = 'Seal both boxes before closing.';
  const parts = speechParts([short, short.repeat(6), '📦'.repeat(192), 'Done'].join('\n'));
  expect(parts[0]).toBe(short);
  // Spaces at word boundaries become pauses between utterances.
  expect(parts.join('').replaceAll(' ', '')).toBe(short.replaceAll(' ', '').repeat(7) + '📦'.repeat(192) + 'Done');
  expect(parts.every((chunk) => chunk.length <= 180 && !/[\uD800-\uDFFF]/u.test(chunk))).toBe(true);
  expect(speechParts('   \n ')).toEqual([]);
});
