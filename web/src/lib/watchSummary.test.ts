import { expect, it } from 'vitest';
import { watchSummary } from './watchSummary';

it('describes the last watch update without inferring completion or deletion', () => {
  const brief = { kind: 'priorities' as const, changed: 0, references: 0, fewer: 0 };
  expect(watchSummary(brief)).toBe('Priority order changed');
  expect(watchSummary({ ...brief, references: 1 })).toBe('1 reference changed');
  expect(watchSummary({ ...brief, changed: 2, fewer: 1 })).toBe('2 priorities changed · 1 fewer listed');
  const matches = { kind: 'passages' as const, added: 0, updated: 0, gone: 0 };
  expect(watchSummary(matches)).toBe('Match order changed');
  expect(watchSummary({ ...matches, added: 1, updated: 2, gone: 2 }))
    .toBe('1 new match · 2 matches updated · 2 no longer listed');
  expect(watchSummary({ kind: 'lesson', step: 'none' })).toBe('No next step in this update');
  expect(watchSummary({ kind: 'sources', changed: 2 })).toBe('2 sources changed');
});
