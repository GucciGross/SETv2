import assert from 'node:assert/strict';
import { test } from 'node:test';
import AdmZip from 'adm-zip';
import { packageCourse, readCourseFile, readCourseUpload } from '../src/learning/coursePackage.js';
import {
  hasRichLesson,
  importDoc,
  materialize,
  prepareRichLessons,
  trainingSchema,
  validateAssets,
} from '../src/learning/trainingSchema.js';
import { digest } from '../src/files/storage.js';
import { mdToDoc, nodeToMd, type TNode } from '../src/lib/markdown.js';

const filename = 'course.zip';
const bytes = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+t/RkAAAAASUVORK5CYII=',
  'base64',
);
const id = digest(bytes);
const image = { id, name: 'tray.png', mime: 'image/png', data: bytes.toString('base64') };
const markdown = `**Label**\n\n![Green tray](media/${id})\n\n[Open tray](media/${id})`;
const course = {
  title: 'Sorting',
  description: 'Workshop',
  lessons: [{ title: 'Check', markdown, content: mdToDoc(markdown) }],
};
const info = {
  format: 'set-course-bundle/1',
  course,
  assets: [{ id, name: image.name, mime: image.mime, size: bytes.length }],
};
function archive(manifest: unknown = info, entries: Record<string, Buffer> = { ['media/' + id]: bytes }) {
  const zip = new AdmZip();
  zip.addFile('course.json', Buffer.from(JSON.stringify(manifest)));
  for (const [name, data] of Object.entries(entries)) zip.addFile(name, data);
  return { filename, data: zip.toBuffer() };
}

test('author packages validate every reference, bind placements and never silently degrade to a lesson import', () => {
  const path='images/tray.png';
  const item={title:'Label',language:'en',license:'U',library:'H5P.Dialogcards 1.9',
    dependencies:[{machineName:'H5P.Dialogcards',majorVersion:1,minorVersion:9}],
    params:{dialogs:[{text:'Tray?',answer:'Green',image:{path,mime:image.mime}}]},
    media:[{path,id}],course:true,lessons:[0]};
  const v2={...info,format:'set-course-bundle/2',activities:[item]};
  assert.throws(()=>readCourseFile(archive(v2)),/author package/);
  const {preview,practice}=readCourseUpload(archive(v2));
  assert.deepEqual(preview.assets,[image]);
  assert.deepEqual(practice,{activities:[item],assets:[image]});
  for(const change of [
    {lessons:[1]}, {lessons:[0,0]}, {course:false,lessons:[]}, {publishedRevision:1},
    {params:{launchToken:'authority'}}, {params:{text:'/api/h5p/runtime/invalid/play'}},
    {params:{path:'../image.png'}}, {media:[{path,id:'f'.repeat(64)}]},
    {media:[]}, {dependencies:[{...item.dependencies[0],script:'code.js'}]},
  ]) assert.throws(()=>readCourseUpload(archive({...v2,activities:[{...item,...change}]})));
});

test('media references preserve their roles, are deduplicated, and resolve to new workspace files', () => {
  const preview = readCourseFile(archive());
  assert.deepEqual(preview.assets, [image]);
  const validated = prepareRichLessons(preview.lessons, preview.assets);
  assert.equal(validated.files.length, 1);
  const path = '/api/files/' + crypto.randomUUID();
  const [lesson] = materialize(validated.lessons, new Map([['media/' + id, path]]));
  assert.equal(lesson.markdown, markdown.replaceAll('media/' + id, path));
  assert.equal(nodeToMd(lesson.content), lesson.markdown);
  assert.equal(prepareRichLessons([{ title: 'Revised', markdown: 'Done' }], [image]).files.length, 0);
  assert.equal(trainingSchema.safeParse({ ...course, requestId: crypto.randomUUID() }).success, false);
});

test('one edited paragraph preserves order, merged cells, recall pairs and shared captioned media', () => {
  const lessons = ['Pack', 'Ship'].map(title => {
    const content = mdToDoc('Read.\n\n| Desk | Tray |\n| --- | --- |\n| Pickup | |\n\n![Seal ' + title + '](media/' + id + ')');
    const row = content.content![1].content![1];
    row.content![0].attrs!.colspan = 2;
    row.content!.pop();
    content.content![0].content![0].marks = [{ type: 'underline' }];
    return { title, content, markdown: nodeToMd(content), note: 'At the desk', recall: { question: 'Which step?', answer: title } };
  });
  const imported = readCourseFile(archive({ ...info, course: { ...course, lessons } }));
  const before = structuredClone(imported.lessons);
  const first = imported.lessons[0];
  first.content!.content![0].content![0].text = 'Read carefully.';
  first.markdown = nodeToMd(first.content!);
  const checked = prepareRichLessons(imported.lessons, imported.assets);
  assert.equal(checked.files.length, 1);
  assert.deepEqual(checked.files[0].data, bytes);
  assert.deepEqual(checked.lessons[1], before[1]);
  assert.deepEqual(checked.lessons[0].content!.content!.slice(1), before[0].content!.content!.slice(1));
  assert.deepEqual(checked.lessons[0].content!.content![0].content![0].marks, [{ type: 'underline' }]);
  assert.deepEqual(checked.lessons.map(l => [l.title, l.note, l.recall]), lessons.map(l => [l.title, l.note, l.recall]));
  assert.throws(() => prepareRichLessons(imported.lessons, []), /Missing/);
});

test('rich-only formatting and visible links survive a new export, with external players converted to links', async () => {
  const content: TNode = {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Read carefully', marks: [{ type: 'underline' }, { type: 'superscript' }] },
        ],
      },
      { type: 'video', attrs: { src: 'https://example.invalid/clip.mp4', alt: 'Clip' } },
    ],
  };
  const snapshot = {
    ...course,
    lessons: [{ title: 'Check', markdown: nodeToMd(content), content, pageId: crypto.randomUUID(), note: 'Desk' }],
  };
  const data = await packageCourse(crypto.randomUUID(), snapshot);
  const preview = readCourseFile({ filename, data });
  assert.equal(preview.warnings.length, 1);
  assert.equal(preview.lessons[0].markdown, 'Read carefully\n\n[Clip](https://example.invalid/clip.mp4)');
  assert.deepEqual(preview.lessons[0].content?.content?.[0], content.content?.[0]);
  assert.equal('pageId' in preview.lessons[0], false);
  assert.equal(preview.lessons[0].note, 'Desk');
  const page = { id: crypto.randomUUID(), ...preview.lessons[0] };
  assert.equal(hasRichLesson(page), true);
  assert.equal(hasRichLesson({ ...page, content: mdToDoc(page.markdown) }), false);
  assert.equal(hasRichLesson({ ...page, markdown: 'Changed' }), false);
});

test('a frozen reference stays a quotation without depending on the source block', async () => {
  const doc = mdToDoc('> Read this');
  const data = await packageCourse(crypto.randomUUID(), {
    ...course,
    lessons: [{ title: 'Start', markdown: 'Read this', content: doc }],
  });
  const lesson = readCourseFile({ filename, data }).lessons[0];
  assert.equal(lesson.markdown, '> Read this');
  assert.deepEqual(lesson.content, doc);
});

test('legacy text and formatted JSON without workspace files remain importable', () => {
  for (const format of ['set-course-text/1', 'set-course-rich/1']) {
    const lesson = {
      title: 'Read',
      markdown: '**Wrap**',
      ...(format.includes('rich') && { content: mdToDoc('**Wrap**') }),
    };
    const data = Buffer.from(JSON.stringify({ format, course: { ...course, lessons: [lesson] } }));
    assert.deepEqual(readCourseFile({ filename: 'copy.json', data }).lessons, [lesson]);
  }
  assert.throws(
    () =>
      readCourseFile({
        filename: 'copy.json',
        data: Buffer.from(JSON.stringify({ format: 'set-course-rich/1', course })),
      }),
    /media/,
  );
});

test('incomplete archives, extras, incorrect signatures, oversized claims and changed payloads fail closed', () => {
  for (const file of [
    archive(info, {}),
    archive(info, { ['media/' + id]: bytes, 'surprise.txt': bytes }),
    archive({ ...info, assets: [{ ...info.assets[0], size: 2 ** 30 }] }),
    archive({ ...info, course: { ...course, assignments: [] } }),
    archive({ ...info, course: { ...course, lessons: [{ title: 'Check', markdown: 'No media' }] } }),
    archive(info, { ['media/' + id]: Buffer.alloc(bytes.length) }),
    { filename, data: Buffer.from('broken') },
  ])
    assert.throws(() => readCourseFile(file));
  for (const change of [{ mime: 'audio/wav' }, { data: image.data + '!' }, { id: 'a'.repeat(64) }])
    assert.throws(() => validateAssets([{ ...image, ...change }]));
  assert.throws(() => validateAssets([image, image]));
});

test('imports refuse active, stale or contradictory rich content before saving a page', () => {
  for (const bad of [
    '![Image](https://example.invalid/image)',
    '@[audio](media/' + id + ')',
    '// checkpoint:run',
    '<script>',
    '[bad](javascript:alert)',
    '[file](/api/files/' + crypto.randomUUID() + ')',
  ])
    assert.throws(() => prepareRichLessons([{ title: 'Review', markdown: bad }], [image]));
  for (const content of [
    mdToDoc('Old'),
    mdToDoc('![old](https://example.invalid/picture)'),
    { type: 'doc', content: [{ type: 'iframe' }] },
  ])
    assert.throws(() => prepareRichLessons([{ title: 'Review', markdown: 'New', content }]));
  let tree: TNode = { type: 'text', text: 'Nested' };
  for (let i = 0; i < 35; i++) tree = { type: 'blockquote', content: [tree] };
  assert.equal(importDoc.safeParse({ type: 'doc', content: [tree] }).success, false);
});
