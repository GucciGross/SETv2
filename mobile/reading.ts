import type { Session } from './session';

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

export function browserPage(session: Session, space: string, page: string) {
  const origin = session.connection ? session.connection.remote || session.connection.local : session.origin;
  if (origin?.startsWith('https://') && /^[\w-]+$/.test(space) && /^[\w-]+$/.test(page))
    return origin + '/app/space/' + space + '/page/' + page;
}
