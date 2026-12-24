import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import AdmZip from 'adm-zip';
import { DocumentError, previewDocument } from '../src/learning/documents.js';
import { docToMd, mdToDoc } from '../src/lib/markdown.js';

const r = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const a = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const w = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const p = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const wp = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
const rels = (links: string) =>
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${links}</Relationships>`;
const rel = (id: string, kind: string, path: string, external = false) =>
  `<Relationship Id="${id}" Type="${r}/${kind}" Target="${path}"${external ? ' TargetMode="External"' : ''}/>`;
const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const image = digest(png);
const preview = (filename: string, zip: AdmZip) => previewDocument({ filename, data: zip.toBuffer() }, { rich: true });

const run = (text: string, style = '') => `<w:r><w:rPr>${style}</w:rPr><w:t>${text}</w:t></w:r>`;
const picture = (id: string, attrs = '') =>
  `<w:r><w:drawing><wp:inline><wp:docPr descr="Sample label" ${attrs}/><a:graphic><a:graphicData>` +
  `<a:blip r:embed="${id}"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
function word(body: string, links = '') {
  const zip = new AdmZip();
  zip.addFile('word/document.xml', Buffer.from(
    `<w:document xmlns:w="${w}" xmlns:wp="${wp}" xmlns:r="${r}" xmlns:a="${a}"><w:body>${body}</w:body></w:document>`));
  zip.addFile('word/_rels/document.xml.rels', Buffer.from(rels(links)));
  return zip;
}

test('rich DOCX uses editable headings, list labels, emphasis, links and table rows, deduplicating repeated media', async () => {
  const heading = (level: number, text: string) =>
    `<w:p><w:pPr><w:pStyle w:val="Heading${level}"/></w:pPr>${run(text, '<w:b/>')}</w:p>`;
  const row = (x: string, y: string) =>
    `<w:tr><w:tc><w:p>${run(x)}</w:p></w:tc><w:tc><w:p>${run(y)}</w:p></w:tc></w:tr>`;
  const zip = word(
    heading(1, 'Cards') + heading(2, 'Sort') + heading(3, 'Before filing') +
    '<w:p><w:pPr><w:numPr><w:numId w:val="3"/></w:numPr></w:pPr>' +
    run('Check ', '<w:b/>') + run('labels ', '<w:i/>') + run('using ', '<w:b w:val="false"/>') +
    `<w:hyperlink r:id="guide">${run('the guide')}</w:hyperlink></w:p>` +
    `<w:tbl>${row('Card', 'Tray')}${row('Blue | green', 'A')}</w:tbl>` +
    `<w:p>${picture('first')}</w:p>${heading(2, 'Review')}<w:p>${picture('second')}</w:p>`,
    rel('guide', 'hyperlink', 'https://example.invalid/files(1)', true) +
    rel('first', 'image', 'media/label.png') + rel('second', 'image', '/word/media/copy.png'));
  zip.addFile('word/numbering.xml', Buffer.from(`<w:numbering xmlns:w="${w}">` +
    '<w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum>' +
    '<w:num w:numId="3"><w:abstractNumId w:val="1"/></w:num></w:numbering>'));
  zip.addFile('word/media/label.png', png);
  zip.addFile('word/media/copy.png', png);

  const doc = await preview('Guide.docx', zip);
  assert.equal(doc.title, 'Cards');
  assert.deepEqual(doc.lessons, [
    { title: 'Sort', markdown: '### Before filing\n\n1. **Check** *labels* using [the guide](https://example.invalid/files%281%29)' +
      `\n\n| Card | Tray |\n| --- | --- |\n| Blue \\| green | A |\n\n![Sample label](media/${image})` },
    { title: 'Review', markdown: `![Sample label](media/${image})` },
  ]);
  assert.deepEqual(doc.assets, [{ id: image, name: 'label.png', mime: 'image/png', data: png.toString('base64') }]);
  assert.deepEqual(doc.warnings, []);
  for (const { markdown } of doc.lessons) assert.equal(docToMd(mdToDoc(markdown)), markdown);
  const plain = await previewDocument({ filename: 'Guide.docx', data: zip.toBuffer() });
  assert.equal(plain.assets, undefined);
  assert.doesNotMatch(plain.lessons[0].markdown, /media\/|\*\*|https/);
});

test('native runs and merged DOCX cells survive extraction with a consistent text projection', async () => {
  const cell = (text: string, props = '') =>
    '<w:tc><w:tcPr>' + props + '</w:tcPr><w:p>' + run(text, '<w:u/>') + '</w:p></w:tc>';
  const doc = await preview('Guide.docx', word('<w:p>' + run('Keep', '<w:b/><w:i/><w:u/>') + '</w:p>' +
    '<w:tbl><w:tr>' + cell('Desk', '<w:gridSpan w:val="2"/>') + '</w:tr>' +
    '<w:tr>' + cell('Pickup', '<w:vMerge w:val="restart"/>') + cell('A') + '</w:tr>' +
    '<w:tr>' + cell('', '<w:vMerge/>') + cell('B') + '</w:tr></w:tbl>'));
  const [lesson] = doc.lessons;
  const [para, table] = lesson.content!.content!;
  assert.deepEqual(para.content![0].marks?.map(m => m.type), ['bold', 'italic', 'underline']);
  assert.equal(table.content![0].content![0].attrs!.colspan, 2);
  assert.equal(table.content![1].content![0].attrs!.rowspan, 2);
  assert.equal(table.content![2].content!.length, 1);
  assert.equal(docToMd(lesson.content!), lesson.markdown);
  assert.match(lesson.markdown, /Pickup \| A \|\n\| B \|$/);
  await assert.rejects(preview('Bad.docx', word('<w:tbl><w:tr>' +
    cell('Desk', '<w:gridSpan w:val="999999"/>') + '</w:tr></w:tbl>')), /merged/);
});

test('rich DOCX omits hidden, deleted, unreferenced, external and non-media parts and keeps unsafe links as text', async () => {
  const zip = word('<w:p><w:hyperlink r:id="bad">' + run('Read this') + '</w:hyperlink>' +
    run('private', '<w:vanish/>') + '<w:del>' + picture('local') + '</w:del>' +
    picture('local', 'hidden="true"') + picture('external') + picture('object') + picture('missing') + '</w:p>',
    rel('local', 'image', 'media/label.png') + rel('external', 'image', 'https://example.invalid/i.png', true) +
    rel('object', 'image', 'media/../embeddings/object.png') + rel('unused', 'image', 'media/label.png') +
    rel('bad', 'hyperlink', 'javascript:untrusted', true));
  zip.addFile('word/media/label.png', png);
  zip.addFile('word/embeddings/object.png', png);
  const result = await preview('Guide.docx', zip);
  assert.deepEqual(result.lessons, [{ title: 'Guide', markdown: 'Read this' }]);
  assert.equal(result.assets, undefined);
  assert.match(result.warnings.join(' '), /plain text/);
  assert.match(result.warnings.join(' '), /unsupported/);
});

test('rich Office parsing retains document safety checks and bounds media expansion', async () => {
  const doc = word(`<w:p>${picture('file')}</w:p>`, rel('file', 'image', 'media/picture.png'));
  doc.addFile('word/media/picture.png', Buffer.alloc(32 * 1024 * 1024 + 1));
  await assert.rejects(preview('Guide.docx', doc), /Split this large/);
  doc.updateFile('word/_rels/document.xml.rels', Buffer.from('<!DOCTYPE unsafe>' + rels('')));
  await assert.rejects(preview('Guide.docx', doc), DocumentError);
  for (const text of ['![remote](https://example.invalid/i.png)', `![fake](media/${image})`, '// checkpoint: stop']) {
    await assert.rejects(preview('Guide.docx', word(`<w:p>${run(text)}</w:p>`)), DocumentError);
    await assert.rejects(previewDocument({ filename: 'Guide.md', data: Buffer.from(text) }, { rich: true }), DocumentError);
  }
});

test('rich slides preserve text runs, tables and local clips, ignoring posters, hidden slides and shapes', async () => {
  const zip = new AdmZip();
  const slide = (body: string, attrs = '') =>
    `<p:sld xmlns:p="${p}" xmlns:a="${a}" xmlns:r="${r}" ${attrs}><p:cSld><p:spTree>${body}</p:spTree></p:cSld></p:sld>`;
  const pic = (id: string, clip = '', attrs = '') => `<p:pic><p:nvPicPr><p:cNvPr descr="Label" ${attrs}/>` +
    `<p:nvPr>${clip}</p:nvPr></p:nvPicPr><p:blipFill><a:blip r:embed="${id}"/></p:blipFill></p:pic>`;
  const cell = (text: string) => `<a:tc><a:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p></a:txBody></a:tc>`;
  const wav = Buffer.from('524946462600000057415645666d74201000000001000100401f0000803e00000200100064617461020000000000', 'hex');
  const mp4 = Buffer.from('000000186674797069736f6d0000020069736f6d6d703431', 'hex');
  zip.addFile('ppt/presentation.xml', Buffer.from(`<p:presentation xmlns:p="${p}" xmlns:r="${r}"><p:sldIdLst>` +
    '<p:sldId r:id="slide"/><p:sldId r:id="hidden"/></p:sldIdLst></p:presentation>'));
  zip.addFile('ppt/_rels/presentation.xml.rels', Buffer.from(rels(
    rel('slide', 'slide', 'slides/slide1.xml') + rel('hidden', 'slide', 'slides/slide2.xml'))));
  zip.addFile('ppt/slides/slide1.xml', Buffer.from(slide(
    '<p:sp><p:txBody><a:p><a:pPr><a:buChar char="-"/></a:pPr><a:r><a:rPr b="1"/><a:t>Open </a:t></a:r>' +
    '<a:r><a:rPr><a:hlinkClick r:id="guide"/></a:rPr><a:t>guide</a:t></a:r></a:p></p:txBody></p:sp>' +
    '<p:graphicFrame><a:graphic><a:graphicData><a:tbl><a:tr>' + cell('Color') + cell('Bin') +
    '</a:tr><a:tr>' + cell('Red') + cell('B') + '</a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>' +
    pic('img') + pic('poster', '<a:audioFile r:link="sound"/>') + pic('poster', '<a:videoFile r:link="movie"/>') +
    pic('poster', '', 'hidden="1"'))));
  zip.addFile('ppt/slides/_rels/slide1.xml.rels', Buffer.from(rels(
    rel('guide', 'hyperlink', 'https://example.invalid/guide', true) + rel('img', 'image', '../media/a.png') +
    rel('poster', 'image', '../media/poster.png') + rel('sound', 'audio', '../media/sound.wav') +
    rel('movie', 'video', '/ppt/media/movie.mp4'))));
  zip.addFile('ppt/slides/slide2.xml', Buffer.from(slide(pic('poster'), 'show="0"')));
  zip.addFile('ppt/slides/_rels/slide2.xml.rels', Buffer.from('<!DOCTYPE ignored>'));
  zip.addFile('ppt/media/a.png', png);
  zip.addFile('ppt/media/sound.wav', wav);
  zip.addFile('ppt/media/movie.mp4', mp4);
  zip.addFile('ppt/media/poster.png', Buffer.from('unused'));
  const doc = await preview('Demo.pptx', zip);
  assert.deepEqual(doc.lessons, [{ title: 'Slide 1', markdown: [
    '- **Open** [guide](https://example.invalid/guide)', '| Color | Bin |\n| --- | --- |\n| Red | B |',
    `![Label](media/${image})`, `@[audio](media/${digest(wav)})`, `@[video](media/${digest(mp4)})`,
  ].join('\n\n') }]);
  assert.deepEqual(doc.assets?.map(file => file.mime), ['image/png', 'audio/wav', 'video/mp4']);
  const blocks = mdToDoc(doc.lessons[0].markdown);
  assert.deepEqual(blocks.content?.map(node => node.type), ['bulletList', 'table', 'paragraph', 'audio', 'video']);
  assert.equal(docToMd(blocks), doc.lessons[0].markdown);
  assert.match(doc.warnings.join(' '), /Hidden slides/);
});
