// A private table is editable note content. Keep the original CSV as an
// attachment, including whitespace, quoted newlines and values beyond the
// preview limits. Never evaluate a cell or turn it into a link.
const maxColumns = 32,
  maxRows = 250,
  maxCells = 2400,
  maxTable = 120000;

export function csvTable(input: string) {
  if (!input || input.includes('\0')) return;
  let row: string[] = [],
    columns = 0,
    field = '',
    quoted = false,
    closed = false;
  let count = 0,
    displayed = 0,
    size = 0,
    shortened = false;
  const lines: string[] = [];
  function put() {
    if (columns < maxColumns) row.push(field);
    columns++;
    field = '';
    closed = false;
  }
  function finish() {
    put();
    if (columns === 1 && !row[0].trim()) {
      row = [];
      columns = 0;
      return true;
    }
    if (count && columns !== width) return false;
    if (!count) width = columns;
    if (count <= maxRows && count * row.length <= maxCells && size <= maxTable) {
      const line =
        '| ' +
        row
          .map((cell) => {
            if (!cell) return '';
            const value = cell
              .trim()
              .replace(/[\r\n]+/g, ' ↵ ')
              .replace(/\|/g, '\\|')
              .replace(/`/g, 'ˋ');
            return /[\\|*_~[\]<>#!=]/.test(value) ? '`' + value + '`' : value;
          })
          .join(' | ') +
        ' |';
      lines.push(line);
      if (count === 0) lines.push('|' + ' --- |'.repeat(row.length));
      else displayed++;
      size += line.length;
    }
    count++;
    row = [];
    columns = 0;
    return true;
  }
  let width = 0;
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quoted) {
      if (c === '"') {
        if (input[i + 1] === '"') i++;
        else {
          quoted = false;
          closed = true;
          continue;
        }
      }
    } else if (c === ',') {
      put();
      continue;
    } else if (c === '\r' || c === '\n') {
      if (c === '\r' && input[i + 1] === '\n') i++;
      if (!finish()) return;
      continue;
    } else if (closed) return;
    else if (c === '"') {
      if (field) return;
      quoted = true;
      continue;
    }
    if (field.length < 1000) field += c;
    else if (field.length === 1000) {
      field = field.replace(/[\uD800-\uDBFF]$/, '') + '…';
      shortened = true;
    }
  }
  if (quoted || ((field || columns || closed) && !finish()) || count < 2 || lines.length < 3) return;
  const rows = count - 1;
  const partial = displayed < rows || width > maxColumns || shortened;
  return {
    markdown: lines.join('\n'),
    rows,
    partial,
    summary: partial
      ? `Preview of ${displayed} of ${rows} rows and ${Math.min(width, maxColumns)} of ${width} columns. Long values may be shortened.`
      : `${rows} ${rows === 1 ? 'row' : 'rows'} in a private table.`,
  };
}
