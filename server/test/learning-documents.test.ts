import assert from 'node:assert/strict';
import { test } from 'node:test';
import AdmZip from 'adm-zip';
import { assertTrainingMarkdown, DocumentError, previewDocument } from '../src/learning/documents.js';

const preview = (filename: string, source: string | Buffer) =>
  previewDocument({ filename, data: Buffer.from(source) });

test('Markdown keeps introductions, checklists, deeper headings and fenced samples in order', async () => {
  const doc = await preview('Manual.md', [
    '# Sorting', 'Read this first.', '## Prepare', '- [ ] Check quantity < 4',
    '### Example', '```text', '## Literal', '```', '## Finish', 'File notes.',
  ].join('\r\n'));
  assert.deepEqual(doc, {
    title: 'Sorting', warnings: [],
    lessons: [
      { title: 'Sorting', markdown: 'Read this first.' },
      { title: 'Prepare', markdown: '- [ ] Check quantity < 4\n### Example\n```text\n## Literal\n```' },
      { title: 'Finish', markdown: 'File notes.' },
    ],
  });
});

test('UTF-8 text uses the filename, accepts multiple top headings, and keeps consecutive headings', async () => {
  assert.deepEqual((await preview('C:\\fakepath\\Notes.TXT', '\ufeffLínea uno.')).lessons, [
    { title: 'Notes', markdown: 'Línea uno.' },
  ]);
  const doc = await preview('Plan.txt', '# First\nCheck\n# Second\n## Details\nEnd');
  assert.equal(doc.title, 'Plan');
  assert.deepEqual(doc.lessons, [
    { title: 'First', markdown: 'Check' }, { title: 'Second', markdown: '## Details\n\nEnd' },
  ]);
});

const sheetHeader = 'Lesson title,Lesson text,Lesson note,Question,Answer';
test('CSV reads a BOM, CRLF and escaped quotes, keeping each nonempty row as one lesson', async () => {
  const source = [
    '\ufeff Lesson  TITLE ,lesson text, LESSON NOTE,Question,answer',
    '"Sort, then file","  ## Red cards\r\nPlace in the ""Red"" tray.  ","Check, then file.",Which tray?,"The ""Red"" tray."',
    '', ',,,,', 'Count,=SUM(A1:A3),,,',
  ].join('\r\n');
  assert.deepEqual(await preview('C:\\fakepath\\Card sorting.CSV', source), {
    title: 'Card sorting', warnings: [],
    lessons: [
      { title: 'Sort, then file', markdown: '  ## Red cards\nPlace in the "Red" tray.  ', note: 'Check, then file.',
        recall: { question: 'Which tray?', answer: 'The "Red" tray.' } },
      { title: 'Count', markdown: '=SUM(A1:A3)' },
    ],
  });
});

test('TSV maps reordered columns and keeps tabs, links, leading zeroes and multiline text literal', async () => {
  const source = 'Lesson text\tLesson title\n"Résumé, notes\tand [links](https://example.invalid)\nNext line"\t001\n';
  assert.deepEqual((await preview('Guide.tsv', source)).lessons, [
    { title: '001', markdown: 'Résumé, notes\tand [links](https://example.invalid)\nNext line' },
  ]);
});

test('spreadsheets reject ambiguous headers, malformed cells and partial questions at their spreadsheet row', async () => {
  const start = sheetHeader + '\nA,"First line\nsecond line",,,\n\n';
  for (const [source, error] of [
    ['Lesson title;Lesson text\nA;Text', /Row 1.*Lesson text/],
    ['Lesson title,Lesson text,lesson  TEXT', /Row 1.*duplicate/],
    ['Lesson title,Lesson text,Owner', /Row 1.*column 3/],
    ['Lesson title,Lesson text,Answer', /Row 1.*Question/],
    [sheetHeader + '\n,,,,', /at least one lesson/],
    [start + 'B,Text', /Row 4.*5 header/],
    [start + 'B,Unquoted, comma,,,', /Row 4.*five columns/],
    [start + 'B,"Open,,,', /Row 4.*Close/],
    [start + 'B,Stray"quote,,,', /Row 4.*Quote/],
    [start + 'B,"closed"extra,,,', /Row 4.*closing quote/],
    [start + ' ,Text,,,', /Row 4.*title/],
    [start + 'B, ,,,', /Row 4.*text/],
    [start + 'B,Text,,Why?,', /Row 4.*Answer/],
    [start + 'B,Text,, ,Because', /Row 4.*Question/],
    [start + 'B,Text,\0,,', /Row 4.*control/],
    [start + 'B,<script>active</script>,,,', /Row 4.*HTML/],
    [start + 'B,[Bad](javascript:stop),,,', /Row 4.*ordinary web links/],
    [start + 'B,// checkpoint: Example,,,', /Row 4.*checkpoints/],
  ] as const) await assert.rejects(preview('Guide.csv', source), error);
  await assert.rejects(preview('Guide.tsv', Buffer.from([0xff])), /UTF-8/);
});

test('spreadsheet bounds match publication and reject the whole file if a later row exceeds them', async () => {
  const start = sheetHeader + '\n';
  for (const [row, error] of [
    ['x'.repeat(161) + ',Text,,,', /Row 2.*160/],
    ['A,Text,' + 'x'.repeat(2001) + ',,', /Row 2.*2,000/],
    ['A,Text,,' + 'x'.repeat(401) + ',Answer', /Row 2.*400/],
    ['A,Text,,Question,' + 'x'.repeat(1501), /Row 2.*1,500/],
    ['A,Text,,,\n'.repeat(41), /Row 42.*40 lessons/],
    ['A,' + 'x'.repeat(200_000) + ',,,\nB,More,,,', /Row 3.*200,000/],
  ] as const) await assert.rejects(preview('Guide.csv', start + row), error);
  const valid = await preview('Guide.csv', start + ('A,' + 'x'.repeat(5000) + ',,,\n').repeat(40));
  assert.equal(valid.lessons.length, 40);
});

test('refuses empty, unsupported, malformed and over-limit files without partial output', async () => {
  for (const [name, source] of [
    ['a.doc', 'Legacy'], ['a.exe', 'Other'], ['a.txt', Buffer.from([0xff])], ['a.md', 'a\0b'],
    ['a.txt', ' \n'], ['a.md', '# No content'], ['a.txt', Buffer.alloc(10 * 1024 * 1024 + 1)],
    ['a.md', '# ' + 'a'.repeat(161) + '\nContent'], ['a.md', 'a'.repeat(200_001)],
    ['a.md', Array.from({ length: 41 }, (_, i) => '## Step ' + i + '\nRead.').join('\n')],
    ['a.pdf', 'corrupt'], ['a.docx', 'corrupt'],
  ] as const) await assert.rejects(preview(name, source), DocumentError);
  assert.equal((await preview('a.txt', 'x'.repeat(200_000))).lessons[0].markdown.length, 200_000);
});

test('preview and save validation reject active content, while comparisons, tasks and links stay editable', async () => {
  assert.doesNotThrow(() => assertTrainingMarkdown('- [ ] Check quantity < 4\n[Guide](https://example.invalid/guide)'));
  for (const input of [
    '![Image](https://example.invalid/i)', '@[video](https://example.invalid/v)', '<img src="x">',
    '[Open](javascript:alert(1))', '[Open](java\nscript:alert(1))', '[Open](data:text/html,x)',
    '[Guide]: https://example.invalid\n[Open](javascript:alert(1))', 'Intro\n## ![Image](https://example.invalid/i)',
    '```js\n// checkpoint: Untrusted\n42\n```', '<script>stop()</script>',
  ]) {
    assert.throws(() => assertTrainingMarkdown(input), DocumentError);
    await assert.rejects(preview('a.md', input), DocumentError);
  }
});

const paragraph = (text: string, style = '') => '<w:p>' +
  (style ? '<w:pPr><w:pStyle w:val="' + style + '"/></w:pPr>' : '') +
  '<w:r><w:t>' + text + '</w:t></w:r></w:p>';
const wordNamespace = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
function word(body: string, parts: { numbering?: string; styles?: string } = {}) {
  const zip = new AdmZip();
  const xml = '<?xml version="1.0" encoding="UTF-8"?>' +
    '<w:document ' + wordNamespace + '>' +
    '<w:body>' + body + '</w:body></w:document>';
  zip.addFile('word/document.xml', Buffer.from(xml));
  for (const [part, content] of Object.entries(parts)) zip.addFile('word/' + part + '.xml', Buffer.from(content));
  zip.addFile('word/_rels/document.xml.rels', Buffer.from('<Relationship Target="https://example.invalid/" />'));
  return zip.toBuffer();
}

test('DOCX reads headings, split runs, special characters, manual breaks and table cells in source order', async () => {
  const data = word(
    paragraph('Sort &amp; file', 'Heading1') + paragraph('Prepare', 'Heading2') +
    '<w:p><w:r><w:t xml:space="preserve">Check </w:t></w:r><w:r><w:t>labels.</w:t>' +
    '<w:br/><w:t>Qty</w:t><w:tab/><w:t>3</w:t></w:r></w:p>' +
    '<w:tbl><w:tr><w:tc>' + paragraph('Red') + '</w:tc><w:tc>' + paragraph('Green') + '</w:tc></w:tr></w:tbl>' +
    '<w:p><w:r><w:object>' + paragraph('Skip this') + '</w:object></w:r></w:p>' +
    paragraph('Finish', 'Heading2') + paragraph('Done.'),
  );
  const doc = await preview('Cards.docx', data);
  assert.equal(doc.title, 'Sort & file');
  assert.deepEqual(doc.lessons, [
    { title: 'Prepare', markdown: 'Check labels.\nQty\t3\n\nRed\n\nGreen' },
    { title: 'Finish', markdown: 'Done.' },
  ]);
  assert.match(doc.warnings.join(' '), /embedded objects/);
});

const listItem = (text: string, id: number, level = 0) =>
  '<w:p><w:pPr><w:numPr><w:ilvl w:val="' + level + '"/><w:numId w:val="' + id + '"/></w:numPr></w:pPr>' +
  '<w:r><w:t>' + text + '</w:t></w:r></w:p>';
const numbering = '<w:numbering ' + wordNamespace + '>' +
  '<w:abstractNum w:abstractNumId="7"><w:lvl w:ilvl="0"><w:start w:val="1"/>' +
    '<w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl></w:abstractNum>' +
  '<w:abstractNum w:abstractNumId="8"><w:lvl w:ilvl="0">' +
    '<w:numFmt w:val="bullet"/><w:lvlText w:val="•"/></w:lvl></w:abstractNum>' +
  '<w:num w:numId="42"><w:abstractNumId w:val="7"/></w:num>' +
  '<w:num w:numId="43"><w:abstractNumId w:val="7"/></w:num>' +
  '<w:num w:numId="44"><w:abstractNumId w:val="7"/>' +
    '<w:lvlOverride w:ilvl="0"><w:startOverride w:val="5"/></w:lvlOverride></w:num>' +
  '<w:num w:numId="45"><w:abstractNumId w:val="8"/></w:num></w:numbering>';
const styles = '<w:styles ' + wordNamespace + '><w:style w:type="paragraph" w:styleId="ListNumber">' +
  '<w:name w:val="List Number"/><w:pPr><w:numPr><w:numId w:val="42"/></w:numPr></w:pPr></w:style></w:styles>';

test('DOCX continues each numbered procedure independently and respects an explicit restart', async () => {
  const body = listItem('Count cards.', 42) + listItem('Check labels.', 42) +
    listItem('Open the log.', 43) + listItem('Record the count.', 42) +
    listItem('File the log.', 44) + listItem('Return the tray.', 44);
  const doc = await preview('Sorting.docx', word(body, { numbering }));
  assert.deepEqual(doc.lessons, [{
    title: 'Sorting',
    markdown: '1. Count cards.\n\n2. Check labels.\n\n1. Open the log.\n\n3. Record the count.\n\n5. File the log.\n\n6. Return the tray.',
  }]);
  assert.deepEqual(doc.warnings, []);
});

test('DOCX follows paragraph style numbering and keeps bullets and unnumbered text separate', async () => {
  const body = paragraph('Pick a tray.', 'ListNumber') + listItem('Red card', 45) +
    listItem('Use the front shelf.', 0) + listItem('Fill the tray.', 42);
  const doc = await preview('Trays.docx', word(body, { numbering, styles }));
  assert.equal(doc.lessons[0].markdown, '1. Pick a tray.\n\n- Red card\n\nUse the front shelf.\n\n2. Fill the tray.');
  assert.deepEqual(doc.warnings, []);
});

const nested = numbering.replace('</w:lvl></w:abstractNum>',
  '</w:lvl><w:lvl w:ilvl="1"><w:numFmt w:val="decimal"/><w:lvlText w:val="%1.%2."/></w:lvl></w:abstractNum>');
for (const [reason, level, parts] of [
  ['missing', 0, {}],
  ['alphabetic', 0, { numbering: numbering.replace('decimal', 'lowerLetter') }],
  ['multilevel', 1, { numbering: nested }],
] as const) {
  test('DOCX warns about ' + reason + ' numbering and preserves the instruction without inventing a step', async () => {
    const doc = await preview('Cards.docx', word(listItem('File the card.', 42, level), parts));
    assert.match(doc.lessons[0].markdown, /^(?:- )?File the card\.$/);
    assert.match(doc.warnings.join(' '), /numbering/i);
  });
}

for (const part of ['numbering', 'styles'] as const) {
  test('DOCX rejects malformed or DTD-bearing ' + part + '.xml', async () => {
    const body = paragraph('Open the log.', 'ListNumber');
    const valid = { numbering, styles };
    for (const xml of [valid[part].slice(0, -1), '<!DOCTYPE w:' + part + '>' + valid[part]]) {
      await assert.rejects(preview('Cards.docx', word(body, { ...valid, [part]: xml })), DocumentError);
    }
  });
}

test('DOCX refuses malformed XML, entity declarations and oversized compressed parts', async () => {
  await assert.rejects(preview('Bad.docx', word('<w:p>')), DocumentError);
  await assert.rejects(preview('Bad.docx', word('<!DOCTYPE doc>' + paragraph('Text'))), DocumentError);
  await assert.rejects(preview('Big.docx', word(paragraph('x'.repeat(8 * 1024 * 1024)))), /Split this large Word/);
});

const presentationXml = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const drawingXml = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const relationXml = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const slide = (body: string, attrs = '') =>
  `<p:sld xmlns:p="${presentationXml}" xmlns:a="${drawingXml}" ${attrs}><p:cSld><p:spTree>${body}</p:spTree></p:cSld></p:sld>`;
const run = (text: string) => `<a:r><a:t>${text}</a:t></a:r>`;
const shape = (runs: string, placeholder = 'body', attrs = '') =>
  `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Box" ${attrs}/><p:cNvSpPr/><p:nvPr><p:ph type="${placeholder}"/></p:nvPr></p:nvSpPr>` +
  `<p:txBody><a:bodyPr/><a:lstStyle/><a:p>${runs}</a:p></p:txBody></p:sp>`;
function deck(slides: string[], order = slides.map((_, i) => i + 1), override = '') {
  const zip = new AdmZip();
  const ids = order.map(n => `<p:sldId id="${255 + n}" ref:id="id${n}"/>`).join('');
  zip.addFile('ppt/presentation.xml', Buffer.from(
    `<p:presentation xmlns:p="${presentationXml}" xmlns:ref="${relationXml}"><p:sldIdLst>${ids}</p:sldIdLst></p:presentation>`));
  const links = slides.map((xml, i) => {
    const target = 'slides/slide' + (i + 1) + '.xml';
    zip.addFile('ppt/' + target, Buffer.from(xml));
    return `<Relationship Id="id${i + 1}" Type="${relationXml}/slide" ${override || 'Target="' + (i ? '/ppt/' : '') + target + '"'}/>`;
  }).join('');
  zip.addFile('ppt/_rels/presentation.xml.rels', Buffer.from(
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${links}` +
    `<Relationship Id="web" Type="${relationXml}/hyperlink" TargetMode="External" Target="https://example.invalid"/></Relationships>`));
  zip.addFile('ppt/notesSlides/notesSlide1.xml', Buffer.from(slide(shape(run('Private speaker notes')))));
  zip.addFile('ppt/slides/_rels/slide1.xml.rels', Buffer.from('<!DOCTYPE ignored>'));
  return zip.toBuffer();
}

test('PPTX follows presentation order, joins text runs and keeps title-only and untitled slides editable', async () => {
  const first = shape(run('Sort &amp; ') + run('label'), 'title') +
    shape(run('Read') + run(' carefully.') + '<a:br/>' + run('Then file.')) +
    '<p:grpSp>' + shape(run('Check the tray.')) + '</p:grpSp>';
  const source = deck([
    slide(shape(run('No heading.'))),
    slide(first),
    slide(shape(run('Introduction'), 'ctrTitle')),
    slide(shape(run('Unreferenced'))),
  ], [3, 2, 1]);
  const result = await preview('C:\\fakepath\\Card practice.PPTX', source);
  assert.equal(result.title, 'Card practice');
  assert.deepEqual(result.lessons, [
    { title: 'Introduction', markdown: 'Introduction' },
    { title: 'Sort & label', markdown: 'Read carefully.\nThen file.\n\nCheck the tray.' },
    { title: 'Slide 3', markdown: 'No heading.' },
  ]);
  assert.match(result.warnings.join(' '), /Speaker notes/);
});

test('PPTX excludes hidden slides, shapes, groups and media while keeping visible table cells', async () => {
  const hidden = shape(run('Secret'), 'title', 'hidden="true"') +
    '<p:grpSp><p:nvGrpSpPr><p:cNvPr hidden="1"/></p:nvGrpSpPr>' + shape(run('Private')) + '</p:grpSp>';
  const picture = '<p:pic><a:t>Image metadata</a:t></p:pic>';
  const table = '<p:graphicFrame><a:graphic><a:graphicData><a:tbl><a:tr><a:tc><a:txBody><a:p>' +
    run('Visible cell') + '</a:p></a:txBody></a:tc></a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>';
  const result = await preview('Test.pptx', deck([
    slide(shape(run('Hidden slide')), 'show="0"'),
    slide(picture),
    slide(hidden + shape(run('Visible')) + table),
  ]));
  assert.deepEqual(result.lessons, [{ title: 'Slide 3', markdown: 'Visible\n\nVisible cell' }]);
  assert.match(result.warnings.join(' '), /Hidden slides.*shapes/);
  assert.match(result.warnings.join(' '), /without readable text/);
  await assert.rejects(preview('Empty.pptx', deck([slide(hidden + picture)])), /No visible slides/);
});

test('PPTX refuses invalid or nonlocal slide references, hostile XML and unsafe Markdown', async () => {
  const content = slide(shape(run('Instructions')));
  await assert.rejects(preview('Old.ppt', 'old binary'), /\.pptx first/);
  for (const attrs of [
    'Target="../notesSlides/notesSlide1.xml"', 'Target="https://example.invalid/slide1.xml"',
    'Target="slides/slide1.xml" TargetMode="External"',
  ]) await assert.rejects(preview('Deck.pptx', deck([content], [1], attrs)), /slide links/);
  await assert.rejects(preview('Bad.pptx', deck([content], [2])), DocumentError);
  await assert.rejects(preview('Bad.pptx', deck([content.slice(0, -2)])), DocumentError);
  await assert.rejects(preview('Bad.pptx', deck(['<!DOCTYPE test>' + content])), DocumentError);
  await assert.rejects(preview('Bad.pptx', deck([slide(shape(run('&lt;script&gt;')))])), /HTML/);
  await assert.rejects(preview('Bad.pptx', deck([slide(shape(run('[Open](javascript:stop)')))])), /ordinary web links/);
});

test('PPTX rejects excessive XML, text and lesson counts without a partial preview', async () => {
  await assert.rejects(preview('Large.pptx', deck([slide(shape(run('x'.repeat(2 * 1024 * 1024))))])), /Split this large PowerPoint/);
  const text = slide(shape(run('x'.repeat(100_001))));
  await assert.rejects(preview('Long.pptx', deck([text, text])), /200,000/);
  await assert.rejects(preview('Long.pptx', deck(Array(41).fill(slide(shape(run('Read.')))))), /40 readable slides/);
});

// A small valid PDF with one built-in font and a page per supplied text string.
function pdf(...pages: string[]) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count ' + pages.length + ' /Kids [' + pages.map((_, i) => (4 + i * 2) + ' 0 R').join(' ') + '] >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  for (const text of pages) {
    const stream = text ? 'BT /F1 12 Tf 10 100 Td (' + text + ') Tj ET\n' : '\n';
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 3 0 R >> >> /Contents ' +
      (objects.length + 2) + ' 0 R >>', '<< /Length ' + stream.length + ' >>\nstream\n' + stream + 'endstream');
  }
  let body = '%PDF-1.4\n', refs = '0000000000 65535 f \n';
  for (const [i, object] of objects.entries()) {
    refs += String(body.length).padStart(10, '0') + ' 00000 n \n';
    body += (i + 1) + ' 0 obj\n' + object + '\nendobj\n';
  }
  const count = objects.length + 1;
  return Buffer.from(body + 'xref\n0 ' + count + '\n' + refs +
    'trailer\n<< /Size ' + count + ' /Root 1 0 R >>\nstartxref\n' + body.length + '\n%%EOF\n');
}

test('PDF text stays in order, missing text is flagged, and scans require local OCR', async () => {
  const result = await preview('Guide.pdf', pdf('First.', '', 'Then.'));
  assert.match(result.lessons[0].markdown, /First\.\s+Then\./);
  assert.match(result.warnings.join(' '), /no readable text/);
  await assert.rejects(preview('Scan.pdf', pdf('')), /OCR/);
});
