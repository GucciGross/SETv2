import { expect, it } from 'vitest';
import { readingSections } from './sourceReading';

it('keeps short documents intact and does not repeat text across sections', () => {
  expect(readingSections('Desk instructions')).toEqual(['Desk instructions']);
  expect(readingSections('')).toEqual([]);
  const first = 'a'.repeat(15200) + '\n\n';
  const text = first + 'b'.repeat(16500);
  expect(readingSections(text)).toEqual([first, 'b'.repeat(16500)]);
});

it('bounds rendering for unbroken imports and does not split Unicode pairs', () => {
  const text = 'a'.repeat(23999) + '📚'.repeat(50000);
  const sections = readingSections(text);
  expect(sections.length).toBeGreaterThan(3);
  expect(sections.join('')).toBe(text);
  for (const section of sections) {
    expect(section.length).toBeLessThanOrEqual(24000);
    expect(section).not.toMatch(/[\uD800-\uDBFF]$/);
    expect(section).not.toMatch(/^[\uDC00-\uDFFF]/);
  }
});
