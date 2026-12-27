import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { DraftLessonBody, sharedPageBody } from './TrainingPreview';

it('renders native import formatting without activating links, external media, or private files', () => {
  const url = 'https://example.invalid/';
  const src = '/api/files/40000000-0000-4000-8000-000000000001';
  const lesson = { title: 'Desk', markdown: 'Plain projection', content: { type: 'doc', content: [
    { type: 'paragraph', content: [
      { type: 'text', text: 'Check the log', marks: [{ type: 'underline' }, { type: 'link', attrs: { href: url } }] },
      { type: 'text', text: '<script>unsafe()</script>' },
    ] },
    { type: 'image', attrs: { src } },
    { type: 'audio', attrs: { src: url } },
    { type: 'video', attrs: { src: 'data:text/html,invalid' } },
    { type: 'youtube', attrs: { src: url } },
  ] } };
  const html = renderToStaticMarkup(<DraftLessonBody lesson={lesson} />);
  expect(html).toContain('<u>Check the log</u>');
  expect(html).toContain('&lt;script&gt;');
  expect(html).not.toMatch(/<(?:script|img|audio|video|a|iframe)\b|href=|src=|api\/files|example\.invalid/);
});

it('keeps edited Markdown previews inert while displaying formatting', () => {
  const lesson = {
    title: 'Guide',
    markdown: '**Read** [instructions](https://example.invalid)\n\n![Badge](/api/files/private)\n\n@[video](https://example.invalid)',
  };
  const html = renderToStaticMarkup(<DraftLessonBody lesson={lesson} />);
  expect(html).toContain('<strong>Read</strong>');
  expect(html).not.toMatch(/<(?:img|video|a|iframe)\b|href=|src=/);
});

it('renders shared Markdown as text and links without loading other workspace records', () => {
  const body = sharedPageBody('## Plan\n\nSee [[Stock|the list]] and [notes](https://example.test).\n\n- [x] Fold\n\n![Sheet](/api/files/40000000-0000-4000-8000-000000000001)');
  const html = renderToStaticMarkup(<article>{body}</article>);
  expect(html).toContain('<h2>Plan</h2>');
  expect(html).toContain('the list');
  expect(html).toContain('href="https://example.test"');
  expect(html).toContain('type="checkbox"');
  expect(html).not.toMatch(/\[\[|api\/files|<img/);
});
