import { expect, it } from 'vitest';
import { assistantStarters, replyExample, welcome } from './assistant';
import { defaultStyle, editDraft, lookOf, startDraft, starterLooks } from './botLooks';

it('uses the mounted view, never a title or query, to suggest safe starting points', () => {
  const practice = { ...defaultStyle, teaching: 'practice' } as const;
  for (const view of ['page', 'notebook']) {
    const starters = assistantStarters('/app/space/example/' + view + '/untrusted-id', practice);
    expect(starters[0].title).toBe('Summarize this ' + view);
    expect(starters[1].message).toContain('wait for my answer');
    expect(JSON.stringify(starters)).not.toContain('untrusted-id');
  }
  expect(assistantStarters('/app/space/example/settings', practice)[0].title).toBe('Explain connections');
  expect(assistantStarters('/app/space/example/tasks')[0].title).toBe('Plan my next step');
  expect(assistantStarters('/app/space/example')[3].message).toBeNull();
});

it('keeps preferred answers through changes of costume, reset, and undo without exporting preferences', () => {
  const style = { tone: 'coach', length: 'detailed', teaching: 'example' } as const;
  const dressed = editDraft(startDraft({ ...starterLooks[0], assistant: style }), { edit: starterLooks[1] });
  expect(dressed.present.assistant).toEqual(style);
  expect(lookOf(dressed.present)).not.toHaveProperty('assistant');
  const reset = editDraft(dressed, { edit: { assistant: defaultStyle } });
  expect(editDraft(reset, 'undo').present.assistant).toEqual(style);
  expect(replyExample(style)).toContain('For example');
  expect(welcome[style.tone]).toContain('together');
});
