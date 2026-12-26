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
