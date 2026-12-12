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
