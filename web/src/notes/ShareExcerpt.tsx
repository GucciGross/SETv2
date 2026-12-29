import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, BookMarked, FileText } from 'lucide-react';
import { Sheet } from '../components/WorkspaceSheet';
import Passage from '../components/Passage';
import { api, ApiError } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';
import { uuid } from '../lib/utils';
import { useApp } from '../stores/app';
import type { Note } from './model';

type Receipt = { pageId: string; pageRevision: string; requestId: string };
type Origin = Omit<Receipt, 'requestId'> & {
  title: string | null;
  noteRevision: string;
  status: 'current' | 'changed' | 'unavailable';
  start: number;
  characters: number;
  createdAt: string;
};
type Results = { excerpts: Origin[]; nextOffset: number | null };
const endpoint = (space: string, note: Note) => `/spaces/${space}/notes/${note.id}/excerpts`;

export function SourcePages({ space, note }: { space: string; note: Note }) {
  const [offset, page] = useState(0);
  const { data, loading, error, reload } = useApiResource<Results>(
    endpoint(space, note) + '?offset=' + offset,
  );
  if (error)
    return (
      <p role="alert">
        Couldn’t check shared passages. <button onClick={reload}>Retry</button>
      </p>
    );
  if (loading) return <p role="status">Checking shared passages…</p>;
  if (!data?.excerpts.length && !offset) return null;
  return (
    <>
      <h3>Passages shared as pages</h3>
      {data?.excerpts.map((p) =>
        p.status === 'unavailable' ? (
          <p key={p.pageId}>Page unavailable</p>
        ) : (
          <Link key={p.pageId} to={`/app/space/${space}/page/${p.pageId}`}>
            <FileText size={16} aria-hidden />
            <span>
              {p.title}
              <small className="block text-set-dim">
                {new Date(p.createdAt).toLocaleDateString()} · Revision {p.noteRevision.slice(0, 8)}
                {p.noteRevision !== note.baseId && ' · Note changed'}
                {p.status === 'changed' && ' · Page changed'}
              </small>
            </span>
          </Link>
        ),
      )}
      {offset > 0 && <button onClick={() => page(offset - 20)}>Newer passages</button>}
      {data?.nextOffset != null && <button onClick={() => page(data.nextOffset!)}>Older passages</button>}
    </>
  );
}

export function ShareExcerpt({
  space,
  note,
  user,
  close,
}: {
  space: string;
  note: Note;
  user: string;
  close: () => void;
}) {
  const workspace = useApp((s) => s.spaces.find((w) => w.id === space));
  const [passage, select] = useState('');
  const [title, name] = useState('');
  const [receipt, done] = useState<Receipt>();
  const [error, report] = useState('');
  const [busy, wait] = useState(false);
  const pending = useRef(false);
  const retry = useRef<string>();
  const base = '/app/space/' + space;
  const same = () => useApp.getState().currentSpaceId === space && useApp.getState().user?.id === user;
  async function share() {
    if (!same() || !title.trim() || !passage || pending.current) return;
    pending.current = true;
    report('');
    wait(true);
    const requestId = (retry.current ??= uuid());
    try {
      const result = await api.post<Receipt>(endpoint(space, note), {
        title: title.trim(),
        passage,
        baseId: note.baseId,
        requestId,
      });
      if (!result.pageRevision || result.requestId !== requestId) throw Error();
      if (!same()) return;
      done(result);
      void useApp.getState().refreshPages(space);
    } catch (e) {
      if (e instanceof ApiError && e.status < 500) {
        retry.current = undefined;
        report(e.message);
      } else report('Couldn’t confirm the page. Retry with the same title and passage.');
    } finally {
      pending.current = false;
      wait(false);
    }
  }
  const reset = () => {
    report('');
    retry.current = undefined;
  };
  return (
    <Sheet title={receipt ? 'Workspace page created' : 'Share a passage'} busy={busy} close={close}>
      {receipt ? (
        <div className="set-sheet-form">
          <p role="status">
            Everyone in {workspace?.name} can read “{title.trim()}”. Access to your original note hasn’t
            changed.
          </p>
          <footer>
            <Link className="set-btn" to={base + '/page/' + receipt.pageId}>
              <ArrowUpRight size={16} aria-hidden />
              Open page
            </Link>
            {workspace?.role !== 'viewer' && (
              <Link
                className="set-btn-primary"
                to={base + '/memory'}
                state={{ sourceKind: 'page', sourceId: receipt.pageId }}
              >
                <BookMarked size={16} aria-hidden />
                Save to memory
              </Link>
            )}
          </footer>
        </div>
      ) : (
        <fieldset disabled={busy} className="note-excerpt set-sheet-form min-w-0">
          <Passage
            doc={note}
            value={passage}
            change={(value) => {
              reset();
              select(value);
            }}
          />
          {passage && (
            <label>
              Workspace page title
              <input
                className="set-input"
                maxLength={180}
                value={title}
                onChange={(e) => {
                  reset();
                  name(e.target.value);
                }}
              />
            </label>
          )}
          <p className="text-sm">
            Everyone in <strong>{workspace?.name}</strong> can read the new title and selected text. This
            won’t give anyone new access to your note.
          </p>
          {error && (
            <p className="text-set-err" role="alert">
              {error}
            </p>
          )}
          <footer>
            <button className="set-btn" onClick={close}>
              Cancel
            </button>
            <button
              type="button"
              className="set-btn-primary"
              disabled={busy || !title.trim() || !passage}
              onClick={share}
            >
              {busy ? 'Creating…' : retry.current ? 'Retry' : 'Create workspace page'}
            </button>
          </footer>
        </fieldset>
      )}
    </Sheet>
  );
}
