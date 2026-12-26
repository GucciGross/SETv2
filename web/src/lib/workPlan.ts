import { z } from 'zod';
import { inboxLearning, groupInbox, hasAgentWork } from './inbox';
import { notificationLabel, notificationTarget, type Notification } from './notifications';
import { pageTaskUrl, type TaskList, type ProcedureTask } from './learningCalendar';
import type { Space, PageMeta } from '../stores/app';

export const planOptions = {
  learning: 'Assigned learning and practice',
  inbox: 'Unread updates',
  agents: 'Unread agent updates',
  tasks: 'Shared page tasks',
  recent: 'Pages edited in the last 7 days',
  review: 'Knowledge health',
};
export type Section = keyof typeof planOptions;
const known = Object.keys(planOptions) as Section[];
const section = z.custom<Section>(key => typeof key === 'string' && known.some(s => s === key));
export const planPin = z.object({
  revision: z.int().nonnegative(),
  sections: z.array(section).max(known.length).refine(keys => new Set(keys).size === keys.length),
});
export type PlanPin = z.infer<typeof planPin>;

const mailbox = z.object({
  items: z.array(z.object({
    summary: z.string(), agentName: z.string(), unread: z.literal(true), requestId: z.uuid(),
  })),
  more: z.boolean(),
});
export type PlanItem = { title: string; link: string; note?: string; pageId?: string };
export type Group = { key: Section; items: PlanItem[]; more: boolean; link: string };
export type Plan = { groups: Group[]; failed: Section[]; at: Date };
type Read = <T>(url: string) => Promise<T>;
type Health = { groups: { kind: 'titles' | 'links' | 'age' | 'sources'; total: number }[] };
const issues = { links: 'Missing links', titles: 'Duplicate titles', age: 'Pages older than 90 days', sources: 'Failed uploads' };

export function sectionsFor(space: Space, paths: boolean) {
  const editor = space.role === 'owner' || space.role === 'editor' || space.permissions?.includes('pages');
  return known.filter(key => (key !== 'review' || editor) && (key !== 'learning' || paths)
    && (key !== 'agents' || hasAgentWork(space)));
}

export function savedSections(allowed: Section[], raw?: string | null) {
  try {
    const parsed = JSON.parse(raw || 'null');
    if (Array.isArray(parsed)) {
      const choices = allowed.filter(key => parsed.includes(key));
      if (choices.length) return choices;
    }
  } catch { /* Use current defaults for a damaged preference. */ }
  return allowed.filter(key => key !== 'review' && key !== 'recent' && key !== 'agents');
}

export async function runPlan(spaceId: string, sections: Section[], read: Read, at = new Date()): Promise<Plan> {
  const api = '/spaces/' + spaceId, base = '/app/space/' + spaceId;
  const wants = (key: Section) => sections.includes(key);
  // Read only selected inputs. Both task sections share one request.
  const [tasks, schedule, feed, pages, review, replies] = await Promise.allSettled([
    wants('tasks') || wants('learning') ? read<TaskList>(api + '/mytasks') : null,
    wants('learning') ? read<{ tasks: ProcedureTask[] }>(api + '/procedure-tasks') : null,
    wants('inbox') ? read<{ notifications: Notification[]; next: string | null }>(api + '/inbox?unread=1') : null,
    wants('recent') ? read<{ pages: PageMeta[] }>(api + '/pages') : null,
    wants('review') ? read<Health>(api + '/knowledge-health?days=90&offset=0') : null,
    wants('agents') ? read<unknown>(api + '/mcp/mine/handoffs?filter=unread') : null,
  ]);
  const groups: Group[] = [], failed: Section[] = [];
  const add = (key: Section, items: PlanItem[], route: string, more = false) =>
    groups.push({ key, items: items.slice(0, 6), link: base + route, more: more || items.length > 6 });

  const list = tasks.status === 'fulfilled' ? tasks.value : null;
  const learning = list && schedule.status === 'fulfilled' && schedule.value
    ? inboxLearning(spaceId, list, schedule.value.tasks, at) : null;
  if (wants('learning')) {
    if (!learning) failed.push('learning');
    else add('learning', [...learning.current, ...learning.missed].map(item => ({
      title: item.title, link: item.url, note: [item.kind, item.timeLabel].filter(Boolean).join(' · '),
    })), '/tasks');
  }
  if (wants('inbox')) {
    if (feed.status !== 'fulfilled' || !feed.value) failed.push('inbox');
    else {
      const notices = feed.value.notifications.filter(n => !n.read && n.payload.spaceId === spaceId);
      const { updates } = groupInbox(learning?.current ?? [], notices, list ?? undefined);
      add('inbox', updates.map(n => ({ title: notificationLabel(n), link: notificationTarget(n, spaceId) ?? base + '/inbox',
        pageId: n.payload.pageId })), '/inbox', !!feed.value.next);
    }
  }
  if (wants('agents')) {
    // Request only list metadata. Following an item is the member's choice.
    const agent = replies.status === 'fulfilled' && mailbox.safeParse(replies.value).data;
    if (!agent) failed.push('agents');
    else add('agents', agent.items.map(r => ({
      title: r.summary, note: r.agentName, link: base + '/inbox?view=agents&requestId=' + r.requestId,
    })), '/inbox?view=agents&filter=unread', agent.more);
  }
  if (wants('tasks')) {
    if (!list) failed.push('tasks');
    else add('tasks', list.tasks.map(t => ({ title: t.text, note: t.pageTitle, pageId: t.pageId,
      link: pageTaskUrl(spaceId, t) })), '/tasks');
  }
  if (wants('recent')) {
    if (pages.status !== 'fulfilled' || !pages.value) failed.push('recent');
    else add('recent', pages.value.pages.filter(p => !p.is_daily && !p.is_template &&
      Date.parse(p.updated_at) >= at.getTime() - 7 * 86400000)
      .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))
      .map(p => ({ title: p.title || 'Untitled', note: new Date(p.updated_at).toLocaleDateString(), pageId: p.id,
        link: base + '/page/' + encodeURIComponent(p.id) })), '/pages');
  }
  if (wants('review')) {
    if (review.status !== 'fulfilled' || !review.value) failed.push('review');
    else add('review', review.value.groups.filter(group => group.total > 0).map(group => ({
      title: issues[group.kind] + ' · ' + group.total, link: base + '/knowledge-health?issue=' + group.kind,
    })), '/knowledge-health');
  }
  return { groups, failed, at };
}

// Plain text only. Do not emit workspace strings as markup or let an
// imported task create another line in the checklist.
const line = (value: string) => value.replace(/[\s\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+/g, ' ').trim();
export function planText(groups: Group[], date: Date, origin: string) {
  return ['SET · ' + date.toLocaleDateString(), ...groups.filter(g => g.items.length).map(g =>
    planOptions[g.key] + '\n' + g.items.map(i => '[ ] ' + line(i.title) + (i.note ? ' · ' + line(i.note) : '') +
      '\n    ' + origin + i.link).join('\n'))].join('\n\n');
}
