export interface ReportTemplate {
  id: string;
  name: string;
  instructions: string;
}

export interface ResearchPreferences {
  chatModel?: string;
  visionModel?: string;
  firecrawlConfigured?: boolean;
  firecrawlUrl?: string;
  maxPages?: number;
  maxMinutes?: number;
  style?: string;
  templates?: ReportTemplate[];
}

export const reportStyles = [
  ['ste', 'Simplified Technical English'],
  ['professional', 'Professional analysis'],
  ['executive', 'Executive brief'],
  ['study', 'Study notes'],
] as const;

export function reportOptions(preferences: ResearchPreferences, params: URLSearchParams) {
  const templates = preferences.templates ?? [];
  const styles = [...reportStyles, ...templates.map(t => [`tpl:${t.id}`, t.name] as const)];
  const style = [params.get('style'), preferences.style].find(value => styles.some(([id]) => id === value)) ?? 'ste';
  const validTime = (value?: number): value is number =>
    typeof value === 'number' && Number.isInteger(value) && value >= 5 && value <= 4320;
  const limit = validTime(preferences.maxMinutes) ? preferences.maxMinutes : 4320;
  const requested = Number(params.get('minutes'));
  const minutes = Math.min(validTime(requested) ? requested : 25, limit);
  const durations = [...new Set([5, 15, 25, 60, 180, 720, 1440, 2880, 4320, limit, minutes])]
    .filter(time => time <= limit).sort((a, b) => a - b);
  return { style, styles, minutes, durations };
}

export function durationLabel(minutes: number) {
  if (minutes % 1440 === 0) return minutes === 1440 ? '1 day' : minutes / 1440 + ' days';
  if (minutes % 60 === 0) return minutes === 60 ? '1 hour' : minutes / 60 + ' hours';
  return minutes + ' minutes';
}
