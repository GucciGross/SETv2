import { describe, expect, it } from 'vitest';
import { editLessonText, editMarkdown, importPayload, markdownChanges, sourceError, splitLesson, startDraft, textLimit, validateDraft } from './trainingImport';
import { mdToDoc, nodeToMd } from './markdown';

const preview = {
  title: 'Lab orientation', warnings: [],
  lessons: [{ title: 'Arrival', markdown: 'Find the desk.\r\n\r\n## Sign in\r\n  - Sign the log.' }],
};

describe('training import', () => {
  it('edits one matching run, keeps untouched rich blocks and previews specific conversion losses', () => {
    const doc = mdToDoc('Same\n\nSame\n\n| Label | Tray |\n| --- | --- |\n| Red | A |');
    const run = doc.content![1].content![0];
    run.marks = [{ type: 'bold' }, { type: 'underline' }];
    const row = doc.content![2].content![1];
    row.content![0].attrs!.colspan = 2;
    row.content!.pop();
    const edit = editLessonText(doc, run, 'Revised');
    expect(doc.content![1].content![0].text).toBe('Same');
    expect(edit.content.content![0]).toBe(doc.content![0]);
    expect(edit.content.content![2]).toBe(doc.content![2]);
    expect(edit.content.content![1].content![0]).toEqual({ ...run, text: 'Revised' });
    expect(edit.markdown).toBe(nodeToMd(edit.content));
    expect(edit.markdown).toContain('Same\n\n**Revised**');
    expect(markdownChanges({ title: 'Sheet', ...edit })).toEqual(expect.arrayContaining(['underline', 'merged cells']));
    expect(editLessonText(doc, run, '').content.content![1].content).toEqual([]);
  });

  it('checks extension and file size before uploading', () => {
    const size = 10 * 1024 * 1024;
    for (const name of ['guide.DOCX', 'deck.PPTX', 'guide.pdf', 'guide.md', 'guide.markdown', 'guide.txt', 'course.CSV', 'course.tsv']) {
      expect(sourceError({ name, size })).toBeUndefined();
    }
    expect(sourceError({ name: 'guide.pdf.exe', size })).toBeTruthy();
    expect(sourceError({ name: 'deck.ppt', size })).toContain('Save the presentation as a PPTX');
    expect(sourceError({ name: 'deck.pptm', size })).toBeTruthy();
    expect(sourceError({ name: 'course.xlsx', size })).toContain('CSV or TSV');
    expect(sourceError({ name: 'guide.txt', size: 0 })).toBeTruthy();
    expect(sourceError({ name: 'guide.md', size: size + 1 })).toBeTruthy();
    expect(sourceError({ name: 'course.JSON', size })).toBeUndefined();
    expect(sourceError({ name: 'course.json', size: size + 1 })).toContain('10 MiB');
    expect(sourceError({ name: 'course.ZIP', size: 36 * 1024 * 1024 })).toBeUndefined();
    expect(sourceError({ name: 'course.zip', size: 36 * 1024 * 1024 + 1 })).toContain('36 MiB');
  });

  it('keeps formatted lessons through title edits and retries, discards stale blocks on editing or splitting', () => {
    const content = { type: 'doc', content: [{ type: 'paragraph', content: [
      { type: 'text', text: 'Start here.', marks: [{ type: 'underline' }] },
    ] }] };
    const draft = startDraft({ ...preview, lessons: [{ title: 'Welcome', markdown: 'Start here.', content }] });
    const lesson = draft.lessons[0];
    lesson.title = 'First steps';
    expect(lesson.content).not.toBe(content);
    expect(editMarkdown(lesson, lesson.markdown).content).toEqual(content);
    expect(importPayload(draft).lessons[0]).toEqual({ title: 'First steps', markdown: 'Start here.', content });
    expect(editMarkdown(lesson, 'New text.')).not.toHaveProperty('content');
    for (const part of splitLesson(lesson, 6)!) expect(part).not.toHaveProperty('content');
    expect(importPayload(draft).lessons[0].content).toEqual(content);
  });

  it('publishes referenced media from native blocks, Markdown and attachment links only', () => {
    const assets = ['image/png', 'audio/mpeg', 'video/webm', 'image/avif', 'image/jpeg'].map((mime, i) => ({
      name: 'file-' + i, mime, id: String(i).repeat(64), data: 'AQ==',
    }));
    const src = assets.map(item => 'media/' + item.id);
    const lessons = [
      { title: 'Map', markdown: 'The map.', content: { type: 'doc', content: [{ type: 'image', attrs: { src: src[0] } }] } },
      { title: 'Demo', markdown: `@[audio](${src[1]})\n\n@[video](${src[2]})\n\n[Reference](${src[3]})` },
      { title: 'Removed', markdown: `![badge](${src[4]})` },
    ];
    const draft = startDraft({ ...preview, lessons, assets });
    expect(validateDraft(draft)).toBeUndefined();
    expect(importPayload(draft).assets).toEqual(assets);
    draft.lessons.pop();
    draft.lessons.reverse();
    const request = importPayload(draft);
    expect(request.assets).toEqual(assets.slice(0, 4));
    expect(request.lessons).toEqual([lessons[1], lessons[0]]);
    expect(importPayload(draft)).toEqual(request);
    expect(draft.assets).toHaveLength(5);
  });

  it('locates missing or mismatched media, external embeds, HTML and workspace file links', () => {
    const asset = { id: 'a'.repeat(64), mime: 'image/png', name: 'desk.png', data: 'AQ==' };
    const draft = startDraft({ ...preview, assets: [asset] });
    draft.lessons.push({ title: 'Next', markdown: `![Desk](media/${asset.id})` });
    expect(validateDraft(draft)).toBeUndefined();
    for (const markdown of [
      `@[audio](media/${asset.id})`, `![Badge](media/${'b'.repeat(64)})`,
      '[File](/api/files/private)', '![Badge](https://example.invalid/badge)', '<img src="badge">',
      '@[video](https://example.invalid/video)', '@[audio](https://example.invalid/audio)',
    ]) {
      draft.lessons[1].markdown = markdown;
      expect(validateDraft(draft), markdown).toMatchObject({ index: 1, field: 'markdown' });
    }
  });

  it('splits at the textarea cursor without losing source text or duplicating the question', () => {
    const recall = { question: 'Where do you start?', answer: 'At the desk.' };
    const lesson = { ...startDraft(preview).lessons[0], recall };
    expect(lesson.markdown).not.toContain('\r');
    const parts = splitLesson(lesson, lesson.markdown.indexOf('##'))!;
    expect(parts[0].recall).toEqual(recall);
    expect(parts[1]).toEqual({ title: 'Sign in', markdown: '## Sign in\n  - Sign the log.' });
    expect(parts[0].markdown + parts[1].markdown).toBe(lesson.markdown);
    expect(splitLesson(lesson, 0)).toBeUndefined();
    expect(splitLesson(lesson, lesson.markdown.length)).toBeUndefined();
  });

  it('keeps one request ID through edits and retries, with recall only when enabled', () => {
    const draft = startDraft(preview);
    const initial = importPayload(draft);
    expect(initial.lessons[0]).not.toHaveProperty('recall');
    draft.lessons[0].recall = { question: ' What do you sign? ', answer: ' The log. ' };
    const retry = importPayload(draft);
    expect(retry.requestId).toBe(initial.requestId);
    expect(retry.requestId).not.toBe(startDraft(preview).requestId);
    expect(retry.lessons[0].recall).toEqual({ question: 'What do you sign?', answer: 'The log.' });
    expect(importPayload(draft)).toEqual(retry);
  });

  it('carries revision notes and approved questions to independent lessons, without copying source identity', () => {
    const lesson = {
      title: 'Arrival', markdown: 'Open the log.', note: 'Use the desk log.',
      recall: { question: 'What do you open?', answer: 'The desk log.' },
    };
    const template = { ...preview, description: 'Second edition', lessons: [{ ...lesson, pageId: 'original' }] };
    const draft = startDraft(template);
    const body = importPayload(draft);
    expect(body.description).toBe(template.description);
    expect(body.lessons).toEqual([lesson]);
    draft.lessons[0].recall!.answer = 'The front desk log.';
    expect(template.lessons[0].recall.answer).toBe(lesson.recall.answer);
    draft.lessons[0].note = 'x'.repeat(2001);
    expect(validateDraft(draft)).toMatchObject({ index: 0, field: 'note' });
  });

  it('locates errors in other lessons and applies the text limit across the whole path', () => {
    const draft = startDraft(preview);
    draft.lessons.push({ title: 'Next', markdown: 'x'.repeat(textLimit - draft.lessons[0].markdown.length) });
    expect(validateDraft(draft)).toBeUndefined();
    draft.lessons[1].markdown += 'x';
    expect(validateDraft(draft)).toMatchObject({ index: 1, field: 'markdown' });
    draft.lessons[1].markdown = '![image](https://example.invalid/picture)';
    expect(validateDraft(draft)).toMatchObject({ index: 1, field: 'markdown' });
    draft.lessons[1].markdown = 'Welcome.';
    draft.lessons[1].recall = { question: 'What next?', answer: '  ' };
    expect(validateDraft(draft)).toMatchObject({ index: 1, field: 'answer' });
    draft.lessons[1].recall = { question: 'x'.repeat(401), answer: 'Welcome.' };
    expect(validateDraft(draft)).toMatchObject({ index: 1, field: 'question' });
  });
});
