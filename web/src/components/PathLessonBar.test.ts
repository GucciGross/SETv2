import { describe, expect, it } from 'vitest';
import { lessonUrl } from '../lib/learningPaths';
import { readLessonLink } from './PathLessonBar';

const pathId = 'ac100000-0000-4000-8000-000000000001';

describe('lesson links', () => {
  it('keeps the exact zero-based position even for repeated pages', () => {
    for (const index of [0, 2]) {
      const url = new URL(lessonUrl('space', pathId, 'same-page', index), 'https://example.invalid');
      expect(readLessonLink(url.search)).toEqual({ pathId, index });
    }
  });

  it.each(['', '?step=0', '?path=course&step=1', `?path=${pathId}`, `?path=${pathId}&step=1&step=2`,
    `?path=${pathId}&path=${pathId}&step=1`])('ignores missing, invalid or ambiguous context %s', query => {
    expect(readLessonLink(query)).toBeNull();
  });

  it.each(['', ' ', '-1', '0.5', '01', '1e2', '2147483648'])('rejects an invalid progress index "%s"', step => {
    expect(readLessonLink(`?path=${pathId}&step=${step}`)).toBeNull();
  });
});
