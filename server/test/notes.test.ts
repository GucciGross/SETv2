import test from 'node:test';
import assert from 'node:assert/strict';
import AdmZip from 'adm-zip';
import { mergeLines } from '../src/pages/reconcile.js';
import { edit, excerpt, folder, noteDetails, reconcileNote, type Note } from '../src/notes/model.js';
import { csvTable } from '../src/notes/csv.js';
import { mdToDoc } from '../src/lib/markdown.js';
import { reviewArchive } from '../src/notes/archive.js';
import { locatePassage } from '../src/notes/excerpts.js';
import { portablePaths } from '../src/notes/portable.js';

test('a shared passage must identify one exact, plain part of the private version', () => {
  const fields = { baseId: crypto.randomUUID(), requestId: crypto.randomUUID(), title: 'Inspection' };
  const start = '🍏 Field visit\n\n';
  assert.equal(locatePassage(start + 'One tray.', 'One tray.'), start.length);
  assert.throws(() => locatePassage('One tray.', 'one tray.'), /missing/);
  assert.throws(() => locatePassage('aaa', 'aa'), /more than once/);
  for (const text of ['[[Private]]', '![](x)', '/api/files/notes/123', '[open](/app/space/private)'])
    assert.throws(() => locatePassage(text, text), /plain text/);
  for (const passage of ['', ' ', ' trailing ', 'x'.repeat(1601)])
    assert.equal(excerpt.safeParse({ ...fields, passage }).success, false);
  assert.equal(excerpt.safeParse({ ...fields, passage: 'One tray.', owner: 'others' }).success, false);
});

test('keep both remaps incoming links without using exported IDs as write targets', () => {
  const zip = new AdmZip();
  const front = '---\nid: field-123\n---\n';
  zip.addFile('Visits/Log.md', Buffer.from(front + 'First day'));
  zip.addFile('Visits/Plan.md', Buffer.from(front + '[Review](Log.md)'));
  const existing = new Set(['visits/log', 'visits/log 2']);
  const bytes = zip.toBuffer();
  assert.deepEqual(reviewArchive('field.zip', bytes, '', existing).collisions, ['Visits/Log.md']);
  const review = reviewArchive('field.zip', bytes, '', existing, true);
  assert.deepEqual(review.copies, ['Visits/Log.md → Visits/Log 3']);
  assert.equal(review.notes.find(n => n.title === 'Plan')?.markdown, '[[Visits/Log 3|Review]]');
  assert.ok(review.notes.every(n => n.frontmatter === front));
  assert.ok(review.warnings.some(w => w.includes('same source ID')));
  assert.equal(existing.size, 2);
});

test('a skipped relative target never falls through to a namesake in another folder', () => {
  const zip = new AdmZip();
  const body = '[Start](Start.md)\n[[start|Read]]';
  zip.addFile('Field/Log.md', Buffer.from(body));
  zip.addFile('Field/Start.md', Buffer.from('Skipped'));
  zip.addFile('Other/Start.md', Buffer.from('Unrelated'));
  zip.addFile('start.md', Buffer.from('Root'));
  const bytes = zip.toBuffer();
  const existing = new Set(['field/start']);
  const skipped = reviewArchive('field.zip', bytes, '', existing);
  assert.equal(skipped.notes.find(n => n.title === 'Log')?.markdown, body);
  assert.equal(skipped.warnings.length, 2);
  assert.ok(skipped.warnings.every(w => w.includes('matching file skipped')));
  const copied = reviewArchive('field.zip', bytes, '', existing, true);
  assert.equal(copied.notes.find(n => n.title === 'Log')?.markdown, '[[Field/Start 2|Start]]\n[[Field/Start 2|Read]]');
  assert.deepEqual(copied.warnings, []);
});

test('Markdown heading links survive export without double encoding or introducing wiki delimiters', () => {
  const zip = new AdmZip();
  const link = '[Map](Plan.md#North%20Gate%20%28%C3%A9%29)';
  zip.addFile('Plan.md', Buffer.from('## North Gate (é)'));
  zip.addFile('Log.md', Buffer.from(link + '\n[Other](Plan.md#A%7CB)\n[[Plan#Literal%20text]]'));
  const { notes, warnings } = reviewArchive('map.zip', zip.toBuffer(), '', new Set());
  const records = notes.map(n => ({ ...n, page_id: crypto.randomUUID(), body: n.markdown }));
  const log = records.find(n => n.title === 'Log')!;
  assert.deepEqual(warnings, ['Log.md → Plan.md#A%7CB']);
  assert.equal(log.body, '[[Plan#North Gate (é)|Map]]\n[Other](Plan.md#A%7CB)\n[[Plan#Literal%20text|Plan]]');
  assert.equal(portablePaths(records).body(log).split('\n')[0], link);
});

test('a portable manifest cannot bind a note to two sets of metadata', () => {
  const zip = new AdmZip();
  const note = { file: 'Log.md', title: 'Log', tags: [], template: false };
  zip.addFile(note.file, Buffer.from('Only one note'));
  zip.addFile('set-notes.json', Buffer.from(JSON.stringify({
    format: 'set-notes/1', notes: [note, { ...note, title: 'Other' }],
  })));
  assert.throws(() => reviewArchive('review.zip', zip.toBuffer(), '', new Set()), /Repeated metadata/);
});

test('the rich text, search index and agent view must describe the same note', () => {
  const changes = (href: string) => ({
    markdown: '[Crop](https://example.test)',
    content: {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'Crop', marks: [{ type: 'link', attrs: { href } }] }],
        },
      ],
    },
  });
  const input = (href: string) =>
    edit.safeParse({ requestId: crypto.randomUUID(), baseId: crypto.randomUUID(), changes: changes(href) });
  for (const href of ['data:text/plain,example', 'file:///example', 'https://x@example.test', '//example.test'])
    assert(!input(href).success);
  assert(input('https://example.test').success);
  const n: Note = {
    ...changes('https://example.test'),
    title: 'Field',
    folder: '',
    tags: [],
    aliases: [],
    template: false,
    archived: false,
    frontmatter: '',
  };
  assert.doesNotThrow(() => noteDetails(n));
  assert.throws(() => noteDetails({ ...n, markdown: 'Different passage' }), /formatted text/);
});

test('portable links use assigned filenames, including renamed notes, ID references and collisions', () => {
  const fields = { frontmatter: '', template: false, tags: [], body: '', aliases: [] };
  const saved = {
    ...fields,
    page_id: crypto.randomUUID(),
    title: 'North: Field',
    folder: 'Moved',
    aliases: ['Old/Field'],
  };
  const second = { ...fields, page_id: crypto.randomUUID(), title: 'North_ Field', folder: 'Moved' };
  const literal = '`[[Old/Field]]`\n~~~\n[[Old/Field]]\n~~~';
  const log = {
    ...fields,
    page_id: crypto.randomUUID(),
    folder: 'Work',
    title: 'Log',
    body: '[[Old/Field|Start]] [[note:' + second.page_id + '|Second]]\n' + literal,
  };
  const paths = portablePaths([log, saved, second]);
  assert.equal(
    paths.body(log),
    '[Start](../Moved/North_%20Field.md) [Second](../Moved/North_%20Field%202.md)\n' + literal,
  );
  const zip = new AdmZip();
  const notes = [log, saved, second].map((n) => {
    const file = paths.files.get(n.page_id)!;
    zip.addFile(file, Buffer.from(paths.body(n)));
    return { file, title: n.title, tags: n.tags, template: n.template, aliases: n.aliases };
  });
  zip.addFile('set-notes.json', Buffer.from(JSON.stringify({ format: 'set-notes/1', notes })));
  const again = reviewArchive('export.zip', zip.toBuffer(), 'Imported', new Set());
  assert.deepEqual(again.warnings, []);
  assert.deepEqual(again.notes.find((n) => n.title === saved.title)?.aliases, ['Imported/Old/Field']);
  const ref = again.notes.find((n) => n.title === 'Log')!;
  assert.deepEqual(noteDetails(ref).targets, ['imported/moved/north: field', 'imported/moved/north_ field']);
});

test('a vault review keeps provenance and distinct paths, resolves relative Notion links and shows omissions', () => {
  const zip = new AdmZip();
  const name = 'Light ' + 'a'.repeat(32) + '.md';
  const front = '---\r\ntags: [Solar, daylight]\r\nauthor: Field group\r\n---\r\n';
  zip.addFile(
    'Week 1/Log.md',
    Buffer.from(
      front + '[Result](' + encodeURIComponent(name) + ')\n![[plot.png]]\n[[Missing]]\n`[[Example]]`',
    ),
  );
  zip.addFile('Week 1/' + name, Buffer.from('[[Log]]'));
  zip.addFile('Week 1/plot.png', Buffer.from('synthetic'));
  zip.addFile('Week 2/plot.png', Buffer.from('other'));
  zip.addFile('Week 2/Log.md', Buffer.from('Another note'));
  zip.addFile('Tasks.csv', Buffer.from('Heading'));
  zip.addFile('Readme.md', Buffer.from('Existing'));
  const batch = reviewArchive('collection.zip', zip.toBuffer(), '', new Set(['readme']));
  assert.deepEqual(batch.collisions, ['Readme.md']);
  assert.deepEqual(batch.skipped.sort(), ['Tasks.csv', 'Week 2/plot.png']);
  assert.equal(batch.notes.length, 3);
  const log = batch.notes.find((n) => n.folder === 'Week 1' && n.title === 'Log')!;
  assert.equal(log.frontmatter, front);
  assert.deepEqual(log.tags, ['solar', 'daylight']);
  assert.match(log.markdown, /\[\[Week 1\/Light\|Result\]\]/);
  assert.match(log.markdown, /\/api\/files\/notes\/pending-0/);
  assert.equal(batch.assets[0].data.toString(), 'synthetic');
  assert.deepEqual(batch.warnings, ['Week 1/Log.md → Missing']);
  assert.equal(batch.notes.find((n) => n.title === 'Light')?.markdown, '[[Week 1/Log|Log]]');
});
test('private CSV tables keep quoted cells as data, their source bytes and paths from a Notion export', () => {
  const zip = new AdmZip();
  const folder = 'Study ' + 'a'.repeat(32);
  const file = 'Trial ' + 'c'.repeat(32) + '.csv';
  const raw = Buffer.from(
    '\uFEFFSite,Result,Details\r\n"Panel, six",14,"First ""line""\r\nsecond"\r\nNorth,"[[Hidden]]","[link](https://example.test/x)"\r\n',
  );
  zip.addFile(folder + '/Log.md', Buffer.from('[Table](' + encodeURIComponent(file) + ')'));
  zip.addFile(folder + '/' + file, raw);
  const batch = reviewArchive('Notion.zip', zip.toBuffer(), 'Testing', new Set());
  assert.equal(batch.notes.length, 2);
  assert.equal(batch.assets.length, 1);
  assert.deepEqual(batch.assets[0].data, raw);
  assert.match(batch.tables[0], /2 rows in a private table/);
  assert.equal(batch.notes.find((n) => n.title === 'Log')?.markdown, '[[Testing/Study/Trial|Table]]');
  const table = batch.notes.find((n) => n.title === 'Trial')!;
  assert.match(table.markdown, /Panel, six/);
  assert.match(table.markdown, /First "line" ↵ second/);
  assert.match(table.markdown, /Original CSV/);
  assert.deepEqual(noteDetails(table).targets, []);
  const doc = mdToDoc(table.markdown);
  assert.equal(doc.content?.[0].type, 'table');
  assert.equal(doc.content?.[0].content?.length, 3);
  assert.doesNotMatch(JSON.stringify(doc.content?.[0]), /"type":"(?:wikiLink|link|image)"/);
});

test('oversized previews retain the original and malformed CSV is listed before import', () => {
  const source = Buffer.from(
    'Site,Count\n' + Array.from({ length: 300 }, (_, i) => 'Plot ' + i + ',' + i).join('\n'),
  );
  const batch = reviewArchive('Report.csv', source, '', new Set());
  assert.match(batch.notes[0].markdown, /250 of 300/);
  assert.deepEqual(batch.assets[0].data, source);
  assert.deepEqual(reviewArchive('No.csv', Buffer.from('One,Two\n1,"unterminated'), '', new Set()).skipped, [
    'No.csv',
  ]);
  assert.equal(csvTable('One,Two\n1,2,3'), undefined);
  assert.equal(csvTable('Single\n"a,b"\n')?.rows, 1);
  assert.equal(csvTable('Site,Count\n"A|B",42')?.rows, 1);
  assert.equal(csvTable('Name,Title\n"One""two","More"')?.rows, 1);
});

test('unsafe paths and unsupported bodies never become note records', () => {
  for (const dir of ['..', '/remote', 'cache//two', 'one/../two', 'C:\\files', 'site/.env'])
    assert(!folder.safeParse(dir).success);
  assert.throws(() => reviewArchive('invalid.zip', Buffer.from('invalid'), '', new Set()), /ZIP/);
  assert.throws(() => reviewArchive('invalid.md', Buffer.from([255]), '', new Set()), /UTF-8/);
  assert.equal(reviewArchive('body.md', Buffer.from('X'.repeat(200001)), '', new Set()).notes.length, 0);
  assert(
    !edit.safeParse({
      baseId: crypto.randomUUID(),
      requestId: crypto.randomUUID(),
      changes: {
        markdown: '',
        content: { type: 'doc', content: [{ type: 'image', attrs: { src: 'https://example.invalid/image' } }] },
      },
    }).success,
  );
});
test('private history preserves concurrent metadata and text edits, rejects overlapping content and trash races', () => {
  const base: Note = {
    title: 'Map',
    folder: 'Field',
    tags: [],
    markdown: 'East\n\nWest',
    aliases: [],
    frontmatter: '',
    archived: false,
    template: false,
    content: null,
  };
  const current = reconcileNote(base, base, { title: 'Park', markdown: 'East\n\nSouth' });
  const merged = reconcileNote(base, current, { tags: ['route'], markdown: 'North\n\nWest' });
  assert.equal(merged.title, 'Park');
  assert.equal(merged.markdown, 'North\n\nSouth');
  assert.deepEqual(merged.aliases, ['Field/Map']);
  assert.throws(() => reconcileNote(base, current, { archived: true }));
  assert.throws(() => reconcileNote(base, current, { title: 'Hill' }));
  assert.throws(() => reconcileNote(base, current, { markdown: 'East\n\nHere' }));
  assert.equal(mergeLines('X\nX\nB', 'X\nB', 'X\nX\nC'), undefined);
  assert.equal(mergeLines('A\nB', 'A\nB\nC', 'A\nB\nD'), undefined);
  assert.deepEqual(noteDetails({ ...base, markdown: '[[Link|text]]\n```\n[[code]]\n```' }).targets, ['link']);
});
