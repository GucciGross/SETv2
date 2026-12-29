import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import { LockKeyhole, NotebookPen, Plus } from 'lucide-react';
import { Sheet } from '../components/WorkspaceSheet';
import { useMutation, useOperation } from '../lib/operation';
import { useApp } from '../stores/app';

type Item = { space: string; kind: 'page' | 'issue' | 'canvas' | 'activity'; id: string; title: string };
type Results = { notes: { title: string; id: string }[]; nextOffset: number | null };

function PrivateList({ space, kind, id, title, close }: Item & { close: () => void }) {
  const [offset, page] = useState(0);
  const [name, type] = useState('');
  const [adding, add] = useState(false);
  const navigate = useNavigate();
  const list = useOperation<Results>(space, 'find_private_notes', { linkedTo: { kind, id }, offset });
  const mutation = useMutation<{ noteId: string }>(space);
  const path = '/app/space/' + space + '/notes/';
  const create = async () => {
    if (!name.trim() || mutation.busy) return;
    const label =
      title
        .replace(/[\[\]|\x00-\x1f\x7f]/g, ' ')
        .trim()
        .slice(0, 180) || kind;
    const result = await mutation.send('create_private_note', {
      title: name.trim(),
      markdown: '[[' + kind + ':' + id + '|' + label + ']]',
    });
    if (result) {
      close();
      navigate(path + result.noteId);
    }
  };
  return (
    <Sheet title="My linked notes" close={close} busy={mutation.busy}>
      <div className="set-sheet-form">
        <div className="flex gap-2 items-start text-set-dim">
          <LockKeyhole className="shrink-0 mt-1" size={15} aria-hidden />
          <p>
            Private notes linked to{' '}
            <strong className="font-medium text-set-text">{title || 'this item'}</strong>
          </p>
        </div>
        {list.error ? (
          <div role="alert">
            Couldn’t load your notes.{' '}
            <button type="button" className="set-btn" onClick={list.reload}>
              Retry
            </button>
          </div>
        ) : list.loading ? (
          <p role="status">Finding notes…</p>
        ) : !!list.data?.notes.length ? (
          <ul className="divide-y divide-set-border">
            {list.data.notes.map((n) => (
              <li key={n.id}>
                <Link
                  className="flex min-h-11 items-center gap-2 py-2 hover:text-set-accent"
                  to={path + n.id}
                  onClick={close}
                >
                  <NotebookPen size={16} aria-hidden className="shrink-0" />
                  {n.title}
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p>No notes linked yet.</p>
        )}
        {(offset > 0 || list.data?.nextOffset != null) && (
          <div className="flex gap-2">
            {offset > 0 && (
              <button className="set-btn" onClick={() => page(offset - 50)}>
                Previous
              </button>
            )}
            {list.data?.nextOffset != null && (
              <button className="set-btn" onClick={() => page(offset + 50)}>
                Next
              </button>
            )}
          </div>
        )}
        {adding || (list.data && !list.data.notes.length && !offset) ? (
          <form
            className="set-sheet-form"
            onSubmit={(e) => {
              e.preventDefault();
              void create();
            }}
          >
            <label>
              New note title
              <input
                className="set-input"
                required
                maxLength={180}
                autoFocus={adding}
                value={name}
                disabled={mutation.busy}
                onChange={(e) => type(e.target.value)}
              />
            </label>
            {mutation.error && <p role="alert">{mutation.error}</p>}
            <footer>
              <button className="set-btn-primary" disabled={mutation.busy || !name.trim()}>
                {mutation.busy ? 'Creating…' : 'Create and open'}
              </button>
            </footer>
          </form>
        ) : (
          <button className="set-btn" onClick={() => add(true)}>
            <Plus size={16} aria-hidden />
            New linked note
          </button>
        )}
      </div>
    </Sheet>
  );
}

// No private query or titles in the shared surface until the member asks.
// The link lives only in their note. The shared target is never edited.
export function LinkedNotes(props: Item) {
  const [open, show] = useState<string>();
  const user = useApp((s) => s.user?.id);
  const member = useApp((s) => s.spaces.find((m) => m.id === props.space && m.id === s.currentSpaceId));
  if (!user || !member || (member.role === 'viewer' && !member.permissions?.includes('drafts'))) return null;
  const key = user + props.space + props.kind + props.id;
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        className="set-btn-ghost min-h-11 inline-flex items-center justify-center gap-2 text-sm"
        onClick={() => show(key)}
      >
        <LockKeyhole size={15} aria-hidden /> My linked notes
      </button>
      {open === key &&
        createPortal(<PrivateList key={key} {...props} close={() => show(undefined)} />, document.body)}
    </>
  );
}
