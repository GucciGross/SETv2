import { uuid } from './utils';
import type { Recall } from './learningPaths';

export const sourceTypes = '.docx,.pptx,.pdf,.md,.markdown,.txt,.csv,.tsv';
export const sourceFormats = 'DOCX, PPTX, text-based PDF, Markdown, TXT, CSV or TSV';
export const lessonLimit = 40;
export const textLimit = 200_000;

export interface TrainingPreview {
  title: string;
  description?: string;
  lessons: Lesson[];
  warnings: string[];
}

export interface Lesson {
  title: string;
  markdown: string;
  note?: string;
  recall?: Recall;
}

export interface TrainingDraft {
  requestId: string;
  title: string;
  description: string;
  lessons: Lesson[];
}

export function sourceError(file: Pick<File, 'name' | 'size'>) {
  const extension = file.name.slice(file.name.lastIndexOf('.')).toLowerCase();
  if (extension === '.ppt') return 'Save the presentation as a PPTX file first.';
  if (!sourceTypes.split(',').includes(extension)) return 'Choose a ' + sourceFormats + ' file.';
  if (!file.size) return 'This file is empty. Choose a document with text.';
  if (file.size > 10 * 1024 * 1024) return 'Choose a file of 10 MiB or less.';
}

export function startDraft(preview: TrainingPreview): TrainingDraft {
  // Keep one idempotency key for the lifetime of the preview, including retries.
  return {
    requestId: uuid(), title: preview.title, description: preview.description ?? '',
    lessons: preview.lessons.map(({ title, markdown, note, recall }) => ({
      title, markdown: markdown.replace(/\r\n?/g, '\n'), note, recall: recall && { ...recall },
    })),
  };
}

export function splitLesson(lesson: Lesson, cursor: number): [Lesson, Lesson] | undefined {
  const before = lesson.markdown.slice(0, cursor);
  const after = lesson.markdown.slice(cursor);
  if (!before.trim() || !after.trim()) return;
  const heading = after.trimStart().match(/^#{1,6}[ \t]+(.+)/)?.[1].trim();
  const title = heading?.slice(0, 160) || (lesson.title.trim() ? lesson.title.trim().slice(0, 148) + ' (continued)' : '');
  // Keep every source character, including indentation in lists and code.
  return [{ ...lesson, markdown: before }, { title, markdown: after }];
}

export function validateDraft(draft: TrainingDraft) {
  const { title, description, lessons } = draft;
  if (!title.trim() || title.length > 160) return { field: 'title', message: 'Enter a path title of 1–160 characters.' };
  if (description.length > 2000) return { field: 'description', message: 'Shorten the description to 2,000 characters.' };
  if (!lessons.length || lessons.length > lessonLimit) return { field: 'lessons', message: 'Include 1–40 lessons.' };
  let total = 0;
  for (const [index, lesson] of lessons.entries()) {
    const problem = (field: string, message: string) => ({ index, field, message: 'Lesson ' + (index + 1) + ' — ' + message });
    if (!lesson.title.trim() || lesson.title.length > 160) return problem('lessonTitle', 'Enter a title of 1–160 characters.');
    if (!lesson.markdown.trim()) return problem('markdown', 'Enter the lesson text.');
    total += lesson.markdown.length;
    if (total > textLimit) return problem('markdown', 'Shorten the combined lesson text to 200,000 characters.');
    if (/!\[|@\[video\]\(|<(?:img|iframe|video|audio|script)\b/i.test(lesson.markdown)) {
      return problem('markdown', 'Remove embedded images or media before importing.');
    }
    if (lesson.note && lesson.note.length > 2000) return problem('note', 'Shorten the lesson note to 2,000 characters.');
    if (lesson.recall) {
      const { question, answer } = lesson.recall;
      if (!question?.trim() || question.length > 400) return problem('question', 'Enter a question of 1–400 characters.');
      if (!answer?.trim() || answer.length > 1500) return problem('answer', 'Enter an answer of 1–1,500 characters.');
    }
  }
}

export function importPayload(draft: TrainingDraft) {
  return {
    ...draft, title: draft.title.trim(), description: draft.description.trim(),
    lessons: draft.lessons.map(({ title, markdown, note, recall }) => ({
      title: title.trim(), markdown,
      ...(note?.trim() ? { note: note.trim() } : {}),
      ...(recall ? { recall: { question: recall.question.trim(), answer: recall.answer.trim() } } : {}),
    })),
  };
}
