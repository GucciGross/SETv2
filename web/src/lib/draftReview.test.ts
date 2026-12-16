import { describe, expect, it } from 'vitest';
import { addSources, appendSources, reviewResult, startReview } from './draftReview';
import { getSelectionText, insertMarkdown, pauseEditorBridge, registerEditor } from './editorBridge';
import type { Proposal, Source } from './pageDrafts';

const first: Source = { kind: 'page', id: 'a', title: 'Opening', text: 'Check the cart.', warnings: [] };
const second: Source = { kind: 'paste', id: 'b', title: 'Closing', text: 'Leave the key.', warnings: [] };
const empty = { ...first, id: 'c', text: '' };
const draft = { title: 'Desk duties', text: 'Desk opens at noon.', sources: [first, empty, second] };
const suggestion: Proposal = {
  sections: [
    { heading: 'First', text: 'Check the cart.', citations: [{ source: 0, quote: first.text }] },
    { heading: 'Last', text: 'Leave the key.', citations: [{ source: 1, quote: second.text }] },
  ],
  conflicts: [{ question: 'When?', choices: [{ text: 'Noon.', source: 1, quote: 'Noon.' }] }],
};

describe('private draft review', () => {
  it('rejects a whole invalid batch without changing the original sources', () => {
    const sources = [first];
    expect(() => addSources(sources, [second, first])).toThrow(/already/);
    expect(() => addSources(sources, [{ ...second, text: 'x'.repeat(60_000) }])).toThrow(/60,000/);
    expect(() => addSources(sources, Array(12).fill(second))).toThrow(/12/);
    expect(sources).toEqual([first]);
  });

  it('appends only the supplied nonempty texts with headings and never truncates', () => {
    expect(appendSources(first.text, [empty, second])).toBe('Check the cart.\n\n## Closing\n\nLeave the key.');
    expect(() => appendSources('x'.repeat(100_000), [second])).toThrow(/100,000/);
  });

  it('tracks cited sources across blank inputs and requires an explicit conflict decision', () => {
    const session = startReview(suggestion, 'combine', draft, 0, draft.text.length);
    expect(session.sources).toEqual([first, second]);
    session.accepted = [true, false];
    expect(reviewResult(session, draft.text).problem).toContain('decision');
    session.choices = [-1];
    expect(reviewResult(session, draft.text)).toEqual({ text: '## First\n\nCheck the cart.', problem: '', omitted: [second] });
    session.choices = [0];
    expect(reviewResult(session, draft.text)).toEqual({ text: '## First\n\nCheck the cart.\n\nNoon.', problem: '', omitted: [] });
    expect(draft.text).toBe('Desk opens at noon.');
  });

  it('replaces just the selected range and blocks stale or rejected rewrites', () => {
    const rewrite = startReview({ sections: [{ heading: '', text: 'closes', citations: [] }], conflicts: [] },
      'rewrite', draft, 5, 10);
    rewrite.accepted = [false];
    expect(reviewResult(rewrite, draft.text).problem).toContain('Nothing accepted');
    rewrite.accepted = [true];
    expect(reviewResult(rewrite, draft.text).text).toBe('Desk closes at noon.');
    expect(reviewResult(rewrite, 'New text').problem).toContain('changed');
  });

  it('suspends Guide reads and writes while a private review is open', () => {
    const resume = pauseEditorBridge();
    registerEditor({} as Parameters<typeof registerEditor>[0]);
    try {
      expect(getSelectionText()).toBe('');
      expect(insertMarkdown('New content')).toBe(false);
    } finally {
      registerEditor(null);
      resume();
    }
  });
});
