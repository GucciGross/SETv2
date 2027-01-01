export type ImportRecord = {
  batchId: string;
  createdAt: string;
  title: string;
  folder: string;
  count: number;
  undone: boolean;
};

const text = (value: unknown) => typeof value === 'string' && value.trim() ? value : '';
const validId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value);
export const noteCount = (n: number) => n + (n === 1 ? ' note' : ' notes');

// A calendar date has no time zone. Keep it on the recorded day, even west of UTC.
function recordedDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}(?:T(?:[01]\d|2[0-3]):\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d))?$/.test(value))
    return;
  const day = value.slice(0, 10);
  if (!Number.isFinite(Date.parse(value)) || new Date(day).toISOString().slice(0, 10) !== day) return;
  return { value, label: value.replace('T', ' ').replace('Z', ' UTC') };
}

// The list records the first note's original path, not the archive name or a current note ID.
export function describeImport(record: ImportRecord) {
  const title = text(record?.title);
  const folder = text(record?.folder);
  let firstNote = 'First note unknown';
  if (folder && title) firstNote = folder + '/' + title;
  else if (folder) firstNote = folder + ' · Title unknown';
  else if (title) firstNote = record.folder === '' ? title : title + ' · Folder unknown';
  const count = record?.count;
  return {
    id: record?.undone === false && validId(record.batchId) ? record.batchId : undefined,
    firstNote,
    date: recordedDate(text(record?.createdAt)),
    count: Number.isSafeInteger(count) && count >= 0 ? count : undefined,
    status: record?.undone === true ? 'Undo recorded'
      : record?.undone === false ? 'No undo recorded' : 'Undo status unknown',
  };
}

export const noteStatuses = {
  ready: 'Unchanged',
  edited: 'Edited',
  in_use: 'In use',
  trashed: 'In Trash',
  unknown: 'Status unknown',
};
export type Status = keyof typeof noteStatuses;
export type ImportReview = { digest: string; notes: { id: string; name: string; status: string }[] };
export type ReviewNote = { name: string; openId?: string };
export type GroupedNotes = Record<Status, ReviewNote[]>;

export function groupNotes(review: ImportReview, count: number | undefined) {
  const grouped: GroupedNotes = { ready: [], edited: [], in_use: [], trashed: [], unknown: [] };
  const byId = new Map<string, ReviewNote>();
  let complete = review.notes.length === count && /^[0-9a-f]{64}$/.test(text(review.digest));
  for (const note of review.notes) {
    const status = typeof note?.status === 'string' && Object.hasOwn(noteStatuses, note.status)
      ? note.status as Status : 'unknown';
    const row: ReviewNote = { name: text(note?.name) };
    grouped[status].push(row);
    const id = note?.id;
    // Conflicting rows cannot identify which note the user intended to open.
    const previous = byId.get(id);
    if (previous) previous.openId = undefined;
    if (previous || !validId(id) || !row.name || status === 'unknown') complete = false;
    else if (status !== 'trashed') row.openId = id;
    byId.set(id, row);
  }
  return { grouped, complete };
}
