import { describe, expect, it } from 'vitest';
import { practiceCalendar } from './practiceCalendar';

const workspace = '10000000-0000-4000-8000-000000000001';
const now = new Date('2026-01-01T12:00:00Z');
const origin = 'https://workspace.example.invalid';

describe('one-time practice reminder', () => {
  it('exports one private event and an alarm, linking only to workspace practice', () => {
    const url = 'https://fixture:secret@workspace.example.invalid/other?token=abc#lesson';
    const file = practiceCalendar(workspace, '2026-02-02T13:14:15.678Z', url, now)!;
    expect(file.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(file.split('\r\n').every(line => line.length <= 75)).toBe(true);
    const lines = file.replace(/\r\n /g, '').split('\r\n');
    expect(lines.filter(line => line === 'BEGIN:VEVENT')).toHaveLength(1);
    expect(lines).toContain('URL:' + origin + '/app/space/' + workspace + '/practice');
    expect(lines).toContain('DTSTART:20260202T131415Z');
    expect(lines).toContain('CLASS:PRIVATE');
    expect(lines).toContain('TRANSP:TRANSPARENT');
    expect(lines).toContain('BEGIN:VALARM');
    expect(lines).toContain('TRIGGER:PT0S');
    expect(file).not.toMatch(/RRULE|ATTENDEE|fixture|secret|token|lesson/);
  });

  it.each([
    ['2026-03-08T01:59:00-06:00', '20260308T075900Z'],
    ['2026-03-08T03:01:00-05:00', '20260308T080100Z'],
    ['2026-11-01T01:30:00-05:00', '20261101T063000Z'],
    ['2026-11-01T01:30:00-06:00', '20261101T073000Z'],
  ])('preserves the UTC instant across daylight saving changes for %s', (input, expected) => {
    expect(practiceCalendar(workspace, input, origin, now)).toContain('DTSTART:' + expected + '\r\n');
  });

  it('reuses the event identifier when downloaded again for the same instant', () => {
    const first = practiceCalendar(workspace, '2026-02-02T12:00:00Z', origin, now)!;
    const next = practiceCalendar(workspace, '2026-02-02T06:00:00-06:00', origin, new Date('2026-02-01'))!;
    const uid = first.split('\r\n').find(line => line.startsWith('UID:'));
    expect(uid).toBeTruthy();
    expect(next.split('\r\n')).toContain(uid);
  });

  it('opens the selected course without exporting titles or other URL parameters', () => {
    const course = '20000000-0000-4000-8000-000000000001';
    const from = origin + '/practice?path=other&answer=private#notes';
    const file = practiceCalendar(workspace, '2026-02-02T12:00:00Z', from, now, course)!;
    expect(file.split('\r\n').every(line => line.length <= 75)).toBe(true);
    const lines = file.replace(/\r\n /g, '').split('\r\n');
    const link = origin + '/app/space/' + workspace + '/practice?path=' + course;
    expect(lines).toContain('URL:' + link);
    expect(lines).toContain('DESCRIPTION:Open practice in SET\\n' + link);
    expect(lines).toContain('SUMMARY:SET practice');
    expect(lines).toContain('CLASS:PRIVATE');
    expect(lines.join('\n')).not.toMatch(/other|answer|private|notes/);
  });

  it('gives the same course and instant a stable ID distinct from other courses and workspace practice', () => {
    const course = 'a0000000-0000-4000-8000-000000000001';
    const uid = (pathId?: string, when = '2026-02-02T12:00:00Z') =>
      practiceCalendar(workspace, when, origin, now, pathId)!.replace(/\r\n /g, '').split('\r\n')
        .find(line => line.startsWith('UID:'));
    expect(uid()).toBe('UID:practice-' + workspace + '-20260202T120000Z@set');
    expect(uid(course)).toBeTruthy();
    expect(uid(course)).toBe(uid(course.toUpperCase(), '2026-02-02T06:00:00-06:00'));
    expect(uid(course)).not.toBe(uid());
    expect(uid(course)).not.toBe(uid('b0000000-0000-4000-8000-000000000001'));
  });

  it('refuses to include arbitrary text in the course link or event ID', () => {
    for (const value of ['Private title', 'a0000000-0000-4000-8000-000000000001&answer=x', 'x\r\nSUMMARY:Other']) {
      expect(practiceCalendar(workspace, '2026-02-02T12:00:00Z', origin, now, value)).toBeNull();
    }
  });

  it('does not export missing, invalid or elapsed review times', () => {
    for (const due of ['', 'unknown', '2026-01-01T11:59:59Z', now.toISOString()]) {
      expect(practiceCalendar(workspace, due, origin, now)).toBeNull();
    }
  });
});
