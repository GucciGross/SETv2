import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { htmlEmail, sendMail } from '../src/lib/mail.js';
import { config } from '../src/config.js';

test('transactional mail uses a responsive neutral sheet', () => {
  const html = htmlEmail('Reset your password', 'This link expires in 1 hour.', {
    label: 'Choose a new password', url: 'https://set.example.test/reset?token=synthetic',
  });
  assert.match(html, /max-width:560px/);
  assert.match(html, /width="100%"/);
  assert.match(html, /background:#f5f5f2/);
  assert.match(html, /color:#202120/);
  assert.match(html, /background:#ffffff/);
  assert.match(html, /bgcolor="#ffffff" style="[^"]*font-family:[^"]*sans-serif/, 'sheet keeps its fonts when an email client discards body styles');
  assert.match(html, /font-size:26px/);
  assert.match(html, /font-size:16px/);
  assert.match(html, /border-radius:4px/);
  assert.match(html, /mso-hide:all/);
  assert.match(html, /word-break:break-all/);
  assert.doesNotMatch(html, /<img|gradient|<script|<link\b/i);
});

test('mail treats titles, paragraphs and action labels as text', () => {
  const input = `Zoë <img src=x> & "Team" 'SET'`;
  const escaped = 'Zoë &lt;img src=x&gt; &amp; &quot;Team&quot; &#39;SET&#39;';
  const html = htmlEmail(input, `${input}\n\nSecond paragraph`, {
    label: input, url: 'https://set.example.test/reset?token=synthetic&next=%2Fhome&quote="value"',
  });
  assert.ok(html.includes(escaped));
  assert.equal(html.split(escaped).length - 1, 5, 'document title, preheader, heading, body and label are escaped');
  assert.match(html, /<p[^>]*>Second paragraph<\/p>/);
  assert.ok(html.includes('href="https://set.example.test/reset?token=synthetic&amp;next=%2Fhome&amp;quote=&quot;value&quot;"'));
  assert.doesNotMatch(html, /<img/);
});

test('mail keeps absolute HTTP(S) destinations unchanged, including self-hosted links', () => {
  for (const url of [
    'https://set.example.test/subpath//join?token=synthetic&next=%2Fhome#anchor',
    'http://localhost:5173/reset?token=synthetic',
    'http://127.0.0.1:8080/reset?token=synthetic',
    'http://[::1]:8080/reset?token=synthetic',
  ]) {
    const html = htmlEmail('Title', 'Body', { label: 'Open SET', url });
    const escaped = url.replaceAll('&', '&amp;');
    assert.ok(html.includes(`href="${escaped}"`), url);
    assert.ok(html.includes(`Or paste this link: ${escaped}`), url);
  }
});

test('mail does not create actions for unsafe or malformed URLs', () => {
  for (const url of [
    'javascript:alert(1)', 'data:text/html,<script>alert(1)</script>',
    '//set.example.test/reset', '/reset?token=synthetic', 'mailto:mate@example.test',
    'https://', 'https://[bad', 'https://set.example.test/\nreset',
    ' https://set.example.test/reset', 'https:\\set.example.test/reset',
  ]) {
    const html = htmlEmail('Title', 'Body', { label: 'Open SET', url });
    assert.doesNotMatch(html, /<a\b|href=|Or paste this link:/, url);
  }
  assert.doesNotMatch(htmlEmail('Title', 'Body'), /<a\b|href=|Or paste this link:/);
});

test('mail transport preserves recipients, subject, text, HTML and API headers without sending', async (t) => {
  const original = { key: config.forwardEmail.apiKey, host: config.smtp.host };
  config.forwardEmail.apiKey = 'synthetic-mail-test';
  config.smtp.host = undefined;
  const input = { to: 'mate@example.test', subject: 'SET & team', text: 'Plain text\n\nhttps://set.example.test/reset?token=synthetic', html: htmlEmail('SET', 'Body') };
  const requests: Array<{ url: unknown; init: RequestInit }> = [];
  t.mock.method(globalThis, 'fetch', async (url: unknown, init: RequestInit) => {
    requests.push({ url, init });
    return new Response('', { status: 200 });
  });
  try {
    assert.deepEqual(await sendMail(input), { sent: true, provider: 'forwardemail' });
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, 'https://api.forwardemail.net/v1/emails');
    assert.equal(requests[0].init.method, 'POST');
    assert.deepEqual(requests[0].init.headers, {
      'content-type': 'application/json', authorization: `Basic ${Buffer.from('synthetic-mail-test:').toString('base64')}`,
    });
    assert.deepEqual(JSON.parse(String(requests[0].init.body)), { from: config.forwardEmail.from, ...input });
    assert.ok(requests[0].init.signal instanceof AbortSignal);
    assert.deepEqual(await sendMail({ to: input.to, subject: input.subject, text: input.text }), { sent: true, provider: 'forwardemail' });
    assert.equal('html' in JSON.parse(String(requests[1].init.body)), false, 'text-only transport remains supported');
    config.forwardEmail.apiKey = undefined;
    assert.deepEqual(await sendMail(input), { sent: false });
    assert.equal(requests.length, 2, 'no configured transport means no new request');
  } finally {
    config.forwardEmail.apiKey = original.key;
    config.smtp.host = original.host;
  }
});

test('provider errors and exceptions retain delivery failure behavior', async (t) => {
  const original = { key: config.forwardEmail.apiKey, host: config.smtp.host };
  config.forwardEmail.apiKey = 'synthetic-mail-test';
  config.smtp.host = undefined;
  const logs: string[] = [];
  t.mock.method(console, 'error', (message: string) => logs.push(message));
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    if (++calls === 1) return new Response('token=synthetic-secret', { status: 422 });
    throw new Error('synthetic network failure');
  });
  try {
    const input = { to: 'mate@example.test', subject: 'SET', text: 'Body' };
    assert.deepEqual(await sendMail(input), { sent: false });
    assert.deepEqual(await sendMail(input), { sent: false });
    assert.equal(calls, 2);
    assert.equal(logs.length, 2);
    assert.deepEqual(logs, ['[mail] forwardemail error 422', '[mail] forwardemail request failed']);
    assert.doesNotMatch(logs.join('\n'), /synthetic-secret/);
  } finally {
    config.forwardEmail.apiKey = original.key;
    config.smtp.host = original.host;
  }
});

test('SMTP fallback receives unchanged content and settings without opening a connection', async (t) => {
  const original = { key: config.forwardEmail.apiKey, smtp: { ...config.smtp } };
  config.forwardEmail.apiKey = 'synthetic-mail-test';
  Object.assign(config.smtp, { host: 'smtp.example.test', port: 587, user: 'synthetic', pass: 'synthetic', from: 'SET <noreply@example.test>' });
  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 503 }));
  t.mock.method(console, 'error', () => {});
  // Substitute the CJS transport before mail.ts's first lazy nodemailer import.
  const nodemailer = createRequire(import.meta.url)('nodemailer');
  const options: unknown[] = [];
  const messages: unknown[] = [];
  t.mock.method(nodemailer, 'createTransport', (settings: unknown) => {
    options.push(settings);
    return { sendMail: async (message: unknown) => {
      messages.push(message);
      if (messages.length === 3) throw new Error('synthetic SMTP failure');
    } };
  });
  const input = { to: 'mate@example.test', subject: 'SET invite', text: 'Plain text', html: htmlEmail('SET', 'Body') };
  try {
    assert.deepEqual(await sendMail(input), { sent: true, provider: 'smtp' });
    assert.deepEqual(options[0], { host: 'smtp.example.test', port: 587, auth: { user: 'synthetic', pass: 'synthetic' } });
    assert.deepEqual(messages[0], { from: 'SET <noreply@example.test>', ...input });
    config.forwardEmail.apiKey = undefined;
    config.smtp.user = undefined;
    assert.deepEqual(await sendMail(input), { sent: true, provider: 'smtp' });
    assert.deepEqual(options[1], { host: 'smtp.example.test', port: 587, auth: undefined });
    assert.deepEqual(messages[1], messages[0]);
    assert.deepEqual(await sendMail(input), { sent: false });
    assert.equal(messages.length, 3);
  } finally { config.forwardEmail.apiKey = original.key; Object.assign(config.smtp, original.smtp); }
});
