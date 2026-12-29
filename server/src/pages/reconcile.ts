import { isDeepStrictEqual } from 'node:util';

// Each edit may replace a range of whole lines. Treat touching insertions,
// ambiguous repeated lines and overlaps conservatively. This is never used
// for rich blocks, endorsements, training editions or assessment responses.
export function mergeLines(base: string, local: string, remote: string): string | undefined {
  if (local === remote || base === remote) return local;
  if (base === local) return remote;
  const original = base.split('\n');
  const range = (next: string) => {
    const lines = next.split('\n');
    let start = 0,
      tail = 0;
    while (start < Math.min(lines.length, original.length) && lines[start] === original[start]) start++;
    while (
      tail < Math.min(lines.length, original.length) - start &&
      lines[lines.length - 1 - tail] === original[original.length - 1 - tail]
    )
      tail++;
    return { start, end: original.length - tail, insert: lines.slice(start, lines.length - tail) };
  };
  const [first, last] = [range(local), range(remote)].sort((a, b) => a.start - b.start);
  if (
    first.end > last.start ||
    (first.end === last.start && (first.start === first.end || last.start === last.end))
  )
    return;
  // A removed line that matches its neighbour has more than one possible position.
  for (const edit of [first, last]) {
    if (
      edit.end > edit.start &&
      (original[edit.start] === original[edit.end] || original[edit.end - 1] === original[edit.start - 1])
    )
      return;
  }
  return [
    ...original.slice(0, first.start),
    ...first.insert,
    ...original.slice(first.end, last.start),
    ...last.insert,
    ...original.slice(last.end),
  ].join('\n');
}

/** A patch only owns the fields it names. Never turn omission into deletion. */
export function conflictingKeys<T extends object>(base: T, live: T, patch: Partial<T>) {
  return (Object.keys(patch) as (keyof T)[]).filter(
    (key) => !isDeepStrictEqual(base[key], live[key]) && !isDeepStrictEqual(patch[key], live[key]),
  );
}
