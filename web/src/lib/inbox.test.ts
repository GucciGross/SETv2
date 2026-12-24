import { expect, it } from 'vitest';
import { groupInbox, inboxLearning, needsAttention, receiptText, type ActionReceipt } from './inbox';
import { notificationTarget, type Notification } from './notifications';
import type { TaskList } from './learningCalendar';

const list: TaskList = {
  paths: [{ id: 'p', title: 'Induction', due_date: '2026-05-08', done: 1, total: 2,
    nextPageId: 'topic', nextIndex: 1, nextPageTitle: 'Review' }],
  tasks: [], completedToday: 0, practice: { due: 2, upcoming: 0, nextDueAt: null },
};
const assignment: Notification = { id: 'msg', type: 'assigned', read: false, spaceName: 'Lab', payload: { pathId: 'p', spaceId: 's' } };

it('keeps a read toggle with a live assignment while preserving earlier events and distinct editions', () => {
  const { current } = inboxLearning('s', list, [], new Date('2026-05-10T00:00:00Z'));
  expect(current.map(i => i.id)).toEqual(['p', 'practice']);
  expect(current[0].late).toBe(true);
  expect(current[0].url).toContain('topic');
  const earlier = { ...assignment, id: 'before' };
  const edition = { ...assignment, id: 'other', payload: { pathId: 'p', editionId: 'ed' } };
  const { updates, linked } = groupInbox(current, [assignment, edition, earlier], list);
  expect(linked.get(current[0])).toBe(assignment);
  expect(updates).toEqual([edition, earlier]);
  expect(groupInbox([], [assignment]).updates).toEqual([assignment]);
  expect(notificationTarget({ ...assignment, payload: { spaceId: 's', releaseId: 'r' } })).toBe('/app/space/s/tasks?release=r');
  expect(notificationTarget({ ...assignment, type: 'mention', payload: { pageId: 'a/b' } }, 's')).toBe('/app/space/s/page/a%2Fb');
});

it('never treats accepted but uncertain work as a completed action', () => {
  const r: ActionReceipt = { status: 'approved', execution: 'uncertain', requestedAt: 1, expiresAt: 2, tool: 'write', callId: 'c', runId: 'r' };
  expect(needsAttention(r)).toBe(true);
  expect(receiptText(r)).toContain('lost confirmation');
  expect(needsAttention({ ...r, status: 'pending', execution: 'waiting' })).toBe(true);
  expect(needsAttention({ ...r, status: 'expired', execution: 'stopped' })).toBe(false);
  expect(needsAttention({ ...r, execution: 'succeeded' })).toBe(false);
});
