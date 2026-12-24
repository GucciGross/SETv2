// Keep long imports responsive without losing text, breaking a surrogate pair
// or forcing a DOM node per line. Extraction can yield one unbroken string.
const limit = 24000;
export function readingSections(text: string) {
  const parts: string[] = [];
  let start = 0;
  while (start + limit < text.length) {
    const end = start + limit;
    const chunk = text.slice(start, end);
    let split = chunk.lastIndexOf('\n\n') + 2;
    if (split < limit / 2) split = Math.max(chunk.lastIndexOf('\n'), chunk.lastIndexOf(' ')) + 1;
    if (split < limit / 2) split = limit;
    if (/[\uD800-\uDBFF]/.test(chunk[split - 1])) split--;
    parts.push(chunk.slice(0, split));
    start += split;
  }
  if (start < text.length) parts.push(text.slice(start));
  return parts;
}
