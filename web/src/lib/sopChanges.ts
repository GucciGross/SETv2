import type { Lesson } from './trainingImport';

const body = (lesson: Lesson) => lesson.markdown.replace(/\r\n?/g, '\n').replace(/\n$/, '');
const title = (lesson: Lesson) => lesson.title.trim().toLowerCase();

// Ordinary documents don't carry the editor's separate notes or recall fields.
// Compare those only when supplied. Never carry a stale answer into new text.
function sameExtras(current: Lesson, incoming: Lesson) {
  return (incoming.note === undefined || incoming.note.trim() === (current.note ?? '').trim())
    && (!incoming.recall || (incoming.recall.question.trim() === current.recall?.question.trim()
      && incoming.recall.answer.trim() === current.recall?.answer.trim()));
}

/** Match once per occurrence. Reserve exact matches before pairing changed
 * lessons, so inserting a duplicate heading can't shift every later lesson. */
export function compareLessons(current: Lesson[], incoming: Lesson[]) {
  const original = current.map(body), replacement = incoming.map(body);
  const unmatched = new Set(current.keys());
  const previous = new Map<number, number>();
  function pair(matches: (i: number, j: number) => boolean) {
    incoming.forEach((_, i) => {
      if (previous.has(i)) return;
      for (const j of unmatched) {
        if (!matches(i, j)) continue;
        previous.set(i, j);
        unmatched.delete(j);
        break;
      }
    });
  }
  const sameTitle = (i: number, j: number) => title(incoming[i]) === title(current[j]);
  const sameText = (i: number, j: number) => replacement[i] === original[j];
  const unchanged = (i: number, j: number) => incoming[i].title.trim() === current[j].title.trim()
    && sameText(i, j) && sameExtras(current[j], incoming[i]);
  pair(unchanged);
  pair((i, j) => sameTitle(i, j) && sameText(i, j));
  pair(sameTitle);
  pair(sameText);

  const lessons = incoming.map((lesson, index) => {
    const from = previous.get(index);
    // Only crossing another matched step changes the order. A new introduction
    // or a removed step on its own doesn't make the entire course a refresher.
    const reordered = from !== undefined && Array.from(previous).some(([i, j]) =>
      (i < index && j > from) || (i > index && j < from));
    const kind = from === undefined ? 'new' : reordered || !unchanged(index, from) ? 'changed' : 'unchanged';
    return { lesson, index, from, reordered, kind };
  });
  return { lessons, removed: [...unmatched] };
}

export function refresherTitle(title: string, existing: string[]) {
  const used = new Set(existing.map(value => value.trim().toLowerCase()));
  const base = title.trim().replace(/ \(refresher(?: \d+)?\)$/i, '');
  for (let i = 1; ; i++) {
    const suffix = i === 1 ? ' (refresher)' : ' (refresher ' + i + ')';
    const name = base.slice(0, 160 - suffix.length).replace(/[\uD800-\uDBFF]$/, '').trimEnd() + suffix;
    if (!used.has(name.toLowerCase())) return name;
  }
}

// Bound the work to one pass over the lesson, even for a long single paragraph.
// Show enough context to locate the edit without scrolling through the preamble.
export function changedPassage(before: string, after: string) {
  const a = Array.from(before), b = Array.from(after);
  const min = Math.min(a.length, b.length);
  let left = 0, right = 0;
  while (left < min && a[left] === b[left]) left++;
  while (right < min - left && a[a.length - right - 1] === b[b.length - right - 1]) right++;
  return {
    lead: (left > 90 ? '…' : '') + a.slice(Math.max(0, left - 90), left).join(''),
    before: a.slice(left, a.length - right).join(''),
    after: b.slice(left, b.length - right).join(''),
    tail: a.slice(a.length - right, a.length - right + 90).join('') + (right > 90 ? '…' : ''),
  };
}
