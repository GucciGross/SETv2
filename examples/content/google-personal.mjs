// Standalone JavaScript version of web/src/lib/googlePersonal.ts with a fetch adapter at the end.
const mail = 'https://gmail.googleapis.com/gmail/v1/users/me';
const events = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
const validId = (id) => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,256}$/.test(id);
const line = (s) => (s ?? '').replace(/[\x00-\x1f\x7f\s]+/g, ' ').trim();
const titleOf = (s) => s.slice(0, 160).replace(/[\uD800-\uDBFF]$/, '');
const header = (part, key) => line(part?.headers?.find(h => h.name.toLowerCase() === key)?.value);
const when = (value) => value?.dateTime || value?.date || '';
const missing = 'Google did not return the selected item. Check your account and selection.';
async function listGoogleItemsData(request, kind, query) {
    if (typeof query !== 'string' || query.length > 200 || /[\x00-\x1f]/.test(query))
        throw new Error('Search with up to 200 characters.');
    const params = new URLSearchParams({ maxResults: '10' });
    if (query.trim())
        params.set('q', query.trim());
    if (kind === 'calendar') {
        params.set('timeMin', new Date().toISOString());
        params.set('singleEvents', 'true');
        params.set('orderBy', 'startTime');
        params.set('fields', 'items(id,status,summary,start(date,dateTime))');
        const data = await request(events + '?' + params);
        return (data.items ?? []).slice(0, 10).filter(item => item.status !== 'cancelled' && validId(item.id))
            .map(item => ({ id: item.id, title: titleOf(line(item.summary) || 'Untitled event'), detail: when(item.start) }));
    }
    if (kind !== 'gmail')
        throw new Error('Choose Gmail or Calendar.');
    params.set('fields', 'messages(id)');
    const data = await request(mail + '/messages?' + params);
    const ids = (data.messages ?? []).slice(0, 10).map(item => item.id);
    if (!ids.every(validId))
        throw new Error(missing);
    // Gmail list returns only identifiers. Request headers, never message bodies,
    // snippets or recipient lists, until the user selects an individual message.
    return Promise.all(ids.map(async (id) => {
        const item = await request(mail + '/messages/' + id +
            '?format=metadata&metadataHeaders=Subject&metadataHeaders=Date&fields=id,payload(headers)');
        if (item.id !== id)
            throw new Error(missing);
        return { id, title: titleOf(header(item.payload, 'subject') || 'No subject'), detail: titleOf(header(item.payload, 'date')) };
    }));
}
// Convert HTML to text without loading it into a browser document. No image,
// link, stylesheet, tracking pixel, script or attribute is dereferenced.
function visibleText(html) {
    const entities = { amp: '&', lt: '<', gt: '>', nbsp: ' ', quot: '"', apos: "'", ndash: '–', mdash: '—' };
    const tokens = /<!--[\s\S]*?(?:-->|$)|<![^<>]*>|<\/?([a-z][\w:-]*)\b(?:[^<>"']|"[^"]*"|'[^']*')*>|[^<]+|</gi;
    const skip = [];
    const result = [];
    for (const [token, tag] of html.matchAll(tokens)) {
        if (!tag) {
            if (!skip.length && !token.startsWith('<!'))
                result.push(token);
            continue;
        }
        const element = tag.toLowerCase();
        if (token.startsWith('</')) {
            if (element === skip.at(-1))
                skip.pop();
        }
        else if (!/^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/.test(element) &&
            (skip.at(-1) === element || /^(head|title|style|script|noscript|iframe|template|object|svg|canvas|form)$/.test(element) ||
                /\s(?:hidden\b|aria-hidden\s*=\s*['"]?true)|(?:display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?:[;"'\s]|$))/i.test(token))) {
            skip.push(element);
        }
        if (!skip.length && /^(br|div|p|tr|li|h[1-6]|blockquote|hr)$/.test(element))
            result.push('\n');
        else if (!skip.length && /^(td|th)$/.test(element))
            result.push(' ');
    }
    return result.join('').replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (whole, key) => {
        if (!key.startsWith('#'))
            return Object.hasOwn(entities, key.toLowerCase()) ? entities[key.toLowerCase()] : whole;
        const code = /^#x/i.test(key) ? parseInt(key.slice(2), 16) : Number(key.slice(1));
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    }).replace(/[ \t]+/g, ' ').replace(/ ?\n(?: ?\n)*/g, '\n').trim();
}
// Skip file parts, including attached messages. Prefer the plain alternative
// once per multipart/alternative, while keeping separate inline text blocks.
function mailBody(part, depth = 0) {
    const empty = { text: '', html: false };
    if (depth > 20)
        throw new Error('Choose an email with a simpler message structure.');
    if (part.filename || part.body?.attachmentId || /^attachment\b/i.test(header(part, 'content-disposition')))
        return empty;
    const type = part.mimeType?.toLowerCase();
    if (type?.startsWith('multipart/')) {
        const parts = part.parts ?? [];
        if (type === 'multipart/alternative') {
            const plain = parts.find(p => p.mimeType?.toLowerCase() === 'text/plain');
            if (plain) {
                const value = mailBody(plain, depth + 1);
                if (value.text)
                    return value;
            }
        }
        const values = parts.map(p => mailBody(p, depth + 1)).filter(p => p.text);
        if (type === 'multipart/alternative')
            return values.find(p => !p.html) ?? values[0] ?? empty;
        return { text: values.map(p => p.text).join('\n\n'), html: values.some(p => p.html) };
    }
    const data = part.body?.data;
    if (!data || (type !== 'text/plain' && type !== 'text/html'))
        return empty;
    if (data.length > 2_000_000)
        throw new Error('Choose a shorter email.');
    const charset = header(part, 'content-type').match(/charset\s*=\s*["']?([\w.-]+)/i)?.[1] ?? 'utf-8';
    let decoded;
    try {
        const bytes = atob(data.replace(/-/g, '+').replace(/_/g, '/'));
        decoded = new TextDecoder(charset, { fatal: true }).decode(Uint8Array.from(bytes, c => c.charCodeAt(0)));
    }
    catch {
        throw new Error('This message encoding could not be read. Copy the text manually.');
    }
    const html = type === 'text/html';
    return { text: html ? visibleText(decoded) : decoded.replace(/\r\n?/g, '\n').trim(), html };
}
async function readGoogleItemData(request, kind, id) {
    if (!validId(id))
        throw new Error('Choose a Google item ID.');
    let title, text;
    const warnings = [];
    if (kind === 'gmail') {
        const message = await request(mail + '/messages/' + id + '?format=full&fields=id,payload');
        if (message.id !== id || !message.payload)
            throw new Error(missing);
        title = header(message.payload, 'subject') || 'No subject';
        const body = mailBody(message.payload);
        text = body.text;
        warnings.push('Only the message body is imported. Check quoted replies and signatures. Attachments are excluded.');
        if (body.html)
            warnings.push('HTML was converted to text. Check the wording against the original.');
    }
    else if (kind === 'calendar') {
        const event = await request(events + '/' + id +
            '?fields=id,status,summary,start(date,dateTime),end(date,dateTime),location,description');
        if (event.id !== id || event.status === 'cancelled' || !when(event.start) || !when(event.end))
            throw new Error(missing);
        title = line(event.summary) || 'Untitled event';
        text = ['Start: ' + when(event.start), (event.end?.date ? 'End (exclusive): ' : 'End: ') + when(event.end),
            event.location && 'Location: ' + line(event.location), event.description && visibleText(event.description)]
            .filter(Boolean).join('\n');
        warnings.push('Only event times, location and description are imported. Review the text for private details.');
    }
    else
        throw new Error('Choose Gmail or Calendar.');
    if (!text.trim() || /[\x00-\x08\x0b\x0c\x0e-\x1f\uD800-\uDFFF]/u.test(text))
        throw new Error('Choose an item with readable text.');
    if (text.length > 60_000)
        throw new Error('Choose up to 60,000 characters of source text.');
    if (title.length > 160)
        warnings.push('The source title was shortened to 160 characters.');
    return { id, title: titleOf(title), text, warnings };
}
function reviewed(title, text) {
    if (typeof title !== 'string' || !title.trim() || title.length > 160 || /[\x00-\x1f\x7f\uD800-\uDFFF]/u.test(title) ||
        typeof text !== 'string' || !text.trim() || text.length > 100_000 || /[\x00\uD800-\uDFFF]/u.test(text)) {
        throw new Error('Review a one-line title and a nonempty draft within SET limits.');
    }
}
function base64(text) {
    const bytes = new TextEncoder().encode(text);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192)
        binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(binary);
}
async function createGmailDraftData(request, title, text) {
    reviewed(title, text);
    // Fold RFC 2047 encoded words on code point boundaries. The body is plain
    // text, encoded independently, with no To, Cc, Bcc or thread association.
    const words = [];
    let chunk = '';
    for (const char of title) {
        if (base64(chunk + char).length > 56) {
            words.push(chunk);
            chunk = '';
        }
        chunk += char;
    }
    words.push(chunk);
    const raw = ['Subject: ' + words.map(w => '=?UTF-8?B?' + base64(w) + '?=').join('\r\n '),
        'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '',
        base64(text.replace(/\r\n?|\n/g, '\r\n')).match(/.{1,76}/g).join('\r\n')].join('\r\n');
    const message = { raw: base64(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') };
    const draft = await request(mail + '/drafts?fields=id', { message });
    if (!validId(draft?.id))
        throw new Error('Creation was not confirmed. Check Gmail drafts before retrying.');
    return { url: 'https://mail.google.com/mail/#drafts' };
}
async function createCalendarEventData(request, title, text, startISO, endISO) {
    reviewed(title, text);
    const time = (value) => {
        if (typeof value !== 'string' ||
            !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value))
            return NaN;
        const day = value.slice(0, 10);
        const timestamp = Date.parse(value);
        return Number.isFinite(timestamp) && new Date(day).toISOString().startsWith(day) ? timestamp : NaN;
    };
    if (!(time(startISO) < time(endISO)))
        throw new Error('Choose a start time and a later end time with time zones.');
    const description = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r\n?|\n/g, '<br>');
    const event = await request(events + '?sendUpdates=none&fields=id,htmlLink', {
        summary: title, description, start: { dateTime: startISO }, end: { dateTime: endISO }, visibility: 'private',
    });
    if (!validId(event?.id))
        throw new Error('Creation was not confirmed. Check Calendar before retrying.');
    const eid = event.htmlLink?.match(/^https:\/\/(?:calendar|www)\.google\.com\/calendar\/event\?eid=([\w=-]{1,1024})(?:&|$)/)?.[1];
    return { url: 'https://calendar.google.com/calendar/' + (eid ? 'event?eid=' + eid : '') };
}

// Provide a Google-only authorized fetch wrapper, never the SET client. Preserve
// init and its abort signal, add only the OAuth header, and disable all retries.
function authorized(googleFetch) {
  if (typeof googleFetch !== 'function') throw new TypeError('Supply an authorized Google fetch function.');
  return async (url, body) => {
    try {
      const response = await googleFetch(url, {
        method: body ? 'POST' : 'GET', redirect: 'error', credentials: 'omit', cache: 'no-store',
        referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(30_000),
        ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      });
      if (!response.ok || response.redirected || (response.url && response.url !== url)) throw new Error();
      const data = await response.json();
      if (!data || typeof data !== 'object' || data.error) throw new Error();
      return data;
    } catch {
      if (body) throw new Error('Creation was not confirmed. Check your Google account before trying again.');
      throw new Error('Cannot read the Google item. Check authorization and access.');
    }
  };
}

// Request only gmail.readonly or calendar.events.owned.readonly for the current operation.
export function listGoogleItems(googleFetch, kind, query = '') {
  return listGoogleItemsData(authorized(googleFetch), kind, query);
}

export async function readGoogleItem(googleFetch, kind, id) {
  return { kind, ...await readGoogleItemData(authorized(googleFetch), kind, id) };
}

// After explicit review, use gmail.compose or calendar.events.owned respectively.
// Creating the draft does not send a message. No guests are added to the event.
export function createGmailDraft(googleFetch, title, text) {
  return createGmailDraftData(authorized(googleFetch), title, text);
}

export function createCalendarEvent(googleFetch, title, text, startISO, endISO) {
  return createCalendarEventData(authorized(googleFetch), title, text, startISO, endISO);
}
