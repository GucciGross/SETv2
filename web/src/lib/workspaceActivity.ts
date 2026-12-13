export interface ActivityDay { date: string; events: number }

/** Use the same UTC calendar keys as the workspace streak endpoint. */
export function weeklyActivity(days: ActivityDay[], today = new Date()) {
  const byDate = new Map(days.map(d => [d.date, d.events]));
  return Array.from({ length: 7 }, (_, i) => {
    const date = new Date(today);
    date.setUTCDate(date.getUTCDate() - (6 - i));
    return {
      day: date.toLocaleDateString('en', { weekday: 'short', timeZone: 'UTC' }),
      events: byDate.get(date.toISOString().slice(0, 10)) ?? 0,
    };
  });
}
