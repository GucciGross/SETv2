import { describe, expect, it } from 'vitest';
import { importPayload, sourceError, splitLesson, startDraft, textLimit, validateDraft } from './trainingImport';

const preview = {
  title: 'Lab orientation', warnings: [],
  lessons: [{ title: 'Arrival', markdown: 'Find the desk.\r\n\r\n## Sign in\r\n  - Sign the log.' }],
};

describe('training import', () => {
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
