import { describe, expect, it } from 'vitest';
import { durationLabel, reportOptions } from './reportOptions';

describe('research setup', () => {
  const preferences = {
    style: 'study', maxMinutes: 17,
    templates: [{ id: 'opening', name: 'Opening', instructions: 'Three steps.' }],
  };
  it('uses the workspace style and includes the exact workspace limit', () => {
    const form = reportOptions(preferences, new URLSearchParams());
    expect(form.style).toBe('study');
    expect(form.minutes).toBe(17);
    expect(form.durations).toEqual([5, 15, 17]);
    expect(durationLabel(17)).toBe('17 minutes');
  });
  it('keeps an available template and time in a shared link', () => {
    const form = reportOptions(preferences, new URLSearchParams('style=tpl%3Aopening&minutes=8'));
    expect(form.style).toBe('tpl:opening');
    expect(form.durations).toEqual([5, 8, 15, 17]);
    expect(form.minutes).toBe(8);
  });
  it('never selects an unknown template or offers a time above the cap', () => {
    const form = reportOptions(preferences, new URLSearchParams('style=tpl:removed&minutes=720'));
    expect(form.style).toBe('study');
    expect(form.minutes).toBe(17);
    expect(form.durations.at(-1)).toBe(17);
  });
  it('uses the server defaults for invalid preferences and malformed links', () => {
    const form = reportOptions({ maxMinutes: 2, style: 'other' }, new URLSearchParams('minutes=5.5'));
    expect(form.style).toBe('ste');
    expect(form.minutes).toBe(25);
    expect(form.durations.at(-1)).toBe(4320);
    expect(durationLabel(1440)).toBe('1 day');
    expect(durationLabel(180)).toBe('3 hours');
  });
});
