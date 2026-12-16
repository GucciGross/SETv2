import { expect, it } from 'vitest';
import { formatDraft } from './draftFormatting';

it('wraps only the selected text and preserves caret offsets for a second press', () => {
  const source = '📚 Check the cart.';
  for (const kind of ['bold', 'italic'] as const) {
    const selection = { from: 3, to: 8 };
    const out = formatDraft(source, selection, kind);
    expect(out.text).toBe(kind === 'bold' ? '📚 **Check** the cart.' : '📚 _Check_ the cart.');
    expect(formatDraft(out.text, out.selection, kind)).toEqual({ text: source, selection });
    const cursor = formatDraft('', { from: 0, to: 0 }, kind);
    expect(formatDraft(cursor.text, cursor.selection, kind).text).toBe('');
  }
});

it('formats whole lines, excludes the next line and leaves blank lines intact', () => {
  const source = 'Title\nEast\n\nWest\nOther';
  const out = formatDraft(source, { from: 6, to: 17 }, 'list');
  expect(out.text).toBe('Title\n- East\n\n- West\nOther');
  expect(formatDraft(out.text, out.selection, 'list').text).toBe(source);
  expect(formatDraft(source, { from: 2, to: 2 }, 'heading').selection).toEqual({ from: 5, to: 5 });
  expect(formatDraft('\nTwo', { from: 0, to: 0 }, 'list').text).toBe('- \nTwo');
  expect(formatDraft('> One\nTwo', { from: 0, to: 9 }, 'quote').text).toBe('> One\n> Two');
  expect(formatDraft('**yes**', { from: 0, to: 7 }, 'bold').text).toBe('yes');
});
