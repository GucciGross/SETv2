import { copyAssets, formattingError, lessonLimit, textLimit, type Lesson, type TrainingDraft } from './trainingImport';

export interface SavedTrainingDraft extends TrainingDraft {
  warnings: string[];
  revision: boolean;
  version: number;
  updatedAt: string;
}

// Preserve unfinished fields exactly, without carrying source IDs or review state.
function editableFields({ title, description, lessons, assets }: TrainingDraft) {
  return {
    title, description, ...copyAssets(assets),
    lessons: lessons.map(({ title, markdown, content, note, recall }): Lesson => ({
      title, markdown,
      ...(content && { content: structuredClone(content) }),
      ...(note !== undefined ? { note } : {}),
      ...(recall ? { recall: { question: recall.question, answer: recall.answer } } : {}),
    })),
  };
}

export function resumeDraft(saved: SavedTrainingDraft): TrainingDraft {
  return { requestId: saved.requestId, ...editableFields(saved) };
}

export function saveDraftPayload(draft: TrainingDraft, warnings: string[], revision: boolean, version?: number) {
  return {
    ...editableFields(draft), warnings: [...warnings], revision,
    ...(version !== undefined ? { version } : {}),
  };
}

/** Drafts can have blank fields. Publishing still requires complete lessons. */
export function draftSaveError({ title, description, lessons }: TrainingDraft): string | undefined {
  if (title.length > 160) return 'Shorten the path title to 160 characters.';
  if (description.length > 2000) return 'Shorten the description to 2,000 characters.';
  if (!lessons.length || lessons.length > lessonLimit) return 'Include 1–40 lessons.';
  let total = 0;
  for (const [index, lesson] of lessons.entries()) {
    const prefix = 'Lesson ' + (index + 1) + ' — ';
    if (lesson.title.length > 160) return prefix + 'Shorten the lesson title to 160 characters.';
    if (lesson.note && lesson.note.length > 2000) return prefix + 'Shorten the note to 2,000 characters.';
    if (lesson.recall) {
      if (lesson.recall.question.length > 400) return prefix + 'Shorten the question to 400 characters.';
      if (lesson.recall.answer.length > 1500) return prefix + 'Shorten the answer to 1,500 characters.';
    }
    total += lesson.markdown.length;
    if (total > textLimit) return 'Shorten the combined lesson text to 200,000 characters.';
  }
  return formattingError(lessons);
}
