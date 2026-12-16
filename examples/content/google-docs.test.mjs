import assert from 'node:assert/strict';
import test from 'node:test';
import { createGoogleDoc, readGoogleDocs, createGoogleFile, readGoogleFile } from './google-docs.mjs';

const mimeType = 'application/vnd.google-apps.document';
const file = id => ({ id, mimeType, capabilities: { canCopy: true, canDownload: true } });
const paragraph = content => ({ paragraph: { elements: [{ textRun: { content } }] } });
const tab = (title, ...content) => ({ title, documentTab: { body: { content } } });
const doc = (documentId, text = 'Return books.') => ({
  documentId, title: 'Closing', tabs: [tab('Main', paragraph(text))],
});
const reviewed = { title: 'Returns', text: 'Scan items.\nCheck the café cart.' };

function fake(...responses) {
  const calls = [];
  const send = async (url, init) => {
    calls.push({ url, ...init });
    const next = responses.shift();
    if (next instanceof Error) throw next;
    return next instanceof Response ? next : Response.json(next);
  };
  return { calls, send };
}

test('reads authorized Docs once in selection order, including subtabs and tables', async () => {
  const table = { table: { tableRows: [{ tableCells: ['Friday', 'Blue box'].map(text => ({ content: [paragraph(text)] })) }] } };
  const first = {
    ...doc('b-2'), title: 'x'.repeat(159) + '📚', suggestionsViewMode: 'PREVIEW_WITHOUT_SUGGESTIONS',
    tabs: [
      { ...tab('Main', paragraph('Scan.\n')), childTabs: [tab('Notes', table)] },
      tab('End', { tableOfContents: { content: [paragraph('Log.')] } }, { paragraph: { elements: [{ inlineObjectElement: {} }] } }),
    ],
  };
  const { send, calls } = fake(file('b-2'), first, file('a_1'), doc('a_1'));
  const sources = await readGoogleDocs(send, ['b-2', 'a_1', 'b-2']);
  assert.deepEqual(sources.map(s => [s.kind, s.id]), [['google', 'b-2'], ['google', 'a_1']]);
  assert.equal(sources[0].title, 'x'.repeat(159));
  assert.equal(sources[0].text, 'Main\nScan.\n\nNotes\nFriday | Blue box\n\nEnd\nLog.');
  assert.match(sources[0].warnings.join(' '), /suggestions.*Table.*embedded.*shortened/);
  assert.equal(sources[1].text, 'Return books.');
  assert.deepEqual(calls.map(c => c.url), ['b-2', 'a_1'].flatMap(id => [
    'https://www.googleapis.com/drive/v3/files/' + id + '?supportsAllDrives=true&fields=id,mimeType,capabilities(canDownload,canCopy)',
    'https://docs.googleapis.com/v1/documents/' + id + '?includeTabsContent=true&suggestionsViewMode=PREVIEW_WITHOUT_SUGGESTIONS',
  ]));
  for (const call of calls) {
    assert.equal(call.method, 'GET');
    assert.equal(call.credentials, 'omit');
    assert.equal(call.redirect, 'error');
    assert.equal(call.cache, 'no-store');
    assert.equal(call.referrerPolicy, 'no-referrer');
  }
});

test('checks every ID and the count before fetching anything', async () => {
  const { send, calls } = fake();
  for (const ids of [[], 'abc', Array(13).fill('abc'), ['a', '../x'], ['a?key=b'], ['a/b'], ['a'.repeat(257)], [null]]) {
    await assert.rejects(readGoogleDocs(send, ids), TypeError);
  }
  assert.equal(calls.length, 0);
});

test('requires matching Drive metadata, Docs MIME type and both permissions before reading', async () => {
  for (const override of [
    { id: 'other' }, { mimeType: 'text/plain' }, { capabilities: null },
    { capabilities: { canCopy: false, canDownload: true } }, { capabilities: { canCopy: true } },
  ]) {
    const { send, calls } = fake({ ...file('a'), ...override });
    await assert.rejects(readGoogleDocs(send, ['a']), /copying and downloading/);
    assert.equal(calls.length, 1);
  }
});

test('rejects unexpected Docs, suggestions, unreadable tabs and oversized selections without partial results', async () => {
  for (const invalid of [
    doc('other'), { ...doc('a'), suggestionsViewMode: 'SUGGESTIONS_INLINE' }, doc('a', ' '),
    { ...doc('a'), tabs: [tab('A', paragraph('One')), {}] }, doc('a', 'Bad\u0000input'),
  ]) {
    await assert.rejects(readGoogleDocs(fake(file('a'), invalid).send, ['a']));
  }
  const { send } = fake(file('a'), doc('a', 'x'.repeat(60_000)), file('b'), doc('b'));
  await assert.rejects(readGoogleDocs(send, ['a', 'b']), /60,000/);
});

test('refuses redirects, masks upstream errors and never retries reads', async () => {
  const redirected = Response.json(file('a'));
  Object.defineProperty(redirected, 'redirected', { value: true });
  for (const response of [Response.redirect('https://other.example/'), redirected, new Error('fixture detail')]) {
    const { send, calls } = fake(response);
    await assert.rejects(readGoogleDocs(send, ['a']), /Check authorization and file access/);
    assert.equal(calls.length, 1);
  }
});

test('creates a separate Doc in one multipart request using only the reviewed title and text', async () => {
  const { send, calls } = fake({ id: 'new_Doc-1' });
  assert.deepEqual(await createGoogleDoc(send, reviewed), { url: 'https://docs.google.com/document/d/new_Doc-1/edit' });
  assert.equal(calls.length, 1);
  const [call] = calls;
  assert.equal(call.url, 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id');
  assert.equal(call.method, 'POST');
  assert.equal(call.redirect, 'error');
  assert.equal(call.credentials, 'omit');
  const boundary = call.body.type.match(/^multipart\/related; boundary=(set-[\w-]+)$/)[1];
  assert.equal(await call.body.text(), [
    '--' + boundary, 'Content-Type: application/json; charset=UTF-8', '', JSON.stringify({ name: reviewed.title, mimeType }),
    '--' + boundary, 'Content-Type: text/plain; charset=UTF-8', '', reviewed.text, '--' + boundary + '--', '',
  ].join('\r\n'));
});

test('refuses source IDs, empty content and oversized drafts before upload', async () => {
  const { send, calls } = fake();
  for (const patch of [{ id: 'source' }, { title: '' }, { text: ' ' }, { title: 'x'.repeat(161) }, { text: 'x'.repeat(100_001) }]) {
    await assert.rejects(createGoogleDoc(send, { ...reviewed, ...patch }), TypeError);
  }
  assert.equal(calls.length, 0);
});

test('uncertain creates ask the caller to check Drive and never retry', async () => {
  for (const result of [new Error('fixture detail'), Response.redirect('https://other.example/'),
    new Response('', { status: 503 }), new Response('incomplete'), {}, { id: '../wrong' }]) {
    const { send, calls } = fake(result);
    await assert.rejects(createGoogleDoc(send, reviewed), /Check Google Drive before trying again/);
    assert.equal(calls.length, 1);
  }
});

const sheetFile = { ...file('book'), mimeType: 'application/vnd.google-apps.spreadsheet' };
const slidesFile = { ...file('deck'), mimeType: 'application/vnd.google-apps.presentation' };

test('Sheets snapshots include displayed values from visible grids in order and support one encoded range', async () => {
  const grid = (title, hidden = false) => ({
    properties: { title, hidden }, data: [{
      columnMetadata: [{}, { hiddenByUser: true }], rowMetadata: [{}, { hiddenByFilter: true }],
      rowData: [{ values: [{ formattedValue: '$2', userEnteredValue: { formulaValue: '=1+1' } }, { formattedValue: 'Private' }] },
        { values: [{ formattedValue: 'Filtered' }] }],
    }],
  });
  const { send, calls } = fake(sheetFile, { spreadsheetId: 'book', properties: { title: 'Counts' },
    sheets: [grid('A'), grid('Hidden', true), grid('B')] });
  const source = await readGoogleFile(send, 'sheet', 'book');
  assert.equal(source.kind, 'sheet');
  assert.equal(source.text, 'A\n$2\n\nB\n$2');
  assert.match(source.warnings.join(' '), /filtered.*Hidden/);
  assert.equal(new URL(calls[1].url).searchParams.has('ranges'), false);
  assert.equal(calls[1].method, 'GET');
  const limited = fake(sheetFile, { spreadsheetId: 'book', properties: { title: 'Counts' }, sheets: [grid('A&B')] });
  await readGoogleFile(limited.send, 'sheet', 'book', "'A&B'!B1:C3");
  assert.deepEqual(new URL(limited.calls[1].url).searchParams.getAll('ranges'), ["'A&B'!B1:C3"]);
});

test('Slides snapshots include nested text and tables and skip marked slides and notes', async () => {
  const text = content => ({ text: { textElements: [{ textRun: { content } }] } });
  const { send, calls } = fake(slidesFile, { presentationId: 'deck', title: 'Review', slides: [
    { pageElements: [{ shape: text('First') }, { elementGroup: { children: [
      { table: { tableRows: [{ tableCells: [text('Friday'), text('2 PM')] }] } },
    ] } }] },
    { slideProperties: { isSkipped: true }, pageElements: [{ shape: text('Hidden') }] },
    { pageElements: [{ wordArt: { renderedText: 'End' } }],
      slideProperties: { notesPage: { pageElements: [{ shape: text('Private') }] } } },
  ] });
  const source = await readGoogleFile(send, 'slides', 'deck');
  assert.equal(source.kind, 'slides');
  assert.equal(source.text, 'Slide 1\nFirst\nFriday | 2 PM\n\nSlide 3\nEnd');
  assert.match(source.warnings.join(' '), /speaker notes.*skipped/);
  assert.equal(new URL(calls[1].url).origin, 'https://slides.googleapis.com');
});

test('Sheets and Slides refuse invalid sources and denied copy or download access', async () => {
  const { send, calls } = fake();
  await assert.rejects(readGoogleFile(send, 'sheet', '../bad'));
  await assert.rejects(readGoogleFile(send, 'slides', 'deck', 'A1'));
  await assert.rejects(readGoogleFile(send, 'invalid', 'book'));
  assert.equal(calls.length, 0);
  for (const [kind, info] of [['sheet', sheetFile], ['slides', slidesFile]]) {
    for (const permissions of [{ canCopy: true }, { canDownload: true }]) {
      const denied = fake({ ...info, capabilities: permissions });
      await assert.rejects(readGoogleFile(denied.send, kind, info.id), /copying/);
      assert.equal(denied.calls.length, 1);
    }
  }
  const large = fake(slidesFile, { presentationId: 'deck', title: 'Test',
    slides: [{ pageElements: [{ wordArt: { renderedText: 'x'.repeat(60_001) } }] }] });
  await assert.rejects(readGoogleFile(large.send, 'slides', 'deck'), /60,000/);
});

test('a new Sheet needs one POST and keeps formula-like text literal', async () => {
  const { send, calls } = fake({ spreadsheetId: 'copy' });
  const result = await createGoogleFile(send, 'sheet', { title: 'Items', text: '=1+2\t004\nFriday' });
  assert.deepEqual(result, { url: 'https://docs.google.com/spreadsheets/d/copy/edit' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://sheets.googleapis.com/v4/spreadsheets?fields=spreadsheetId');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].headers['Content-Type'], 'application/json');
  const rows = JSON.parse(calls[0].body).sheets[0].data[0].rowData;
  assert.deepEqual(rows[0].values.map(c => c.userEnteredValue), [{ stringValue: '=1+2' }, { stringValue: '004' }]);
});

test('Slides creates a fresh file then initializes only its returned ID and revision', async () => {
  const { send, calls } = fake({ presentationId: 'copy', revisionId: 'v1' }, { presentationId: 'copy' });
  const text = '📚 Cart\n'.repeat(40);
  const result = await createGoogleFile(send, 'slides', { title: 'Items', text });
  assert.equal(result.url, 'https://docs.google.com/presentation/d/copy/edit');
  assert.deepEqual(calls.map(c => c.url), ['https://slides.googleapis.com/v1/presentations',
    'https://slides.googleapis.com/v1/presentations/copy:batchUpdate']);
  assert.ok(calls.every(c => c.method === 'POST' && c.redirect === 'error' && c.credentials === 'omit'));
  assert.deepEqual(JSON.parse(calls[0].body), { title: 'Items' });
  const { writeControl, requests } = JSON.parse(calls[1].body);
  assert.deepEqual(writeControl, { requiredRevisionId: 'v1' });
  assert.equal(requests.map(r => r.insertText?.text).join(''), text);
  assert.ok(requests.filter(r => r.createSlide).length > 1);
});

test('exports reject target IDs and never retry uncertain requests or populate an unexpected deck', async () => {
  const invalid = fake();
  await assert.rejects(createGoogleFile(invalid.send, 'sheet', { ...reviewed, spreadsheetId: 'old' }));
  await assert.rejects(createGoogleFile(invalid.send, 'slides', { ...reviewed, presentationId: 'old' }));
  await assert.rejects(createGoogleFile(invalid.send, 'slides', { ...reviewed, text: 'x\ue000' }));
  assert.equal(invalid.calls.length, 0);
  for (const reply of [{ presentationId: '../old', revisionId: 'v1' }, { presentationId: 'copy' },
    { presentationId: 'copy', revisionId: 'v1', slides: [{ objectId: 'abc', pageElements: [{ wordArt: { renderedText: 'Existing' } }] }] },
    Response.redirect('https://other.example/')]) {
    const broken = fake(reply);
    await assert.rejects(createGoogleFile(broken.send, 'slides', reviewed), /empty presentation/);
    assert.equal(broken.calls.length, 1);
  }
  const stale = fake({ presentationId: 'copy', revisionId: 'v1' }, new Response('', { status: 400 }));
  await assert.rejects(createGoogleFile(stale.send, 'slides', reviewed), /Check Google Drive/);
  assert.equal(stale.calls.length, 2);
});
