import { z } from 'zod';

const separators = ',;\t';
const emailHeader = /^(email|email address)$/i;
const rowLimit = 'Use at most 1,000 email addresses at a time.';
const headerError = 'For multiple columns, include one Email or Email Address header.';

// Split only outside quoted cells. A quote in the middle of a field or text
// after a closing quote could shift which column contains the address.
function parseRow(line: string, delimiters = separators) {
  const cells: string[] = [];
  const used = new Set<string>();
  let value = '', quoted = false, closed = false;
  const malformed = 'Check the quotation marks in the roster.';
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c !== '"') value += c;
      else if (line[i + 1] === '"') { value += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (delimiters.includes(c)) {
      used.add(c);
      cells.push(value.trim());
      value = '';
      closed = false;
    } else if (c === '"') {
      if (closed || value.trim()) throw new Error(malformed);
      quoted = true;
    } else if (closed && c.trim()) throw new Error(malformed);
    else value += c;
  }
  if (quoted) throw new Error(malformed);
  cells.push(value.trim());
  return { cells, used };
}

function rosterEmails(text: string) {
  if (text.length > 65536 || new TextEncoder().encode(text).length > 65536) {
    throw new Error('Choose a roster of 64 KiB or less.');
  }
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffd\ud800-\udfff]/u.test(text)) {
    throw new Error('Use a UTF-8 text, CSV or TSV roster.');
  }
  const lines = text.replace(/^\ufeff/, '').split(/\r\n?|\n/).filter(line => line.trim());
  if (!lines.length) throw new Error('Enter at least one email address.');
  const { cells: header, used } = parseRow(lines[0]);
  const column = header.findIndex(cell => emailHeader.test(cell));
  if (column >= 0) {
    if (used.size > 1 || header.some(cell => !cell || cell.includes('@')) ||
      header.filter(cell => emailHeader.test(cell)).length !== 1 ||
      new Set(header.map(cell => cell.toLowerCase())).size !== header.length) throw new Error(headerError);
    if (lines.length === 1) throw new Error('Add email addresses below the header.');
    if (lines.length - 1 > 1000) throw new Error(rowLimit);
    const [separator] = used;
    return lines.slice(1).map(line => {
      const { cells } = parseRow(line, separator);
      if (cells.length !== header.length) throw new Error('Each row must have the same columns as the header.');
      if (emailHeader.test(cells[column])) throw new Error('Keep the header only on the first row.');
      return cells[column];
    });
  }

  const emails: string[] = [];
  for (const line of lines) {
    const { cells } = parseRow(line);
    // Headerless lists can contain several addresses, never a name/email table.
    if (cells.length > 1 && cells.some(cell => !cell.includes('@'))) throw new Error(headerError);
    if (emails.length + cells.length > 1000) throw new Error(rowLimit);
    emails.push(...cells);
  }
  return emails;
}

export function matchRoster(text: string, members: { id: string; email?: string }[], selected: string[]) {
  const emails = rosterEmails(text);
  const byEmail = new Map<string, string | null>();
  for (const member of members) {
    const key = member.email?.trim().toLowerCase();
    if (!key) continue;
    const prior = byEmail.get(key);
    byEmail.set(key, prior === undefined || prior === member.id ? member.id : null);
  }
  const chosen = new Set(selected), seen = new Set<string>(), matched = new Set<string>();
  const add: string[] = [], missing: string[] = [];
  let already = 0, duplicates = 0, invalid = 0;
  for (const value of emails) {
    const email = value.toLowerCase();
    if (!z.regexes.email.test(email)) { invalid++; continue; }
    const id = byEmail.get(email);
    if (id === null) throw new Error('An email matches more than one member. Select those members individually.');
    if (seen.has(email) || (id && matched.has(id))) { duplicates++; continue; }
    seen.add(email);
    if (!id) { missing.push(email); continue; }
    matched.add(id);
    if (chosen.has(id)) already++;
    else add.push(id);
  }
  return { add, already, duplicates, missing, invalid };
}
