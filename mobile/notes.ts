import { randomUUID } from 'expo-crypto';
import { keepPrivateDraft, personalSession } from './offline';
import { request, type Session, type Space } from './session';

export type Entry = {
  id: string;
  title: string;
  preview: string;
  folder: string;
  delegated: boolean;
  targets?: string[];
};
export type NotePage = { notes: Entry[]; nextOffset: number | null };
type Body = { title: string; markdown: string };
type Base = Body & { id: string; baseId: string };
export type SavedNote = Base & { content: object | null; archived: boolean };
export type PrivateDraft = Body & {
  localId: string;
  user: string;
  origin: string;
  space: string;
  base?: Base;
  delegated?: boolean;
  attempt?: string;
};

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

function root(session: Session, space: Space) {
  if (!personalSession(session) || !uuid.test(space.id)) throw Error('Open your workspace again.');
  return '/spaces/' + space.id + '/notes';
}

export function draftFor(session: Session, space: Space, note?: SavedNote, delegated = false): PrivateDraft {
  root(session, space);
  if (space.role === 'viewer' || note?.content || note?.archived) throw Error('Read only.');
  const title = note?.title ?? '',
    markdown = note?.markdown ?? '';
  return {
    user: session.userId!,
    origin: session.origin,
    space: space.id,
    localId: randomUUID(),
    title,
    markdown,
    ...(note && { delegated, base: { id: note.id, baseId: note.baseId, title, markdown } }),
  };
}

function validateNote(note: SavedNote, id?: string) {
  if (
    !note ||
    !uuid.test(note.id) ||
    !uuid.test(note.baseId) ||
    (id && note.id !== id) ||
    typeof note.title !== 'string' ||
    typeof note.markdown !== 'string' ||
    note.archived !== false ||
    (note.content !== null && (!note.content || typeof note.content !== 'object'))
  )
    throw Error('Reopen this note.');
  return note;
}

// No page cache, external media or query string for private material.
export async function findNotes(session: Session, space: Space, search: string, offset = 0): Promise<NotePage> {
  const data = await request(session, root(session, space) + '/search', { search, offset, trashed: '0' });
  if (
    !personalSession(session) ||
    !Array.isArray(data?.notes) ||
    data.notes.some(
      (n: Entry) =>
        !n ||
        !uuid.test(n.id) ||
        typeof n.title !== 'string' ||
        typeof n.folder !== 'string' ||
        typeof n.preview !== 'string' ||
        typeof n.delegated !== 'boolean',
    ) ||
    (data.nextOffset !== null && (!Number.isSafeInteger(data.nextOffset) || data.nextOffset <= offset))
  )
    throw Error('Reopen Notes.');
  return data;
}

export async function openNote(session: Session, space: Space, id: string): Promise<SavedNote> {
  if (!uuid.test(id)) throw Error('Invalid note.');
  const data = await request(session, root(session, space) + '/' + id);
  if (!personalSession(session)) throw Error('Session closed.');
  return validateNote(data?.note, id);
}

export function dirty(draft: PrivateDraft) {
  return draft.title !== (draft.base?.title ?? '') || draft.markdown !== (draft.base?.markdown ?? '');
}

// Once dispatch starts, persist and freeze the exact command. A retry must
// never create a second note or silently use a newer base.
export function prepareNote(draft: PrivateDraft): PrivateDraft {
  if (draft.attempt) return draft;
  const title = draft.title.trim();
  if (
    !title ||
    title.length > 180 ||
    draft.markdown.length > 200000 ||
    /[\u0000-\u001f\u007f]/.test(title) ||
    !dirty({ ...draft, title })
  )
    throw Error('Check the title and text.');
  return { ...draft, title, attempt: randomUUID() };
}

export async function savePrivateNote(session: Session, space: Space, draft: PrivateDraft) {
  const path = root(session, space);
  const { base, attempt: requestId, title, markdown } = draft;
  if (
    space.role === 'viewer' ||
    !requestId ||
    !uuid.test(requestId) ||
    draft.user !== session.userId ||
    draft.space !== space.id ||
    draft.origin !== session.origin ||
    !uuid.test(draft.localId) ||
    (base && (!uuid.test(base.id) || !uuid.test(base.baseId)))
  )
    throw Error('Review this draft.');
  await keepPrivateDraft(session, space.id, draft.localId, draft);
  if (!personalSession(session)) throw Error('Session closed.');
  const data = base
    ? await request(
        session,
        path + '/' + base.id,
        {
          requestId,
          baseId: base.baseId,
          changes: {
            ...(title !== base.title && { title }),
            ...(markdown !== base.markdown && { markdown }),
          },
        },
        'PATCH',
      )
    : await request(session, path, { requestId, title, markdown });
  if (!personalSession(session)) throw Error('Session closed.');
  const saved = validateNote(data?.note, base?.id);
  await keepPrivateDraft(session, space.id, draft.localId);
  return saved;
}
