import { expect, it } from 'vitest';
import { createGoogleFile, readGoogleFile } from './googleFiles';

function fake(...replies: unknown[]) {
  const calls: { url: string; body?: object }[] = [];
  const request = async <T>(url: string, body?: object) => {
    calls.push({ url, body });
    const result = replies.shift();
    if (result instanceof Error) throw result;
    if (!result) throw new Error('Unexpected request');
    return result as T;
  };
  return { calls, request };
}
const spreadsheet = { id: 'source', mimeType: 'application/vnd.google-apps.spreadsheet',
  capabilities: { canDownload: true, canCopy: true } };
const presentation = { ...spreadsheet, mimeType: 'application/vnd.google-apps.presentation' };
const row = (...cells: string[]) => ({ values: cells.map(formattedValue => ({ formattedValue })) });
const book = { spreadsheetId: 'source', properties: { title: 'Inventory' }, sheets: [
  { properties: { title: 'Monday' }, data: [{
    rowData: [row('Returns', 'Hidden', '$12.00'), row('Filtered'), row('Boxes', 'Hidden', '0')],
    rowMetadata: [{}, { hiddenByFilter: true }], columnMetadata: [{}, { hiddenByUser: true }],
  }] },
  { properties: { title: 'Private', hidden: true }, data: [{ rowData: [row('Secret')] }] },
  { properties: { title: 'Friday' }, data: [{ rowData: [row('Late', '5 PM')] }] },
] };

it('reads displayed values in visible tab order and leaves hidden cells, rows and sheets out of the snapshot', async () => {
  const { calls, request } = fake(spreadsheet, book);
  const result = await readGoogleFile(request, 'sheet', 'source');
  expect(result.text).toBe('Monday\nReturns\t$12.00\nBoxes\t0\n\nFriday\nLate\t5 PM');
  expect(result.warnings.join(' ')).toMatch(/Formulas.*filtered.*Hidden tabs/);
  expect(calls).toHaveLength(2);
  const sheet = new URL(calls[1].url);
  expect(sheet.origin).toBe('https://sheets.googleapis.com');
  expect(sheet.searchParams.get('fields')).toContain('formattedValue');
  expect(sheet.searchParams.get('fields')).not.toContain('userEnteredValue');
  expect(sheet.searchParams.has('ranges')).toBe(false);
  expect(calls.every(c => !c.body)).toBe(true);
});

it('encodes an A1 selection as a single range and reports the subset', async () => {
  const { calls, request } = fake(spreadsheet, book);
  const range = "'A&B'!A1:C3";
  const result = await readGoogleFile(request, 'sheet', 'source', range);
  expect(new URL(calls[1].url).searchParams.getAll('ranges')).toEqual([range]);
  expect(result.warnings.join(' ')).toContain('requested spreadsheet range');
});

it('reads slide groups, tables, WordArt and auto-text in order without speaker notes or skipped slides', async () => {
  const text = (content: string) => ({ text: { textElements: [{ textRun: { content } }] } });
  const { request } = fake(presentation, { presentationId: 'source', title: 'Deck', slides: [
    { pageElements: [{ shape: text('Start') }, { elementGroup: { children: [{ wordArt: { renderedText: 'Review' } },
      { table: { tableRows: [{ tableCells: [text('Blue'), text('Box')] }] } }] } }],
      slideProperties: { notesPage: { pageElements: [{ shape: text('Private') }] } } },
    { slideProperties: { isSkipped: true }, pageElements: [{ shape: text('Hidden') }] },
    { pageElements: [{ shape: { text: { textElements: [{ autoText: { content: '3' } }] } } }] },
  ] });
  const result = await readGoogleFile(request, 'slides', 'source');
  expect(result.text).toBe('Slide 1\nStart\nReview\nBlue | Box\n\nSlide 3\n3');
  expect(result.warnings.join(' ')).toMatch(/speaker notes.*Table.*skipped/);
});

it('rejects invalid IDs and range kinds, mismatched identities, unauthorized copies and blank or oversized sources', async () => {
  const untouched = fake();
  await expect(readGoogleFile(untouched.request, 'sheet', '../other')).rejects.toThrow();
  await expect(readGoogleFile(untouched.request, 'slides', 'source', 'A1')).rejects.toThrow();
  expect(untouched.calls).toHaveLength(0);
  for (const patch of [{ id: 'other' }, presentation, { capabilities: { canCopy: true } },
    { capabilities: { canCopy: false, canDownload: true } }]) {
    const { request, calls } = fake({ ...spreadsheet, ...patch });
    await expect(readGoogleFile(request, 'sheet', 'source')).rejects.toThrow('permits');
    expect(calls).toHaveLength(1);
  }
  for (const patch of [{ spreadsheetId: 'other' }, { sheets: [book.sheets[1]] },
    { sheets: [{ properties: { title: 'Tab' }, data: [{ rowData: [row('x'.repeat(60_001))] }] }] }]) {
    await expect(readGoogleFile(fake(spreadsheet, { ...book, ...patch }).request, 'sheet', 'source')).rejects.toThrow();
  }
});

it('creates a new spreadsheet with literal strings, never formulas', async () => {
  const { request, calls } = fake({ spreadsheetId: 'copy' });
  expect(await createGoogleFile(request, 'sheet', 'List', 'Name\tCount\n=SUM(B1)\t0002')).toEqual({
    url: 'https://docs.google.com/spreadsheets/d/copy/edit',
  });
  expect(calls).toHaveLength(1);
  expect(calls[0].url).toBe('https://sheets.googleapis.com/v4/spreadsheets?fields=spreadsheetId');
  expect(calls[0].body).toMatchObject({ properties: { title: 'List' }, sheets: [{ data: [{ rowData: [
    { values: [{ userEnteredValue: { stringValue: 'Name' } }, { userEnteredValue: { stringValue: 'Count' } }] },
    { values: [{ userEnteredValue: { stringValue: '=SUM(B1)' } }, { userEnteredValue: { stringValue: '0002' } }] },
  ] }] }] });
});

it('initializes only the presentation just created, with the original revision guard and no text loss', async () => {
  const { request, calls } = fake({ presentationId: 'new_1', revisionId: 'r1' }, { presentationId: 'new_1' });
  const text = ('Check.\n' + '📚'.repeat(100) + '\n').repeat(20);
  expect(await createGoogleFile(request, 'slides', 'Book returns', text)).toEqual({
    url: 'https://docs.google.com/presentation/d/new_1/edit',
  });
  expect(calls).toHaveLength(2);
  expect(calls[0]).toEqual({ url: 'https://slides.googleapis.com/v1/presentations', body: { title: 'Book returns' } });
  expect(calls[1].url).toBe('https://slides.googleapis.com/v1/presentations/new_1:batchUpdate');
  expect(calls[1].body).toMatchObject({ writeControl: { requiredRevisionId: 'r1' } });
  const { requests } = calls[1].body as { requests: { insertText?: { text: string } }[] };
  const output = requests.flatMap(r => r.insertText?.text ?? []);
  expect(output.length).toBeGreaterThan(1);
  expect(output.join('')).toBe(text);
});

it('validates content before creation and stops on uncertain or stale presentation results', async () => {
  const invalid = fake();
  await expect(createGoogleFile(invalid.request, 'sheet', 'List', 'a'.repeat(50_001))).rejects.toThrow('50,000');
  await expect(createGoogleFile(invalid.request, 'slides', 'Deck', 'a\ue000')).rejects.toThrow('unsupported');
  expect(invalid.calls).toHaveLength(0);
  for (const reply of [{ presentationId: 'copy' }, { presentationId: '../old', revisionId: 'first' },
    { presentationId: 'copy', revisionId: 'first', slides: [{}, {}] }]) {
    const { request, calls } = fake(reply);
    await expect(createGoogleFile(request, 'slides', 'Test', 'Text')).rejects.toThrow('empty presentation');
    expect(calls).toHaveLength(1);
  }
  const { request, calls } = fake({ presentationId: 'copy', revisionId: 'first' }, new Error('Conflict'));
  await expect(createGoogleFile(request, 'slides', 'Test', 'Text')).rejects.toThrow('Check Google Drive');
  expect(calls).toHaveLength(2);
});
