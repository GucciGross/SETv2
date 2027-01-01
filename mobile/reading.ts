import type { ComposerDraft, Session, Space } from './session';

export type PageSummary = {
  id: string;
  title: string;
  icon?: string | null;
  updated_at: string;
  is_template: boolean;
};

export function pageList(pages: PageSummary[]) {
  return pages.filter(p => !p.is_template).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

export function matchesTitle(page: PageSummary, query: string) {
  return (page.title || 'Untitled').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
}

// Search the whole, already ordered pageList before limiting the Home preview.
export function pageResults(pages: PageSummary[], query: string, limit?: number) {
  const searching = pages.length > 0 && !!query.trim();
  const matches = searching ? pages.filter(page => matchesTitle(page, query)) : pages;
  const rows = limit === undefined ? matches : matches.slice(0, limit);
  return { rows, searching, count: matches.length };
}

// Only a complete, visible web address can open another app.
export function webAddress(text: string) {
  const raw = text.trim();
  if (!/^https?:\/\/[^\s\\]+$/i.test(raw)) return;
  try {
    const url = new URL(raw);
    if (!url.username && !url.password && url.hostname) return url;
  } catch { /* Leave malformed addresses as plain text. */ }
}

export function sharedTitle(value: string) {
  const link = webAddress(value);
  const firstLine = value.trim().split(/[\r\n]/, 1)[0];
  const title = link ? link.host + link.pathname.replace(/\/$/, '') : firstLine;
  return Array.from(title).slice(0, 80).join('').trim();
}

export function writingPreview(space: Space, notes: ReadonlyMap<string, ComposerDraft>) {
  if (space.cloud?.active === false || (space.role !== 'editor' && space.role !== 'owner')) return;
  const note = notes.get(space.id);
  if (!note) return;
  const { attachment, files } = note;
  const text = note.title.trim() || note.body.trim().split(/[\r\n]/, 1)[0];
  if (!text && !attachment && !files.length) return;

  const title = sharedTitle(text || attachment?.name.trim() || files[0]?.name.trim() || 'Attachment');
  // Uploading a file shares it immediately, even while the page is still a draft.
  const details = [];
  if (attachment) details.push(attachment.missing ? 'File missing' : 'File selected');
  if (files.length) details.push(files.length === 1 ? '1 file already uploaded' : files.length + ' files already uploaded');
  return { title, details: details.join(' · ') };
}

// Separate deliveries are separate Markdown paragraphs. A soft break would
// merge a link with the preceding text and hide its Open link action.
export function appendShare(note: { title: string; body: string }, value: string) {
  return {
    title: note.title || sharedTitle(value),
    body: [note.body, value].filter(Boolean).join('\n\n'),
  };
}

type Mark = { type: string; attrs?: { href?: string } };
type Inline = { type: 'text'; text: string; marks?: Mark[] };

export function inlineText(part: Inline) {
  return part.marks?.some(fileMark) ? 'Attachment · ' + part.text : part.text;
}

export function fileMark(mark: Mark) {
  return mark?.type === 'link' && /^\/api\/files\/[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(mark.attrs?.href ?? '');
}

export function withFiles(body: string, files: { name: string; id: string }[]) {
  return [body, ...files.map(file => {
    const label = file.name.replace(/[\[\]\\\r\n]/g, ' ').trim() || 'Attachment';
    return '[' + label + '](/api/files/' + file.id + ')';
  })].filter(Boolean).join('\n\n');
}
type Line = { type: 'heading' | 'paragraph'; content?: Inline[]; attrs?: { level?: number } };
type ListItem = { type: string; attrs?: { checked?: boolean }; content: Line[] };
type List = { type: 'taskList' | 'bulletList' | 'orderedList'; content: ListItem[]; attrs?: { start?: number } };
type Quote = { type: 'blockquote'; content: Line[] };
export type Block = Line | List | Quote;

function line(node: Line) {
  return (node?.type === 'paragraph' || node?.type === 'heading') &&
    (node.content == null || (Array.isArray(node.content) && node.content.every(t =>
      t?.type === 'text' && typeof t.text === 'string' && (t.marks == null ||
        (Array.isArray(t.marks) && t.marks.every(mark => fileMark(mark) || ['bold', 'italic', 'strike', 'code'].includes(mark?.type)))))));
}

// Use the server's document tree for common blocks. Never partially render a
// table, external link, embed or unknown mark. The original Markdown is the fallback.
export function readingBlocks(content: unknown): Block[] | undefined {
  const doc = content as { type: string; content?: Block[] };
  if (doc?.type !== 'doc' || !Array.isArray(doc.content) || !doc.content.length) return;
  for (const block of doc.content) {
    if (!block || !Array.isArray(block.content) || !block.content.length) return;
    switch (block.type) {
      case 'heading':
      case 'paragraph':
        if (!line(block)) return;
        break;
      case 'blockquote':
        if (!block.content.every(line)) return;
        break;
      case 'taskList':
      case 'orderedList':
      case 'bulletList':
        if (!block.content.every(item =>
          (block.type === 'taskList'
            ? item?.type === 'taskItem' && typeof item.attrs?.checked === 'boolean'
            : item?.type === 'listItem') &&
          Array.isArray(item.content) && item.content.length && item.content.every(line))) return;
        break;
      default: return;
    }
  }
  return doc.content;
}

// Positions are in the rendered paragraph, including across changes in emphasis.
// A plain Markdown page is one selectable paragraph. Never index both copies.
type Passage = { block: number; item?: number; line?: number; text: string };
type Match = Passage & { start: number; end: number };
type NamedTarget = Match & { title: string };
type Heading = NamedTarget & { level: number };
export type ReadingTarget = Match | NamedTarget;
export const findQueryLimit = 128;
const matchLimit = 500, headingLimit = 100, characterLimit = 500_000, passageLimit = 10_000, spanLimit = 20_000;

export function pageReading(content: unknown, text: string) {
  const blocks = readingBlocks(content);
  const passages: Passage[] = [], headings: Heading[] = [];
  let limited = false, moreHeadings = false;

  function heading(passage: Passage, level: number, start: number, label: string) {
    const title = label.trim();
    if (!title) return;
    if (headings.length === headingLimit) {
      moreHeadings = true;
      return;
    }
    start += label.length - label.trimStart().length;
    headings.push({ ...passage, level, start, end: start + title.length,
      title: title.length > 120 ? title.slice(0, 119).replace(/[\uD800-\uDBFF]$/, '') + '…' : title });
  }

  if (blocks) {
    let remaining = characterLimit, spans = spanLimit;
    function add(node: Line, block: number, line?: number, item?: number) {
      if (passages.length === passageLimit || !remaining || !spans) return false;
      const standalone = line === undefined && node.type === 'paragraph' && node.content?.length === 1;
      let value = '';
      for (const part of node.content ?? []) {
        if (!spans || !remaining) {
          limited = true;
          break;
        }
        spans--;
        const rendered = standalone ? part.text : inlineText(part);
        value += rendered.slice(0, remaining);
        if (rendered.length > remaining) limited = true;
        remaining -= Math.min(rendered.length, remaining);
      }
      const passage = { block, line, item, text: value };
      passages.push(passage);
      if (node.type === 'heading') {
        const level = node.attrs?.level ?? 1;
        heading(passage, Number.isInteger(level) && level >= 1 && level <= 6 ? level : 1, 0, value);
      }
      return !limited;
    }
    const complete = blocks.every((block, i) => {
      switch (block.type) {
        case 'heading':
        case 'paragraph': return add(block, i);
        case 'blockquote': return block.content.every((node, j) => add(node, i, j));
        default: return block.content.every((item, j) => item.content.every((node, k) => add(node, i, k, j)));
      }
    });
    limited ||= !complete;
  } else {
    const passage = { block: 0, text: text.slice(0, characterLimit) };
    passages.push(passage);
    limited = text.length > characterLimit;
    // Only ATX headings outside fenced code. Keep the original Markdown and
    // its UTF-16 offsets, including indentation, blank lines and CRLF.
    let fence = '';
    for (const row of passage.text.matchAll(/[^\r\n]+/g)) {
      const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(row[0]);
      if (fence) {
        if (marker?.[1].startsWith(fence) && !marker[2].trim()) fence = '';
        continue;
      }
      if (marker) {
        if (marker[1][0] !== '`' || !marker[2].includes('`')) fence = marker[1];
        continue;
      }
      const prefix = /^ {0,3}(#{1,6})[ \t]/.exec(row[0]);
      if (!prefix) continue;
      const label = row[0].trimEnd().replace(/[ \t]#+$/, '').slice(prefix[0].length);
      heading(passage, prefix[1].length, row.index + prefix[0].length, label);
      if (moreHeadings) break;
    }
  }
  return { blocks, passages, headings, moreHeadings, limited };
}

export function findInPage(reading: ReturnType<typeof pageReading>, query: string) {
  const term = query.trim();
  const matches: Match[] = [];
  if (!term || term.length > findQueryLimit) return { matches, more: false };
  // Escape every metacharacter. Native match offsets still refer to the
  // original text even when changing case would change its length.
  const literal = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
  for (const passage of reading.passages) {
    // A failed global exec resets lastIndex before the next paragraph.
    let match;
    while ((match = literal.exec(passage.text))) {
      if (matches.length === matchLimit) return { matches, more: true };
      matches.push({ ...passage, start: match.index, end: literal.lastIndex });
    }
  }
  return { matches, more: false };
}

export function browserPage(session: Session, space: string, page: string) {
  const origin = session.connection ? session.connection.remote || session.connection.local : session.origin;
  if (origin?.startsWith('https://') && /^[\w-]+$/.test(space) && /^[\w-]+$/.test(page))
    return origin + '/app/space/' + space + '/page/' + page;
}
