import { guides } from './helpContent';

function normalize(text: string) {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

// Only bundled headings become routes. A query or URL parameter can select
// an existing block, but never supplies Markdown or a destination URL.
export const helpSections = guides.map(({ id, title, md }) => {
  const blocks = md.trim().split(/^### /m).map((block, i) => {
    const [first, ...rest] = block.trim().split('\n');
    const heading = i ? first.replaceAll('`', '') : '';
    const topic = normalize(heading).replaceAll(' ', '-');
    const body = (i ? rest.join('\n') : block).trim();
    return {
      heading, topic, body,
      to: '?section=' + id + (topic ? '&topic=' + topic : ''),
      keywords: normalize([title, id, heading, body].join(' ')),
    };
  });
  return { id, title, to: '?section=' + id, blocks: blocks.filter(b => b.heading || b.body) };
});

export function searchHelp(input: string) {
  const query = normalize(input);
  const sections = helpSections.map(s => ({ label: s.title, parent: '', to: s.to }));
  if (!input.trim()) return sections;
  if (!query) return [];
  const exact = helpSections.some(section => section.blocks.some(b => b.keywords.includes(query)));
  const terms = exact ? [query] : query.split(' ');
  const matches = (text: string) => terms.every(term => text.includes(term));
  const titles = sections.filter(s => matches(normalize(s.label)));
  const topics = helpSections.flatMap(section =>
    section.blocks.filter(b => matches(b.keywords)).map(b => ({
      label: b.heading || section.title, parent: b.heading ? section.title : '', to: b.to,
    }))
  );
  const results = topics.filter(t => !titles.some(s => s.to === t.to));
  const byTitle = (t: typeof results[number]) => matches(normalize(t.label));
  return [...titles, ...results.filter(byTitle), ...results.filter(t => !byTitle(t))];
}
