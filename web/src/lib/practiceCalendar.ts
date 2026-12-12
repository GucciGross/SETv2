import { practiceUrl } from './learningPaths';

const stamp = (date: Date) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');

/** A single review, independent of the learner's answers or current URL parameters. */
export function practiceCalendar(spaceId: string, dueAt: string, origin: string, now = new Date(), pathId?: string) {
  const start = new Date(dueAt);
  if (!(start > now)) return null;
  if (pathId !== undefined && !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(pathId)) return null;
  const scope = encodeURIComponent(spaceId) + (pathId ? '-' + pathId.toLowerCase() : '');
  const link = new URL(practiceUrl(spaceId, pathId), new URL(origin).origin).href;
  const when = stamp(start);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//SET//Practice//EN',
    'BEGIN:VEVENT',
    'UID:practice-' + scope + '-' + when + '@set',
    'DTSTAMP:' + stamp(now),
    'DTSTART:' + when,
    'DURATION:PT10M',
    'TRANSP:TRANSPARENT',
    'CLASS:PRIVATE',
    'SUMMARY:SET practice',
    'URL:' + link,
    'DESCRIPTION:Open practice in SET\\n' + link,
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'TRIGGER:PT0S',
    'DESCRIPTION:Time to practice in SET',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  // Encoded URLs and all other lines are ASCII. Keep each physical line
  // within 75 octets including the space introducing a continuation.
  return lines.map(line => line.replace(/(.{74})(?=.)/g, '$1\r\n ')).join('\r\n') + '\r\n';
}
