import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pool } from '../src/db.js';
import { computeBrief, renderBriefMarkdown } from '../src/study/brief.js';

test('brief distinguishes the same page in different paths without adding progress to daily notes', async t => {
  const spaceId = crypto.randomUUID(), userId = crypto.randomUUID(), pageId = crypto.randomUUID();
  const assigned = {
    id: crypto.randomUUID(), title: 'Onboarding', assigned: true, due_date: '2000-01-02',
    done: 0, total: 3, nextPageId: pageId, nextPageTitle: 'Overview', nextIndex: 0,
  };
  const voluntary = {
    ...assigned, id: crypto.randomUUID(), title: 'Refresher', assigned: false, due_date: null,
    done: 1, nextIndex: 2,
  };
  const blocked = { ...assigned, id: crypto.randomUUID(), nextPageId: null, nextPageTitle: null, nextIndex: null };
  let reads = 0;
  t.mock.method(pool, 'query', (async (sql: string, params: unknown[]) => {
    if (sql.includes('FROM learning_paths lp')) {
      assert.deepEqual(params, [spaceId, userId]);
      reads++;
      return { rows: [voluntary, assigned, blocked] };
    }
    assert.doesNotMatch(sql, /FROM path_progress WHERE path_id/);
    return { rows: [] };
  }) as any);
  const brief = await computeBrief(spaceId, userId);
  assert.equal(reads, 1);
  assert.deepEqual(brief.next, [
    { pageId, title: 'Overview', pathId: assigned.id, index: 0, reason: 'path “Onboarding” · overdue', score: 5 },
    { pageId, title: 'Overview', pathId: voluntary.id, index: 2, reason: 'next in path “Refresher”', score: 3 },
  ]);
  assert.equal(renderBriefMarkdown(brief), [
    '<!-- set-brief -->', '## 🌤 Today’s brief', '', '### Suggested next', '',
    '1. [[Overview]] — path “Onboarding” · overdue',
    '2. [[Overview]] — next in path “Refresher”',
  ].join('\n'));
});
