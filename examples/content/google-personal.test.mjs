import assert from 'node:assert/strict';
import test from 'node:test';
import { createCalendarEvent, createGmailDraft, listGoogleItems, readGoogleItem } from './google-personal.mjs';

function fake(...results) {
  const calls = [];
  const send = async (url, init) => {
    calls.push({ url: new URL(url), ...init });
    const value = results.shift();
    if (value instanceof Error) throw value;
    return value instanceof Response ? value : Response.json(value);
  };
  return { send, calls };
}

const id = 'item_1';
const start = '2030-01-02T14:00:00Z', end = '2030-01-02T15:00:00Z';

test('Gmail header search and selected body extraction stay separate and exclude attachment contents', async () => {
  const headers = [{ name: 'Subject', value: 'Review' }, { name: 'Date', value: 'Monday' }];
  const encoded = text => ({ data: Buffer.from(text).toString('base64url') });
  const { send, calls } = fake({ messages: [{ id }] }, { id, payload: { headers } },
    { id, payload: { headers, mimeType: 'multipart/mixed', parts: [
      { mimeType: 'text/html', body: encoded('<p>Résumé &amp; agenda</p><script>hidden</script>') },
      { filename: 'attached.txt', mimeType: 'text/plain', body: encoded('private') },
    ] } });
  assert.deepEqual(await listGoogleItems(send, 'gmail', 'cats & dogs'), [{ id, title: 'Review', detail: 'Monday' }]);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url.searchParams.get('q'), 'cats & dogs');
  assert.equal(calls[1].url.searchParams.get('format'), 'metadata');
  const source = await readGoogleItem(send, 'gmail', id);
  assert.equal(source.kind, 'gmail');
  assert.equal(source.text, 'Résumé & agenda');
  assert.equal(calls.length, 3);
  for (const call of calls) {
    assert.equal(call.url.origin, 'https://gmail.googleapis.com');
    assert.equal(call.method, 'GET');
    assert.equal(call.credentials, 'omit');
    assert.equal(call.referrerPolicy, 'no-referrer');
    assert.equal(call.cache, 'no-store');
    assert.equal(call.redirect, 'error');
  }
});

test('only a selected primary event becomes a draft source and guest data is excluded', async () => {
  const event = { id, summary: 'Planning', start: { dateTime: start }, end: { dateTime: end },
    description: 'Room <b>2</b>', attendees: [{ email: 'private@example.invalid' }] };
  const { send, calls } = fake({ items: [event] }, event);
  assert.deepEqual(await listGoogleItems(send, 'calendar'), [{ id, title: 'Planning', detail: start }]);
  const source = await readGoogleItem(send, 'calendar', id);
  assert.equal(source.kind, 'calendar');
  assert.equal(source.text, 'Start: ' + start + '\nEnd: ' + end + '\nRoom 2');
  assert.ok(!JSON.stringify(source).includes('private@example.invalid'));
  assert.ok(calls.every(call => call.url.pathname.startsWith('/calendar/v3/calendars/primary/events')));
});

test('exports issue a single JSON create for an unsent draft or a private event without guests', async () => {
  const { send, calls } = fake({ id }, { id, htmlLink: 'https://other.invalid' });
  assert.equal((await createGmailDraft(send, 'Notes', 'Ready')).url, 'https://mail.google.com/mail/#drafts');
  assert.equal((await createCalendarEvent(send, 'Review', 'Notes', start, end)).url, 'https://calendar.google.com/calendar/');
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.equal(call.method, 'POST');
    assert.equal(call.headers['Content-Type'], 'application/json');
    assert.equal(call.redirect, 'error');
    assert.equal(call.credentials, 'omit');
  }
  assert.equal(calls[0].url.pathname, '/gmail/v1/users/me/drafts');
  const mime = Buffer.from(JSON.parse(calls[0].body).message.raw, 'base64url').toString();
  assert.doesNotMatch(mime, /^(?:to|cc|bcc):/im);
  assert.equal(calls[1].url.searchParams.get('sendUpdates'), 'none');
  assert.deepEqual(JSON.parse(calls[1].body), {
    summary: 'Review', description: 'Notes', start: { dateTime: start }, end: { dateTime: end }, visibility: 'private',
  });
});

test('rejects invalid inputs before authorization, masks errors and never retries an uncertain create', async () => {
  const { send, calls } = fake();
  await assert.rejects(readGoogleItem(send, 'gmail', '../messages'));
  await assert.rejects(listGoogleItems(send, 'other'));
  await assert.rejects(createGmailDraft(send, 'Title\r\nTo: hidden', 'text'));
  await assert.rejects(createCalendarEvent(send, 'Review', 'Notes', end, start));
  assert.equal(calls.length, 0);
  const redirected = Response.json({ id });
  Object.defineProperty(redirected, 'redirected', { value: true });
  for (const response of [new Error('sensitive'), Response.redirect('https://other.invalid'), redirected,
    new Response('sensitive', { status: 403 }), {}]) {
    const client = fake(response);
    await assert.rejects(createGmailDraft(client.send, 'Subject', 'Body'), /Creation was not confirmed\. Check/);
    assert.equal(client.calls.length, 1);
  }
  await assert.rejects(readGoogleItem(fake(new Error('sensitive')).send, 'calendar', id), /Check authorization/);
});
