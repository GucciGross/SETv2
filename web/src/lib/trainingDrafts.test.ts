import { describe, expect, it } from 'vitest';
import { draftSaveError, resumeDraft, saveDraftPayload, type SavedTrainingDraft } from './trainingDrafts';
import { importPayload, validateDraft, type TrainingDraft } from './trainingImport';

function unfinished(): TrainingDraft {
  return {
    requestId: '6fd95f6e-6400-4f44-9aa7-127bdfa0da44',
    title: '  ', description: '  Notes\n',
    lessons: [
      { title: '', markdown: '', note: '' },
      { title: ' Log ', markdown: '  - Sign in.\r\n', note: ' Desk ', recall: { question: ' Where? ', answer: '' } },
    ],
  };
}

function saved(): SavedTrainingDraft {
  return {
    ...unfinished(), warnings: ['Check table order.'], revision: true,
    version: 3, updatedAt: '2027-01-02T03:04:05.000Z',
  };
}

describe('saved training drafts', () => {
  it('saves and resumes formatted lessons with private media independent of the source', () => {
    const draft = unfinished();
    const asset = { id: 'b'.repeat(64), name: 'badge.png', mime: 'image/png', data: 'AQ==' };
    const image = { type: 'image', attrs: { src: 'media/' + asset.id } };
    draft.lessons[1].content = { type: 'doc', content: [image] };
    draft.assets = [asset];
    const body = saveDraftPayload(draft, [], false, 3);
    const resumed = resumeDraft({ ...saved(), ...body, version: 4 });
    expect(resumed).toEqual(draft);
    resumed.lessons[1].content!.content!.pop();
    resumed.assets![0].name = 'renamed.png';
    expect(body.lessons[1].content?.content).toEqual([image]);
    expect(body.assets).toEqual([asset]);
    expect(body.assets?.[0]).not.toBe(asset);
  });

  it('resumes an independent editable copy with the original request ID and no storage metadata', () => {
    const stored = saved();
    const draft = resumeDraft(stored);
    expect(draft).toStrictEqual(unfinished());
    draft.title = 'Arrival';
    draft.lessons[1].recall!.answer = 'The front desk.';
    draft.lessons.shift();
    expect(stored).toStrictEqual(saved());
    expect(importPayload(draft)).toStrictEqual({
      requestId: stored.requestId, title: 'Arrival', description: 'Notes',
      lessons: [{ title: 'Log', markdown: '  - Sign in.\r\n', note: 'Desk',
        recall: { question: 'Where?', answer: 'The front desk.' } }],
    });
  });

  it('sends only editable fields, current warnings and an optional version on save', () => {
    const stored = saved();
    Object.assign(stored.lessons[1], { pageId: 'source', pendingReview: true });
    Object.assign(stored.lessons[1].recall!, { source: 'suggested' });
    const warnings = ['Review the import.'];
    const payload = saveDraftPayload(stored, warnings, false);
    const { title, description, lessons } = unfinished();
    expect(payload).toStrictEqual({ title, description, lessons, warnings, revision: false });
    expect(saveDraftPayload(stored, warnings, true, 3)).toStrictEqual({ ...payload, revision: true, version: 3 });
    stored.lessons[1].recall!.answer = 'A later edit';
    warnings.length = 0;
    expect(payload.lessons).toStrictEqual(lessons);
    expect(payload.warnings).toEqual(['Review the import.']);
  });

  it('allows incomplete work while publishing still requires filled fields', () => {
    const draft = unfinished();
    expect(draftSaveError(draft)).toBeUndefined();
    expect(validateDraft(draft)?.field).toBe('title');
    draft.title = 'Arrival';
    draft.lessons.shift();
    expect(draftSaveError(draft)).toBeUndefined();
    expect(validateDraft(draft)?.field).toBe('answer');
  });

  it('accepts exact limits and counts all lessons including whitespace', () => {
    const draft = unfinished();
    draft.title = 'a'.repeat(160);
    draft.description = ' '.repeat(2000);
    draft.lessons = Array.from({ length: 40 }, () => ({
      title: 'b'.repeat(160), markdown: ' '.repeat(5000), note: 'n'.repeat(2000),
      recall: { question: 'q'.repeat(400), answer: 'a'.repeat(1500) },
    }));
    expect(draftSaveError(draft)).toBeUndefined();
    draft.lessons[39].markdown += ' ';
    expect(draftSaveError(draft)).toContain('200,000');
    draft.lessons.push({ title: '', markdown: '' });
    expect(draftSaveError(draft)).toContain('40 lessons');
    draft.lessons = [];
    expect(draftSaveError(draft)).toContain('40 lessons');
  });

  it('identifies the over-limit field even on a different lesson', () => {
    const draft = unfinished();
    expect(draftSaveError({ ...draft, title: ' '.repeat(161) })).toContain('path title');
    expect(draftSaveError({ ...draft, description: ' '.repeat(2001) })).toContain('description');
    for (const [field, length] of [['title', 161], ['note', 2001], ['question', 401], ['answer', 1501]] as const) {
      const edited = unfinished();
      const lesson = edited.lessons[1];
      if (field === 'question' || field === 'answer') lesson.recall![field] = ' '.repeat(length);
      else lesson[field] = ' '.repeat(length);
      const message = draftSaveError(edited);
      expect(message).toContain('Lesson 2');
      expect(message).toContain(field);
    }
  });
});
