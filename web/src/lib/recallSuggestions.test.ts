import { describe, expect, it } from 'vitest';
import { suggestRecall } from './recallSuggestions';

const suggest = (markdown: string, title = 'Close reception') => suggestRecall({ title, markdown });

describe('local recall suggestions', () => {
  it('prefers the author’s explicit pair and keeps the whole answer, including conditions', () => {
    const question = 'Where do visitors sign out?';
    const answer = 'At the front desk, except after 18:00. Then use the side desk.';
    for (const markdown of [
      'Q: ' + question + '\nA: ' + answer,
      'Review the log.\n\n**Question:** ' + question + '\r\n\r\n**Answer**: ' + answer,
    ]) expect(suggest(markdown)).toEqual({ question, answer });
  });

  it('retains the source order, spelling, punctuation and numbers of procedures', () => {
    const steps = '1. Count badges.\n2. File today’s count.\n3. Return the log to Tray 12.';
    expect(suggest(steps)).toEqual({ question: 'For “Close reception”, list the 3 steps in order.', answer: steps });
    const list = '1) Label the box.\n2) Seal it.';
    expect(suggest('Before shipping:\n\n' + list)).toEqual({
      question: 'For “Before shipping”, list the 2 steps in order.', answer: list,
    });
  });

  it('distinguishes checklists from unordered supplies and accepts blank lines between Word paragraphs', () => {
    expect(suggest('- [ ] Verify quantity < 4.\r\n- [x] Record the count.')).toEqual({
      question: 'What are the 2 checks listed under “Close reception”?',
      answer: '- [ ] Verify quantity < 4.\n- [x] Record the count.',
    });
    expect(suggest('### Supplies\n\n- Paper\n\n- Labels')).toEqual({
      question: 'What are the 2 items listed under “Supplies”?', answer: '- Paper\n- Labels',
    });
  });

  it('preserves plain text and Word checkboxes', () => {
    for (const answer of ['[ ] File log\n[X] Collect badges', '☐ File log\n☑ Collect badges']) {
      expect(suggest(answer)).toEqual({ question: 'What are the 2 checks listed under “Close reception”?', answer });
    }
  });

  it('asks for named facts and keeps their exact units and labels', () => {
    expect(suggest('**Return bin:** Blue tray by the printer')).toEqual({
      question: 'What is listed for “Return bin”?', answer: 'Blue tray by the printer',
    });
    const facts = 'Cutoff time: 17:30\nWeight limit: 3 kg';
    expect(suggest(facts, 'Mail pickup')).toEqual({
      question: 'For “Mail pickup”, give the values for “Cutoff time” and “Weight limit”.', answer: facts,
    });
  });

  it('leaves authored or unfinished questions alone and never mutates the lesson', () => {
    const lesson = Object.freeze({ title: 'Log', markdown: 'Q: What do you sign?\nA: The log.' });
    const recall = suggestRecall(lesson)!;
    expect(suggestRecall(lesson)).toEqual(recall);
    expect(suggestRecall({ ...lesson, recall })).toBeUndefined();
    expect(suggestRecall({ ...lesson, recall: { question: 'My draft', answer: '' } })).toBeUndefined();
    expect(lesson).not.toHaveProperty('recall');
  });

  it.each([
    '', 'File the log at the front desk.', 'Note: There are two exceptions.', '17:30 is the final pickup.',
    'Q: What do you sign?', 'Question:\nAnswer: Log.', 'Q: Why?\nA: To count.\nOnly on weekdays.',
    'Q: Who?\nA: Staff.\nQ: When?\nA: Monday.', 'Return bin: Red\nReturn bin: Blue',
    '- [ ]\n- [ ] Sort slips.', '- [x] File slips.\n- Tray', '1. A\n3. C', '1. A\n2. B\nExcept on Friday.',
    '- File count\n  - Only on weekdays\n- Return log',
    '- A\n- B\n\nOther supplies:\n- C\n- D', '```text\n- Copy\n- Example\n```', '~~~\nQ: Where?\nA: Here.\n~~~',
    '    - Example\n    - Sample', 'Q: Where?\nA: <script>x</script>', '- [ ] ![file](https://example.invalid)\n- [ ] B',
    'Q: Visit?\nA: [Site](javascript:alert(1))', '- A\n- B\u202e', 'Q: First?\nA: Text\0',
  ])('leaves ambiguous or unsafe material for manual review (%#)', markdown => {
    expect(suggest(markdown)).toBeUndefined();
  });

  it('never truncates a question, answer or long lesson to manufacture a match', () => {
    const max = { question: 'q'.repeat(400), answer: 'a'.repeat(1500) };
    expect(suggest('Q: ' + max.question + '\nA: ' + max.answer)).toEqual(max);
    expect(suggest('Q: ' + max.question + '?\nA: Yes')).toBeUndefined();
    expect(suggest('Q: Why?\nA: ' + max.answer + '.')).toBeUndefined();
    expect(suggest('1. First\n2. ' + max.answer)).toBeUndefined();
    expect(suggest('x'.repeat(200_000) + '\nQ: Q?\nA: A')).toBeUndefined();
  });
});
