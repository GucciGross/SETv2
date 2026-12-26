import { lessonText } from '../learning/lessonText.js';

export function plain(text: string) {
  return text.replace(/!?\[([^[\]\n]*)\]\([^)\n]*\)/g, '$1').replace(/^\s*(?:#{1,6}|>|[-+])\s+/, '')
    .replace(/[*`]/g, '').replace(/\s+/g, ' ').trim();
}
export const key = (text: string) => text.toLowerCase().replace(/[.!?]+$/, '').trim();

export function sourceLines(markdown: string | null) {
  const text = markdown ?? '';
  // Exclude an incomplete final line when the database read was bounded.
  const lines = text.split(/\r?\n/);
  if ([...text].length >= 20001) lines.pop();
  let inCode = false;
  return lessonText(lines.join('\n')).split('\n').map(line => {
    if (/^\s*(```|~~~)/.test(line)) { inCode = !inCode; return ''; }
    return inCode || /^\s*(?:\/\/|!?\[.*\]:|@\[|<|[|])/.test(line) ? '' : line;
  });
}

// Share the same word boundaries across Dialog Cards and native Blanks.
// Encoding stays with the destination format.
export function missingWord(text: string) {
  if (text.length < 20 || text.length > 220 || /[<>{}|@]/.test(text)) return;
  const words = Array.from(text.matchAll(/\p{L}[\p{L}\p{M}]+/gu));
  if (words.length < 4) return;
  const candidate = words.slice(1).filter(([w]) =>
    w.length >= 4 && w.length <= 24 && !/^(that|this|then|when|from|into|with|should|before|after|your|their|every|always|never|must|have|will|while|only|which|using|them|until|through|about)$/i.test(w)
    && words.filter(([other]) => key(other) === key(w)).length === 1)
    .sort(([a], [b]) => b.length - a.length)[0];
  if (!candidate) return;
  const start = candidate.index!;
  return { before: text.slice(0, start), word: candidate[0], after: text.slice(start + candidate[0].length) };
}
