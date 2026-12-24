import { useState, useEffect } from 'react';
import ResourceRules from './ResourceRules';
import RevisionComparison from './RevisionComparison';
import { api } from '../lib/api';

type Collection = { id: string; name: string; can_create: boolean; can_edit: boolean };
type Note = { id: string; title: string; revision: number; markdown: string };
type Role = { id: string; name: string; can_create: boolean; can_edit: boolean };
type Grant = { kind: string; principal: string; role_id: string };

export default function Collections({ spaceId, owner }: { spaceId: string; owner: boolean }) {
  const url = '/spaces/' + spaceId + '/collections';
  const [list, update] = useState<Collection[]>([]),
    [selected, choose] = useState(''),
    [name, setName] = useState(''),
    [error, fail] = useState('');
  const current = list.find((c) => c.id === selected);
  const load = async () => update((await api.get(url)).collections ?? []); // a response without the list must not blank the page
  useEffect(() => {
    load().catch(() => fail('Cannot load collections.'));
  }, [url]);
  if (!owner && !list.length && !error) return null;
  return (
    <details className="set-card mb-5 p-4">
      <summary className="cursor-pointer font-semibold">Restricted collections · {list.length}</summary>
      <p className="my-3 text-sm text-set-dim">
        These notes are separate from workspace pages. Owners have access. Other people and agents need an
        assigned role.
      </p>
      <div className="flex flex-wrap gap-2">
        {list.map((c) => (
          <button
            className={c === current ? 'set-btn-primary' : 'set-btn'}
            key={c.id}
            onClick={() => choose(c.id)}
          >
            {c.name}
          </button>
        ))}
      </div>
      {owner && (
        <form
          className="my-3 flex flex-wrap gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              const r = await api.post(url, { name });
              await load();
              choose(r.id);
              setName('');
              fail('');
            } catch {
              fail('Could not create collection.');
            }
          }}
        >
          <input
            required
            className="set-input min-w-0 flex-1"
            placeholder="Collection name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button className="set-btn">Create collection</button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      {current && (
        <CollectionPanel
          key={current.id}
          c={current}
          url={url + '/' + current.id}
          spaceId={spaceId}
          owner={owner}
        />
      )}
    </details>
  );
}

function CollectionPanel({
  c,
  url,
  spaceId,
  owner,
}: {
  c: Collection;
  url: string;
  spaceId: string;
  owner: boolean;
}) {
  const [notes, setNotes] = useState<Note[]>([]),
    [note, edit] = useState<Note>(),
    [message, status] = useState('');
  const [roles, setRoles] = useState<Role[]>([]),
    [grants, setGrants] = useState<Grant[]>([]);
  const [members, setMembers] = useState<{ id: string; name: string; kind: string }[]>([]);
  const [search, setSearch] = useState(''),
    [offset, skip] = useState(0),
    [refresh, changed] = useState(0);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    const run = async () => {
      const data = await api.get(url + '/notes?offset=' + offset + '&search=' + encodeURIComponent(search));
      if (live) setNotes(data.notes);
      if (!owner) return;
      const [a, m, b] = await Promise.all([
        api.get(url + '/access'),
        api.get('/spaces/' + spaceId + '/members'),
        api.get('/spaces/' + spaceId + '/mcp/agents'),
      ]);
      if (live) {
        setRoles(a.roles);
        setGrants(a.grants);
        setMembers([
          ...m.members.filter((x: any) => x.role !== 'owner').map((x: any) => ({ ...x, kind: 'user' })),
          ...b.agents.filter((x: any) => !x.revoked_at).map((x: any) => ({
            id: x.id,
            kind: 'agent',
            name: (x.label || x.client_name) + ' via ' + x.sponsor + ' · ' + x.id.slice(0,8),
          })),
        ]);
      }
    };
    run().catch(() => {
      if (live) status('Cannot load collection. Check access.');
    });
    return () => {
      live = false;
    };
  }, [url, owner, spaceId, refresh, offset, search]);
  async function send(path: string, body: unknown) {
    setBusy(true);
    status('');
    try {
      const r = await api.post(url + path, body);
      changed((v) => v + 1);
      status('Saved.');
      return r;
    } catch (e: any) {
      status(e.message || 'Could not save.');
    } finally {
      setBusy(false);
    }
  }
  const writable = note?.revision ? c.can_edit : c.can_create;
  return (
    <section className="mt-4 space-y-3 border-t border-set-border pt-4">
      {owner && (
        <details>
          <summary className="cursor-pointer">Roles and access</summary>
          <p className="my-2 text-sm text-set-dim">
            All roles can read. Reusing a role name changes permissions for everyone with that role. Workspace
            viewers stay read-only. Agents also need sponsor access.
          </p>
          {roles.map((r) => (
            <p key={r.id}>
              {r.name} · Read{r.can_create ? ' · Create' : ''}
              {r.can_edit ? ' · Edit' : ''}
            </p>
          ))}
          <form
            className="my-3 flex flex-wrap items-center gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              void send('/roles', { name: f.get('name'), create: f.has('create'), edit: f.has('edit') });
            }}
          >
            <input className="set-input" name="name" placeholder="Role name" required />
            <label>
              <input type="checkbox" name="create" /> Create
            </label>
            <label>
              <input type="checkbox" name="edit" /> Edit
            </label>
            <button className="set-btn" disabled={busy}>
              Save role
            </button>
          </form>
          {members.map((m) => (
            <label key={m.kind + m.id} className="flex flex-wrap justify-between gap-2 py-1">
              {m.name}
              <select
                className="set-input"
                disabled={busy}
                value={grants.find((g) => g.principal === m.id && g.kind === m.kind)?.role_id ?? ''}
                onChange={(e) =>
                  send('/grants', { kind: m.kind, principal: m.id, roleId: e.target.value || null })
                }
              >
                <option value="">No access</option>
                {roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </details>
      )}
      {owner && <ResourceRules url={url} id={c.id} />}
      {message && (
        <p role="status" className="text-sm">
          {message}
        </p>
      )}
      {note ? (
        <form
          className="space-y-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const { id, title, markdown, revision } = note;
            const r = await send('/notes', { id, title, markdown, revision });
            if (r) edit({ ...note, revision: r.revision });
          }}
        >
          <input
            className="set-input w-full"
            required
            readOnly={!writable || busy}
            placeholder="Title"
            value={note.title}
            onChange={(e) => edit({ ...note, title: e.target.value })}
          />
          <textarea
            className="set-input min-h-52 w-full"
            readOnly={!writable || busy}
            placeholder="Markdown"
            value={note.markdown}
            onChange={(e) => edit({ ...note, markdown: e.target.value })}
          />
          {note.revision > 1 && (
            <History
              key={note.id + note.revision}
              url={url}
              note={note}
              restore={
                writable && !busy
                  ? (older) => edit({ ...note, title: older.title, markdown: older.markdown })
                  : undefined
              }
            />
          )}
          {writable && (
            <button disabled={busy} className="set-btn-primary">
              Save note
            </button>
          )}{' '}
          <button type="button" disabled={busy} className="set-btn" onClick={() => edit(undefined)}>
            Close
          </button>
        </form>
      ) : (
        <>
          <input
            className="set-input w-full"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              skip(0);
            }}
            placeholder="Search collection"
          />
          {notes.map((n) => (
            <button
              key={n.id}
              className="block w-full border-b border-set-border py-3 text-left"
              onClick={async () => {
                try {
                  edit((await api.get(url + '/notes/' + n.id)).note);
                } catch {
                  status('Note unavailable.');
                }
              }}
            >
              {n.title} · Revision {n.revision}
            </button>
          ))}
          {offset > 0 && (
            <button className="set-btn" onClick={() => skip(offset - 100)}>
              Previous
            </button>
          )}
          {notes.length === 100 && (
            <button className="set-btn" onClick={() => skip(offset + 100)}>
              Next
            </button>
          )}
          {c.can_create && (
            <button
              className="set-btn"
              onClick={() => edit({ id: crypto.randomUUID(), title: '', markdown: '', revision: 0 })}
            >
              New restricted note
            </button>
          )}
        </>
      )}
    </section>
  );
}

function History({ url, note, restore }: { url: string; note: Note; restore?: (old: Note) => void }) {
  const [revision, choose] = useState(note.revision - 1);
  const [older, setOlder] = useState<Note & { updated_at: string; agent_id?: string }>();
  const [open, toggle] = useState(false);
  const [error, fail] = useState(false);
  useEffect(() => {
    let live = true;
    setOlder(undefined);
    fail(false);
    if (open)
      api
        .get(url + '/notes/' + note.id + '?revision=' + revision)
        .then((r) => {
          if (live) setOlder(r.note);
        })
        .catch(() => {
          if (live) fail(true);
        });
    return () => {
      live = false;
    };
  }, [open, url, note.id, revision]);
  return (
    <details onToggle={(e) => toggle(e.currentTarget.open)} className="py-2">
      <summary className="cursor-pointer">Compare revisions</summary>
      <div className="my-3 flex flex-wrap gap-2 items-center">
        <button
          type="button"
          className="set-btn"
          disabled={revision <= 1}
          onClick={() => choose(revision - 1)}
        >
          Older
        </button>
        <span>
          Revision {revision} of {note.revision}
        </span>
        <button
          type="button"
          className="set-btn"
          disabled={revision >= note.revision}
          onClick={() => choose(revision + 1)}
        >
          Newer
        </button>
      </div>
      {error ? (
        <p role="alert">Unable to read revision.</p>
      ) : older?.revision === revision ? (
        <>
          <p className="text-sm">
            {older.agent_id ? 'Agent' : 'Member'} · {new Date(older.updated_at).toLocaleString()} · Compared
            with your draft
          </p>
          <RevisionComparison
            before={older.title + '\n' + older.markdown}
            after={note.title + '\n' + note.markdown}
          />
          {restore && (
            <button type="button" className="set-btn" onClick={() => restore(older)}>
              Use this version in draft
            </button>
          )}
        </>
      ) : (
        <p>Loading…</p>
      )}
    </details>
  );
}
