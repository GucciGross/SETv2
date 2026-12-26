import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pageSteps, replySteps } from '../src/operations/reply-steps.js';

test('private checklists keep complete steps in original order and treat links as text', () => {
  assert.deepEqual(replySteps('1. Turn on the scanner.\r\n\r\n2. Wait for two beeps.'), ['Turn on the scanner.', 'Wait for two beeps.']);
  assert.deepEqual(replySteps('1) 按按钮\n2) 等待提示音'), ['按按钮', '等待提示音']);
  assert.deepEqual(replySteps('- [ ] Read <b>notes</b>\n- [ ] See https://example.invalid'), ['Read <b>notes</b>', 'See https://example.invalid']);
  assert.deepEqual(replySteps('* Check\n* Check'), ['Check', 'Check']);
  assert.deepEqual(replySteps('• Gare\n• Café'), ['Gare', 'Café']);
  assert.equal(replySteps('- item\n'.repeat(20))?.length, 20);
});

test('a missing step, warning outside the list or mixed format keeps the original reply intact', () => {
  for (const text of [null, '1. First', 'Before starting\n1. First\n2. Next', '1. First\n2. Next\nOnly when ready.',
    '1. A\n3. B', '- A\n  - B', '- A\n* B', '- [x] Done\n- [ ] Open', '1) A\n2. B',
    '1. First\n2. ---', '- [ ]\n- Tip', '- A\n'.repeat(21), '- A\n- ' + 'a'.repeat(2000)]) {
    assert.equal(replySteps(text), undefined);
  }
});

test('one ordinary page list keeps all text before and after the steps', () => {
  const content = 'End at the desk.\n\n## Stops\n\n- The desk\n- The lift\n\nIf closed, turn around.';
  assert.deepEqual(pageSteps(content), { before: 'End at the desk.\n\n## Stops', steps: ['The desk','The lift'],
    after: 'If closed, turn around.' });
  assert.deepEqual(pageSteps('## 開店\r\n1. 開く\r\n\r\n2. 確認する')?.steps, ['開く', '確認する']);
  for (const invalid of ['1. A\n2. B\n  - Child', '1. A\n2. B\n\nWarning\n- Extra', '1. A\n3. C',
    '- [ ] Shared\n- [ ] Shared', '- [x] Done\n- Other', '~~~md\n- A\n- B\n~~~',
    '<table>\n- A\n- B', '![Do not enter](map.png)\n- A\n- B', '- A\nNote\n- B',
    '- First\n- Second\n' + 'a'.repeat(3000)]) assert.equal(pageSteps(invalid), undefined);
});
