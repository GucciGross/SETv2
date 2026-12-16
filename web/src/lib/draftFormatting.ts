export type Format = 'heading' | 'bold' | 'italic' | 'list' | 'quote';
export type TextRange = { from: number; to: number };

// All positions are textarea offsets in the private Markdown string. Keep
// selection offsets in UTF-16 so formatting either side of emoji is reversible.
export function formatDraft(text: string, { from, to }: TextRange, format: Format) {
  const replace = (start: number, end: number, body: string, selection: TextRange) =>
    ({ text: text.slice(0, start) + body + text.slice(end), selection });
  if (format === 'bold' || format === 'italic') {
    const mark = format === 'bold' ? '**' : '_';
    const n = mark.length;
    const selected = text.slice(from, to);
    if (from >= n && text.slice(from - n, from) === mark && text.slice(to, to + n) === mark) {
      return replace(from - n, to + n, selected, { from: from - n, to: to - n });
    }
    if (selected.length >= 2 * n && selected.startsWith(mark) && selected.endsWith(mark)) {
      return replace(from, to, selected.slice(n, -n), { from, to: to - 2 * n });
    }
    return replace(from, to, mark + selected + mark, { from: from + n, to: to + n });
  }

  const prefix = { heading: '## ', list: '- ', quote: '> ' }[format];
  const start = from === 0 ? 0 : text.lastIndexOf('\n', from - 1) + 1;
  const nextBreak = text.indexOf('\n', Math.max(from, to - 1));
  const end = nextBreak < 0 ? text.length : nextBreak;
  const lines = text.slice(start, end).split('\n');
  const remove = lines.some(Boolean) && lines.every(line => !line || line.startsWith(prefix));
  const changed = lines.map(line => {
    if (remove) return line.slice(prefix.length);
    return !line && lines.length > 1 || line.startsWith(prefix) ? line : prefix + line;
  }).join('\n');
  const cursor = Math.max(start, from + changed.length - (end - start));
  return replace(start, end, changed, from === to
    ? { from: cursor, to: cursor } : { from: start, to: start + changed.length });
}
