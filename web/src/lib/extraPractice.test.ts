import { describe, expect, it } from 'vitest';
import { extraQuestions } from './extraPractice';
import type { LearningPath } from './learningPaths';

const first = { question: 'Where do visitors sign in?', answer: 'At reception.' };
const last = { question: 'What goes in the return tray?', answer: 'Visitor badges.' };
const path: LearningPath = {
  id: 'workshop', space_id: 'lab', title: 'Visitor orientation', description: null, assignees: [], due_date: null,
  items: [
    { pageId: 'desk', note: 'Open the guide.', recall: first },
    { pageId: 'tour', recall: { question: 'Where does the tour begin?', answer: 'In the lobby.' } },
    { pageId: 'desk', recall: last },
  ],
};
const titles = new Map([['desk', 'Reception'], ['tour', 'Tour']]);

describe('extra practice', () => {
  it('retains repeated pages in path order and checks completion by position', () => {
    const done = new Set([2, 0]);
    const desk = { pathId: path.id, pathTitle: path.title, pageId: 'desk', pageTitle: 'Reception' };
    expect(extraQuestions(path, done, titles)).toStrictEqual([
      { ...desk, index: 0, ...first },
      { ...desk, index: 2, ...last },
    ]);
    done.delete(0);
    expect(extraQuestions(path, done, titles)).toStrictEqual([{ ...desk, index: 2, ...last }]);
    expect(extraQuestions(path, new Set(), titles)).toEqual([]);
  });

  it('skips missing pages, blank titles, unread lessons and incomplete questions', () => {
    const incomplete = { ...path, items: [
      { pageId: 'deleted', recall: first },
      { pageId: 'untitled', recall: first },
      { pageId: 'desk' },
      { pageId: 'desk', recall: { ...first, question: '  ' } },
      { pageId: 'desk', recall: { ...first, answer: '\n' } },
      { pageId: 'tour', recall: last },
    ] };
    const available = new Map(titles).set('untitled', ' ');
    expect(extraQuestions(incomplete, new Set([0, 1, 2, 3, 4, 99]), available)).toEqual([]);
  });

  it('copies only the prompt fields and leaves the source untouched', () => {
    const step = { pageId: 'desk', note: 'Internal note', recall: { ...first, version: 'scheduled', progress: 2 } };
    const source = { ...path, items: [step], done_indices: [0] };
    const [prompt] = extraQuestions(source, new Set([0]), titles);
    expect(prompt).toStrictEqual({
      ...first, pathId: path.id, pathTitle: path.title, pageId: 'desk', pageTitle: 'Reception', index: 0,
    });
    prompt.answer = 'Changed locally';
    expect(step.recall.answer).toBe(first.answer);
  });
});
