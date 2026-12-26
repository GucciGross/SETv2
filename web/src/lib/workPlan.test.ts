import { describe, expect, it } from 'vitest';
import { planPin, planText, runPlan, savedSections, sectionsFor, type Group } from './workPlan';

const viewer = { id: 'space', kind: 'team', name: '', icon: '', role: 'viewer', permissions: [] };
const at = new Date('2026-01-10T12:00:00Z');
const assignment = { id: 'a', done: 0, total: 1, title: 'Basics', nextPageId: 'first', nextIndex: 0 };
const notice = { type: 'assigned', read: false, payload: { pathId: 'a', title: 'Basics', spaceId: 'space' } };
const read = (respond: (path: string) => unknown) => async <T>(path: string) => respond(path) as T;

describe('On-demand work plan', () => {
  it('recomputes permissions before applying saved choices', () => {
    expect(savedSections(sectionsFor(viewer, false), '["learning","tasks","review","other"]')).toEqual(['tasks']);
    expect(savedSections(sectionsFor({ ...viewer, role: 'editor' }, true), '["review"]')).toEqual(['review']);
    expect(savedSections(sectionsFor(viewer, true), '{')).toEqual(['learning', 'inbox', 'tasks']);
  });

  it('combines submissions without duplicating assignments, leaking updates or reloading tasks', async () => {
    const paths: string[] = [];
    const plan = await runPlan('space', ['learning', 'inbox', 'tasks'], read(path => {
      paths.push(path);
      if (path.endsWith('/mytasks')) return { paths: [assignment], tasks: [{ text: 'Fix label', pageId: 'motor' }] };
      if (path.endsWith('/procedure-tasks')) return { tasks: [] };
      return { notifications: [notice, { ...notice, type: 'comment', payload: { spaceId: 'elsewhere', pageTitle: 'Other' } }] };
    }), at);
    expect(paths).toHaveLength(3);
    expect(plan.failed).toHaveLength(0);
    expect(plan.groups.map(g => g.items.length)).toEqual([1, 0, 1]);
    expect(plan.groups[0].items[0].link).toBe('/app/space/space/page/first?path=a&step=0');
  });

  it('keeps unavailable sources distinct from a clear schedule', async () => {
    const plan = await runPlan('space', ['learning', 'tasks', 'inbox'], read(path => {
      if (path.includes('inbox')) return { notifications: [notice] };
      throw Error('Offline');
    }), at);
    expect(plan.failed).toEqual(['learning', 'tasks']);
    expect(plan.groups[0].items).toHaveLength(1);
  });

  it('includes agent updates only by choice and links directly without fetching the reply', async () => {
    const allowed = sectionsFor({ ...viewer, role: 'owner' }, false);
    expect(allowed).toContain('agents');
    expect(savedSections(allowed)).not.toContain('agents');
    expect(sectionsFor(viewer, true)).not.toContain('agents');
    const requestId = '40000000-0000-4000-8000-000000000000';
    const item = { requestId, summary: 'Read the delivery notes', agentName: 'Desk', unread: true, reply: 'Private result' };
    const reads: string[] = [];
    const result = await runPlan('space', ['agents'], read(path => {
      reads.push(path);
      return { items: [item], more: true };
    }));
    expect(reads).toEqual(['/spaces/space/mcp/mine/handoffs?filter=unread']);
    expect(result.groups[0]).toEqual({
      key: 'agents', more: true, link: '/app/space/space/inbox?view=agents&filter=unread',
      items: [{ title: item.summary, note: 'Desk', link: '/app/space/space/inbox?view=agents&requestId=' + requestId }],
    });
    const broken = await runPlan('space', ['agents'], read(() => ({ items: [{ ...item, requestId: '../other' }], more: false })));
    expect(broken.failed).toEqual(['agents']);
    expect(broken.groups).toEqual([]);
  });

  it('does not treat damaged pins as permission to use default sources', () => {
    for (const sections of [['unknown'], ['inbox', 'inbox'], ['tasks', null], [42]])
      expect(planPin.safeParse({ revision: 3, sections }).success).toBe(false);
    expect(planPin.safeParse({ revision: 3, sections: [] }).success).toBe(true);
  });

  it('limits exported plain text to the chosen items and keeps each title on one line', () => {
    const group: Group = { key: 'tasks', more: false, link: '/tasks',
      items: [{ title: 'Review\n[ ] Fake line', link: '/app/space/space/page/first' }] };
    const text = planText([group], at, 'https://set.invalid');
    expect(text).toContain('[ ] Review [ ] Fake line\n    https://set.invalid/app/space/space/page/first');
  });
});
