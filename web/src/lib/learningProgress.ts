import type { PageMastery } from './mastery';

export type StudyDay = { day: string; lessons: number; submissions: number };
export function weekTotals(days: StudyDay[]) {
  let lessons = 0, submissions = 0, active = 0, high = 1;
  for (const day of days) {
    lessons += day.lessons;
    submissions += day.submissions;
    const total = day.lessons + day.submissions;
    if (total > 0) active++;
    high = Math.max(high, total);
  }
  return { lessons, submissions, active, high };
}

export function studyGoal(value: unknown) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 && n <= 7 ? n : 0;
}

export const topics = { decaying: 'Needs review', learning: 'Learning', mastered: 'Mastered' };
export type TopicStatus = keyof typeof topics;
type Topic = { id: string; title: string; state: TopicStatus; entry: PageMastery };

export function groupTopics(pages: { id: string; title: string }[], mastery: Record<string, PageMastery>) {
  const groups: Record<TopicStatus, Topic[]> = { decaying: [], learning: [], mastered: [] };
  for (const { id, title } of pages) {
    const entry = mastery[id];
    // An earlier release can have excellent scores and no current assignment.
    if (!entry || entry.state === 'untested') continue;
    groups[entry.state].push({ id, title, state: entry.state, entry });
  }
  for (const group of Object.values(groups)) group.sort((a, b) => a.title.localeCompare(b.title));
  return groups;
}
