// A member can track one complete list. Reject ambiguous fragments instead
// of silently dropping context, caveats, or lines outside the list.
export function replySteps(text: unknown): string[] | undefined {
  if (typeof text !== 'string' || text.length > 2000) return;
  const lines = text.trim().split(/\r?\n/).filter(line => line.trim());
  if (lines.length < 2 || lines.length > 20) return;
  let style: string | undefined;
  const steps: string[] = [];
  for (const line of lines) {
    const match = /^(?:([1-9]\d?)([.)])|([-*•]))[ \t]+(.+)$/.exec(line);
    if (!match) return;
    const [, number, separator, bullet, label] = match;
    if (number && Number(number) !== steps.length + 1) return;
    const current = separator ?? bullet;
    if (style && current !== style) return;
    style = current;
    const step = label.trim().replace(/^\[ \][ \t]+/, '');
    if (!step || /^\[[ xX]\]/.test(step) || !/[\p{L}\p{N}]/u.test(step)) return;
    steps.push(step);
  }
  return steps;
}

// A short saved page may introduce one uninterrupted list and close with a
// warning or exception. Keep both in view. Reject shared checkboxes, nested
// lists, code, images and competing lists rather than inferring structure.
export function pageSteps(markdown: string) {
  if (markdown.length > 3000 || /(?:^|\n)(?:[ \t]+\S|>|\||[\x60~]{3}|.*!\[|.*<\/?[A-Za-z]|.*\[[ xX]\](?:\s|$))/.test(markdown)) return;
  const lines = markdown.split(/\r?\n/);
  const markers = lines.flatMap((line, index) => /^(?:\d+[.)]|[-*•+])[ \t]+/.test(line) ? [index] : []);
  if (markers.length < 2 || markers.length > 20) return;
  const start = markers[0], end = markers[markers.length - 1] + 1;
  const steps = replySteps(lines.slice(start, end).join('\n'));
  if (!steps || steps.length !== markers.length) return;
  return { before: lines.slice(0, start).join('\n').trim(), steps, after: lines.slice(end).join('\n').trim() };
}
