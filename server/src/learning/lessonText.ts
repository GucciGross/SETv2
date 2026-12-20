import { marked } from 'marked';

// Keep labels and descriptions in text-only formats. Never ask a player,
// speech engine or model to follow a link or narrate a file identifier.
function labels(s: string) {
  return s
    .replace(/@\[(?:video|audio)\]\([^\n)]*\)/gi, '')
    .replace(/!?\[([^\[\]\n]*)\]\([^\n)]*\)/g, '$1')
    .replace(/\[\[([^|\]\n]+)(?:\|([^\]\n]+))?\]\]/g, (_, target, label) => label || target)
    .replace(/^\s*\[[^\]\n]+\]:\s*\S+.*$/gm, '')
    .replace(/^(\s*[-+*]\s+)\[[ xX]\]\s+/gm, '$1')
    .replace(/\/api\/files\/[0-9a-f-]{36}/gi, '');
}

// Preserve numbered sequences exactly. A table is a set of labelled
// values, never an inferred order or a set of invented answer choices.
export function lessonText(markdown: string) {
  if (!markdown.includes('|')) return labels(markdown);
  return marked
    .lexer(markdown)
    .map((token) => {
      if (token.type !== 'table') return labels(token.raw);
      const headings = token.header.map((c: { text: string }) => labels(c.text).trim());
      return (
        '\n' +
        token.rows
          .map((row: { text: string }[]) =>
            row
              .map((c, i) => {
                const value = labels(c.text).trim();
                return value && [headings[i], value].filter(Boolean).join(' — ');
              })
              .filter(Boolean)
              .join('. '),
          )
          .join('\n') +
        '\n'
      );
    })
    .join('');
}

export function narration(markdown: string) {
  return lessonText(markdown)
    .replace(/^\s*(?:#{1,6}|>|[-+*])\s+/gm, '')
    .replace(/^\s*(?:```|~~~).*$/gm, '')
    .replace(/(?:\*\*|__|==|~~|`)/g, '')
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n')
    .trim();
}
