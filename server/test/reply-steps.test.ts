import assert from 'node:assert/strict';
import { test } from 'node:test';
import { replySteps } from '../src/operations/reply-steps.js';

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
