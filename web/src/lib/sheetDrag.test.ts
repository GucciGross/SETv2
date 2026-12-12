import { describe, expect, it } from 'vitest';
import { shouldDismissSheet } from './sheetDrag';

describe('mobile sheet release', () => {
  it('distinguishes a deliberate flick from a slow pull of the same distance', () => {
    expect(shouldDismissSheet(60, 90)).toBe(true);
    expect(shouldDismissSheet(60, 1200)).toBe(false);
    expect(shouldDismissSheet(90, 1200)).toBe(true);
  });

  it('ignores tap jitter and upward movement, even when fast', () => {
    expect(shouldDismissSheet(5, 0)).toBe(false);
    expect(shouldDismissSheet(-90, 30)).toBe(false);
  });
});
