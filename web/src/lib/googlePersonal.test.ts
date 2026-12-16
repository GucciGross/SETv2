import { expect, it } from 'vitest';
import { createCalendarEvent, createGmailDraft, listGoogleItems, readGoogleItem } from './googlePersonal';

function fake(...items: unknown[]) {
  const calls: {url: URL; body?: object}[] = [];
  async function request<T>(url: string, body?: object): Promise<T> {
    calls.push({ url: new URL(url), body });
    const next = items.shift();
    if (next instanceof Error) throw next;
    return next as T;
  }
  return { request, calls };
}
const part = (type: string, text: string) => ({
  mimeType: 'text/' + type,
  body: { data: btoa(String.fromCharCode(...new TextEncoder().encode(text))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') },
});
const decode = (value: string) => new TextDecoder().decode(
  Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)));
const id = 'fixture_1';
const start = '2030-01-02T10:00:00-06:00', end = '2030-01-02T17:00:00Z';

it('bounds Gmail searches and fetches only headers until a message is selected', async () => {
  const messages = Array.from({ length: 14 }, (_, i) => ({ id: 'item-' + i }));
  const { request, calls } = fake({ messages }, ...messages.map(({ id }) => ({
    id, payload: { headers: [{ name: 'sUbJeCt', value: 'Notes' }, { name: 'Date', value: 'Monday' },
      { name: 'Bcc', value: 'private@example.invalid' }] },
  })));
  const query = 'review &maxResults=500';
  const list = await listGoogleItems(request, 'gmail', query);
  expect(list).toHaveLength(10);
  expect(list[0]).toEqual({ id: 'item-0', title: 'Notes', detail: 'Monday' });
  expect(calls).toHaveLength(11);
  expect(calls[0].url.searchParams.get('q')).toBe(query);
  expect(calls[0].url.searchParams.getAll('maxResults')).toEqual(['10']);
  expect(calls[0].url.searchParams.get('fields')).toBe('messages(id)');
  for (const {url, body} of calls.slice(1)) {
    expect(url.origin).toBe('https://gmail.googleapis.com');
    expect(url.searchParams.get('format')).toBe('metadata');
    expect(url.searchParams.getAll('metadataHeaders')).toEqual(['Subject', 'Date']);
    expect(body).toBeUndefined();
  }
});

it('prefers plain MIME alternatives and skips attached or embedded messages', async () => {
  const payload = { mimeType: 'multipart/mixed', headers: [{ name: 'Subject', value: 'Reminder' }], parts: [
    { mimeType: 'multipart/alternative', parts: [part('html', 'duplicate'), part('plain', 'Résumé 🍎\r\nFriday')] },
    { ...part('plain', 'attachment'), filename: 'private.txt' },
    { ...part('plain', 'attachment'), headers: [{ name: 'Content-Disposition', value: 'attachment' }] },
    { mimeType: 'text/plain', body: { attachmentId: 'private' } },
    { mimeType: 'message/rfc822', parts: [part('plain', 'attached mail')] },
    part('plain', 'Closing'),
  ] };
  const { request, calls } = fake({ id, payload });
  const source = await readGoogleItem(request, 'gmail', id);
  expect(source).toMatchObject({ id, title: 'Reminder', text: 'Résumé 🍎\nFriday\n\nClosing' });
  expect(calls).toHaveLength(1);
  expect(calls[0].url.pathname).toBe('/gmail/v1/users/me/messages/' + id);
  expect(calls[0].url.searchParams.get('format')).toBe('full');
});

it('extracts visible HTML as plain text without loading remote content or copying hidden details', async () => {
  const payload = part('html', '<head><style>.private{}</style></head><p>Terms &amp; notes</p>' +
    '<!--private--><div hidden>private</div><span style="display: none">private</span>' +
    '<img src="https://private.invalid/" onerror="alert()"><script>private()</script>' +
    '<a href="https://private.invalid">Visit</a><br>June &#x31;');
  const { request, calls } = fake({ id, payload });
  const source = await readGoogleItem(request, 'gmail', id);
  expect(source.text).toBe('Terms & notes\nVisit\nJune 1');
  expect(source.warnings.join(' ')).toContain('HTML');
  expect(calls).toHaveLength(1);
});

it('limits primary Calendar searches to upcoming events and imports only visible details', async () => {
  const item = { id, summary: 'Briefing', start: { date: '2030-01-01' }, end: { date: '2030-01-02' },
    location: 'Room A', description: '<b>Bring pencils</b>', attendees: [{email:'private@example.invalid'}],
    extendedProperties: { private: { hidden: 'do not copy' } }, conferenceData: { details: 'private' } };
  const { request, calls } = fake({ items: [item, { ...item, status: 'cancelled' }] }, item);
  expect(await listGoogleItems(request, 'calendar', 'meeting')).toEqual([{ id, title: 'Briefing', detail: '2030-01-01' }]);
  const { url } = calls[0];
  expect(url.origin + url.pathname).toBe('https://www.googleapis.com/calendar/v3/calendars/primary/events');
  expect(url.searchParams.get('q')).toBe('meeting');
  expect(url.searchParams.get('timeMin')).toMatch(/Z$/);
  expect(url.searchParams.get('singleEvents')).toBe('true');
  expect(url.searchParams.get('orderBy')).toBe('startTime');
  expect(url.searchParams.get('fields')).not.toContain('description');
  const source = await readGoogleItem(request, 'calendar', id);
  expect(source.text).toBe('Start: 2030-01-01\nEnd (exclusive): 2030-01-02\nLocation: Room A\nBring pencils');
  expect(calls[1].url.searchParams.get('fields')).not.toMatch(/attendees|extendedProperties|conferenceData/);
});

it('rejects invalid identifiers, mismatched responses, oversized bodies and unreadable mail', async () => {
  const { request, calls } = fake();
  for (const bad of ['../messages', 'other?fields=all', '', 'a'.repeat(257)]) {
    await expect(readGoogleItem(request, 'gmail', bad)).rejects.toThrow();
  }
  await expect(listGoogleItems(request, 'calendar', 'q'.repeat(201))).rejects.toThrow();
  expect(calls).toHaveLength(0);
  for (const message of [{ id: 'other', payload: part('plain', 'private') }, { id, payload: part('plain', 'a'.repeat(60001)) },
    { id, payload: { mimeType: 'text/plain', body: { data: '???' } } }, { id, payload: part('html', '<img src="missing">') }]) {
    await expect(readGoogleItem(fake(message).request, 'gmail', id)).rejects.toThrow();
  }
  await expect(readGoogleItem(fake({ id, status: 'cancelled' }).request, 'calendar', id)).rejects.toThrow();
});

it('creates exactly one plain-text Gmail draft with no recipients or send call', async () => {
  const { request, calls } = fake({ id });
  const title = 'Résumé 🍎 '.repeat(12);
  const result = await createGmailDraft(request, title, 'Body\nBcc: someone@example.invalid');
  expect(result.url).toBe('https://mail.google.com/mail/#drafts');
  expect(calls).toHaveLength(1);
  expect(calls[0].url.pathname).toBe('/gmail/v1/users/me/drafts');
  const { message } = calls[0].body as {message: {raw: string}};
  expect(calls[0].body).toEqual({ message: { raw: expect.stringMatching(/^[\w-]+$/) } });
  const [headers, body] = decode(message.raw).split('\r\n\r\n');
  expect(headers).not.toMatch(/^(?:to|cc|bcc|from):/im);
  expect(headers).toContain('Content-Type: text/plain');
  expect([...headers.matchAll(/=\?UTF-8\?B\?([^?]+)\?=/g)].map(m => decode(m[1])).join('')).toBe(title);
  expect(decode(body)).toBe('Body\r\nBcc: someone@example.invalid');
});

it('creates a private event without guests and only returns a trusted link', async () => {
  const { request, calls } = fake({ id, htmlLink: 'https://calendar.google.com/calendar/event?eid=abc&private=1' });
  const result = await createCalendarEvent(request, 'Review', '<script> &\nnotes', start, end);
  expect(result.url).toBe('https://calendar.google.com/calendar/event?eid=abc');
  expect(calls).toHaveLength(1);
  expect(calls[0].url.searchParams.get('sendUpdates')).toBe('none');
  expect(calls[0].body).toEqual({ summary: 'Review', description: '&lt;script&gt; &amp;<br>notes',
    start: {dateTime: start}, end: {dateTime: end}, visibility: 'private' });
  expect(await createCalendarEvent(fake({id, htmlLink: 'https://evil.invalid/'}).request, 'Review', 'text', start, end))
    .toEqual({ url: 'https://calendar.google.com/calendar/' });
});

it('rejects header injection, invalid times and over-limit input before any write', async () => {
  const { request, calls } = fake();
  await expect(createGmailDraft(request, 'Subject\r\nBcc: other', 'Body')).rejects.toThrow();
  await expect(createGmailDraft(request, 'Subject', 'a'.repeat(100001))).rejects.toThrow();
  for (const bad of [end, '2030-01-02T10:00:00', '2029-02-31T00:00:00Z']) {
    await expect(createCalendarEvent(request, 'Review', 'text', bad, end)).rejects.toThrow();
  }
  expect(calls).toHaveLength(0);
});
