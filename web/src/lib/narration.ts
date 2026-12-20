// Browser voices can silently stop during a long utterance. Split on
// paragraphs, sentences and spaces, preserving long words and Unicode.
export function speechParts(text: string, limit = 180) {
  const parts: string[] = [];
  for (const paragraph of text.split(/\n+/)) {
    const words = paragraph.trim().split(/\s+/);
    let part = '';
    for (const word of words) {
      if (part && (part.length + word.length + 1 > limit || (part.length > limit / 2 && /[.!?。]$/.test(part)))) {
        parts.push(part);
        part = '';
      }
      if (word.length > limit) {
        for (const char of word) {
          if (part.length + char.length > limit) {
            parts.push(part);
            part = '';
          }
          part += char;
        }
      } else part += (part ? ' ' : '') + word;
    }
    if (part) parts.push(part);
  }
  return parts;
}
