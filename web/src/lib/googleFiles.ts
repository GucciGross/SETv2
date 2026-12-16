// Keep these plain-text conversions aligned with examples/content/google-files.mjs.
// The transport owns authorization. It must reject redirects and never retry a POST.
type Request = <T>(url: string, body?: object) => Promise<T>;
type Kind = 'sheet' | 'slides';
type Metadata = { id: string; mimeType: string; capabilities?: { canCopy?: boolean; canDownload?: boolean } };
type Visibility = { hiddenByFilter?: boolean; hiddenByUser?: boolean };
type Grid = {
  rowData?: { values?: { formattedValue?: string }[] }[];
  rowMetadata?: Visibility[];
  columnMetadata?: Visibility[];
};
type Spreadsheet = { spreadsheetId: string; properties: { title: string }; sheets?: {
  properties: { title: string; hidden?: boolean; sheetType?: string }; data?: Grid[];
}[] };
type Runs = { text?: { textElements?: { textRun?: { content?: string }; autoText?: { content?: string } }[] } };
type Element = {
  shape?: Runs; wordArt?: { renderedText?: string }; elementGroup?: { children?: Element[] };
  table?: { tableRows?: { tableCells?: Runs[] }[] };
};
type Presentation = { presentationId: string; title: string; revisionId?: string;
  slides?: { objectId?: string; slideProperties?: { isSkipped?: boolean }; pageElements?: Element[] }[] };

const sheets = 'https://sheets.googleapis.com/v4/spreadsheets';
const slides = 'https://slides.googleapis.com/v1/presentations';
const validId = (id: unknown): id is string => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,256}$/.test(id);
const plain = (text: unknown): text is string => typeof text === 'string' && !/[\u0000\uD800-\uDFFF]/u.test(text);

function sheetText(book: Spreadsheet, warnings: Set<string>) {
  warnings.add('Displayed cell values only, separated by tabs. Formulas, formatting, notes, charts and empty rows are omitted.');
  const hidden = (v?: Visibility) => v?.hiddenByFilter || v?.hiddenByUser;
  const parts: string[] = [];
  for (const sheet of book.sheets ?? []) {
    if (sheet.properties.hidden || sheet.properties.sheetType === 'OBJECT') {
      warnings.add('Hidden tabs and non-grid sheets are skipped.');
      continue;
    }
    const rows: string[] = [];
    for (const grid of sheet.data ?? []) {
      if (grid.rowMetadata?.some(hidden) || grid.columnMetadata?.some(hidden)) {
        warnings.add('Rows and columns marked hidden or filtered by Google were skipped.');
      }
      grid.rowData?.forEach((row, index) => {
        if (hidden(grid.rowMetadata?.[index])) return;
        const line = (row.values ?? []).filter((_, column) => !hidden(grid.columnMetadata?.[column]))
          .map(cell => cell.formattedValue ?? '').join('\t');
        if (line.trim()) rows.push(line);
      });
    }
    if (rows.length) parts.push(sheet.properties.title + '\n' + rows.join('\n'));
    else warnings.add('A tab or range with no visible text was skipped.');
  }
  return parts.join('\n\n');
}

function slideText(deck: Presentation, warnings: Set<string>) {
  warnings.add('Text follows Google’s element order. Visual layout, images, charts, comments and speaker notes are omitted.');
  const runs = (part: Runs) => (part.text?.textElements ?? [])
    .map(t => t.textRun?.content ?? t.autoText?.content ?? '').join('').trim();
  function elements(items: Element[]): string {
    return items.map(item => {
      if (item.shape) return runs(item.shape);
      if (item.wordArt) return item.wordArt.renderedText;
      if (item.elementGroup) return elements(item.elementGroup.children ?? []);
      if (item.table) {
        warnings.add('Table cells are separated with |. Check the row and column order.');
        return item.table.tableRows?.map(row => row.tableCells?.map(runs).join(' | ')).join('\n');
      }
      return '';
    }).filter(Boolean).join('\n');
  }
  const parts: string[] = [];
  deck.slides?.forEach((slide, index) => {
    if (slide.slideProperties?.isSkipped) {
      warnings.add('Slides marked as skipped were excluded.');
      return;
    }
    const body = elements(slide.pageElements ?? []);
    if (body.trim()) parts.push('Slide ' + (index + 1) + '\n' + body);
    else warnings.add('A slide without readable text was skipped.');
  });
  return parts.join('\n\n');
}

export async function readGoogleFile(request: Request, kind: Kind, id: string, range?: string) {
  if (!validId(id) || (kind !== 'sheet' && kind !== 'slides')) throw new TypeError('Choose a spreadsheet or presentation by ID.');
  if (range !== undefined && (kind !== 'sheet' || !plain(range) || /[\r\n]/.test(range))) {
    throw new TypeError('Supply one optional A1 range for a spreadsheet.');
  }
  const metadata = await request<Metadata>('https://www.googleapis.com/drive/v3/files/' + id +
    '?supportsAllDrives=true&fields=id,mimeType,capabilities(canDownload,canCopy)');
  const mime = 'application/vnd.google-apps.' + (kind === 'sheet' ? 'spreadsheet' : 'presentation');
  if (metadata.id !== id || metadata.mimeType !== mime || metadata.capabilities?.canDownload !== true ||
      metadata.capabilities.canCopy !== true) throw new Error('Choose a matching file that permits downloading and copying.');
  const warnings = new Set<string>();
  let title: string, text: string;
  if (kind === 'sheet') {
    const query = new URLSearchParams({ fields: 'spreadsheetId,properties(title),sheets(properties(title,hidden,sheetType),' +
      'data(rowData(values(formattedValue)),rowMetadata(hiddenByFilter,hiddenByUser),columnMetadata(hiddenByFilter,hiddenByUser)))' });
    if (range?.trim()) {
      query.set('ranges', range.trim());
      warnings.add('Only the requested spreadsheet range was imported.');
    }
    const book = await request<Spreadsheet>(sheets + '/' + id + '?' + query);
    if (book.spreadsheetId !== id) throw new Error('Google returned a different spreadsheet.');
    title = book.properties.title;
    text = sheetText(book, warnings);
  } else {
    const deck = await request<Presentation>(slides + '/' + id +
      '?fields=presentationId,title,slides(slideProperties(isSkipped),pageElements(shape(text),table(tableRows(tableCells(text))),wordArt(renderedText),elementGroup(children)))');
    if (deck.presentationId !== id) throw new Error('Google returned a different presentation.');
    title = deck.title;
    text = slideText(deck, warnings);
  }
  if (!plain(text) || !text.trim() || !plain(title)) throw new Error('Choose a file with readable, visible text.');
  if (text.length > 60_000) throw new Error('Choose a smaller file or range. Source text exceeds 60,000 characters.');
  if (title.length > 160) warnings.add('The source title was shortened to 160 characters.');
  return { id, title: title.slice(0, 160).replace(/[\uD800-\uDBFF]$/, '') || 'Untitled', text, warnings: [...warnings] };
}

function newSheet(title: string, text: string) {
  const rowData = text.split('\n').map(line => ({ values: line.split('\t').map(stringValue => {
    if (stringValue.length > 50_000) throw new Error('Shorten cells to at most 50,000 characters before exporting.');
    return { userEnteredValue: { stringValue } };
  }) }));
  const columnCount = rowData.reduce((max, row) => Math.max(max, row.values.length), 1);
  if (columnCount > 18_278 || columnCount * rowData.length > 10_000_000) throw new Error('The draft exceeds Google Sheets grid limits.');
  const gridProperties = { rowCount: rowData.length, columnCount };
  return { properties: { title }, sheets: [{ properties: { gridProperties }, data: [{ rowData }] }] };
}

// Estimate ten lines per slide. Keep every character when dividing the text
// and let the Slides text box wrap it within the default blank layout.
function newSlides(text: string, firstPage?: string) {
  const lines = text.match(/[^\n]{1,48}(?:[ \t\n]|$)|[^\n]{1,48}|\n/gu) ?? [];
  const requests: object[] = [];
  for (let i = 0; i < lines.length; i += 10) {
    const pageObjectId = i === 0 && firstPage ? firstPage : 'set_page_' + i, objectId = 'set_text_' + i;
    const elementProperties = { pageObjectId,
      size: { width: { magnitude: 648, unit: 'PT' }, height: { magnitude: 345, unit: 'PT' } },
      transform: { scaleX: 1, scaleY: 1, translateX: 36, translateY: 30, unit: 'PT' },
    };
    if (i || !firstPage) requests.push({ createSlide: { objectId: pageObjectId } });
    requests.push(
      { createShape: { objectId, shapeType: 'TEXT_BOX', elementProperties } },
      { insertText: { objectId, insertionIndex: 0, text: lines.slice(i, i + 10).join('') } },
      { updateTextStyle: { objectId, textRange: { type: 'ALL' }, style: { fontSize: { magnitude: 16, unit: 'PT' } }, fields: 'fontSize' } },
    );
  }
  return requests;
}

export async function createGoogleFile(request: Request, kind: Kind, title: string, text: string) {
  if ((kind !== 'sheet' && kind !== 'slides') || !plain(title) || !title.trim() || title.length > 160 ||
      !plain(text) || !text.trim() || text.length > 100_000) throw new TypeError('Supply a reviewed title and text within SET draft limits.');
  text = text.replace(/\r\n?/g, '\n');
  const body = kind === 'sheet' ? newSheet(title.trim(), text) : { title: title.trim() };
  if (kind === 'slides' && /[\u0000-\u0008\u000c-\u001f\ue000-\uf8ff]/u.test(text)) {
    throw new Error('Remove unsupported control or private-use characters before exporting to Slides.');
  }
  try {
    if (kind === 'sheet') {
      const result = await request<Spreadsheet>(sheets + '?fields=spreadsheetId', body);
      if (!validId(result.spreadsheetId)) throw new Error();
      return { url: 'https://docs.google.com/spreadsheets/d/' + result.spreadsheetId + '/edit' };
    }
    // Slides create ignores content. Initialize only the ID and revision
    // returned by this call. No caller-supplied target or retry is supported.
    const created = await request<Presentation>(slides, body);
    const { presentationId, revisionId } = created;
    if (!validId(presentationId) || !plain(revisionId) || !revisionId) throw new Error();
    const firstPage = created.slides?.[0]?.objectId;
    if (created.slides?.length && (created.slides.length !== 1 || !firstPage || slideText(created, new Set()))) throw new Error();
    const result = await request<Presentation>(slides + '/' + presentationId + ':batchUpdate', {
      writeControl: { requiredRevisionId: revisionId }, requests: newSlides(text, firstPage),
    });
    if (result.presentationId !== presentationId) throw new Error();
    return { url: 'https://docs.google.com/presentation/d/' + presentationId + '/edit' };
  } catch {
    throw new Error((kind === 'slides' ? 'A separate empty presentation may now exist.' : 'Creation was not confirmed.') +
      ' Check Google Drive before trying again.');
  }
}
