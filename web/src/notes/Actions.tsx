import { useRef, useState } from 'react';
import { ArchiveRestore, Download, FileUp } from 'lucide-react';
import { api, loginChanged } from '../lib/api';
import { uuid } from '../lib/utils';
import { useApiResource } from '../lib/useApiResource';
import { errorText, type Fields, type Note } from './model';
import { Link } from 'react-router-dom';
import { toast } from '../components/Toast';

import { Sheet } from '../components/WorkspaceSheet';
import ImportHistory from './ImportHistory';
export { Sheet } from '../components/WorkspaceSheet';

export function ExportNotes({ path, single, folder }: { path: string; single?: boolean; folder?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const download = async () => {
    setBusy(true);
    setError('');
    try {
      const blob = await api.download(path, folder ? { folder } : undefined);
      // Our ZIP writer emits no archive comment. A truncated response must
      // never produce an apparently successful browser download.
      const tail = new DataView(await blob.slice(-22).arrayBuffer());
      if (
        loginChanged() ||
        tail.byteLength !== 22 ||
        tail.getUint32(0) !== 0x504b0506 ||
        tail.getUint16(20) !== 0
      )
        throw Error('Incomplete ZIP');
      const a = document.createElement('a');
      a.download = single ? 'SET-note.zip' : folder ? 'SET-folder.zip' : 'SET-notes.zip';
      a.href = URL.createObjectURL(blob);
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    } catch (error) {
      setError(errorText(error, 'Download interrupted. Check your connection and retry the export.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button type="button" disabled={busy} className="set-nav-link w-full" onClick={download}>
        <Download size={17} />
        {busy ? 'Preparing ZIP…' : single ? 'Download note' : folder ? 'Export folder' : 'Export notes'}
      </button>
      {error && (
        <p role="alert" className="text-sm text-set-err">
          {error}
        </p>
      )}
    </>
  );
}

interface Preview {
  digest: string;
  review: {
    titles: string[];
    tables?: string[];
    attachments: number;
    skipped: string[];
    warnings: string[];
    collisions: string[];
    copies?: string[];
  };
}

export function ImportNotes({
  root,
  folder,
  close,
  complete,
  openNote,
  findNote,
  undone,
  files,
}: {
  root: string;
  folder: string;
  close: () => void;
  complete: (id: string) => void;
  openNote: (id: string) => void;
  findNote: () => void;
  undone: (ids:string[]) => void;
  files: boolean;
}) {
  const [file, choose] = useState<File>();
  const [into, move] = useState(folder);
  const [preview, show] = useState<Preview>();
  const [history, inspect] = useState(false);
  const [collisions, resolve] = useState<'skip'|'copy'>('skip');
  const [pending, setPending] = useState<'review' | 'import'>();
  const busy = !!pending;
  const [error, setError] = useState('');
  const request = useRef('');
  const review = preview?.review;
  const run = async (choice?:'skip'|'copy') => {
    if (!file || busy) return;
    const reviewing = !preview || choice !== undefined;
    setPending(reviewing ? 'review' : 'import');
    setError('');
    try {
      if (reviewing) {
        const policy = choice ?? 'skip';
        const next = await api.upload<Preview>(root + '/import', [file], { folder: into, collisions:policy });
        request.current = uuid();
        resolve(policy);
        show(next);
      } else {
        const result = await api.upload<{ ids: string[] }>(root + '/import', [file], {
          folder: into,
          digest: preview.digest,
          collisions,
          requestId: request.current,
        });
        complete(result.ids[0]);
        toast(
          result.ids.length === 1
            ? 'Imported one private note.'
            : `Imported ${result.ids.length} private notes.`,
          'ok',
        );
      }
    } catch (err) {
      setError(errorText(err, reviewing
        ? 'Couldn’t review the file. Nothing was imported. Try again.'
        : 'Couldn’t confirm the import. Retry with this file.'));
    } finally {
      setPending(undefined);
    }
  };
  const missingFiles = !!review?.attachments && !files;
  if (history) return (
    <ImportHistory
      root={root}
      close={() => inspect(false)}
      openNote={openNote}
      findNote={findNote}
      undone={(ids) => {
        undone(ids);
        toast(ids.length === 1 ? 'Moved one imported note to Trash.' : `Moved ${ids.length} imported notes to Trash.`, 'ok');
      }}
    />
  );
  return (
    <Sheet title="Import private notes" close={close} busy={busy}>
      <form
        className="set-sheet-form"
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        <label>
          Markdown, CSV or ZIP
          <input
            required
            type="file"
            accept=".zip,.md,.markdown,.csv"
            disabled={busy}
            onChange={(e) => {
              choose(e.target.files?.[0]);
              show(undefined);
              setError('');
            }}
          />
        </label>
        {!review && (
          <p className="text-set-dim">
            Import a Markdown vault or a Notion Markdown & CSV export. Tables stay private and include the
            original CSV.
          </p>
        )}
        <label>
          Folder
          <input
            className="set-input"
            disabled={busy}
            placeholder="All notes"
            value={into}
            onChange={(e) => {
              move(e.target.value);
              show(undefined);
              setError('');
            }}
          />
        </label>
        {review && (
          <div aria-live="polite" className="note-review">
            {!!(review.collisions.length || review.copies?.length) && (
              <div className="flex flex-wrap gap-1 mb-3" role="group" aria-label="Matching names">
                <button type="button" className="set-btn" disabled={busy || collisions==='skip'}
                  aria-pressed={collisions==='skip'} onClick={()=>run('skip')}>Skip matches</button>
                <button type="button" className="set-btn" disabled={busy || collisions==='copy'}
                  aria-pressed={collisions==='copy'} onClick={()=>run('copy')}>Keep both</button>
              </div>
            )}
            <p>
              {review.titles.length} {review.titles.length === 1 ? 'note' : 'notes'} and {review.attachments}{' '}
              {review.attachments === 1 ? 'attachment' : 'attachments'} ready to import
            </p>
            {(
              [
                ['Name already in use · skipped', review.collisions],
                ['New names · originals stay in place', review.copies ?? []],
                ['Tables with original CSV files', review.tables ?? []],
                ['Check links and formatting', review.warnings],
                ['Unsupported or unused files · skipped', review.skipped],
                ['Notes to import', review.titles],
              ] as const
            ).map(
              ([name, items], index) =>
                !!items.length && (
                  <details key={name} open={index < 5}>
                    <summary>
                      {name} ({items.length})
                    </summary>
                    <ul>
                      {items.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  </details>
                ),
            )}
          </div>
        )}
        {missingFiles && <p role="alert">You need permission to upload attachments.</p>}
        {error && (
          <p role="alert" className="text-set-err">
            {error}
          </p>
        )}
        <footer>
          {!file && <button type="button" className="set-btn" onClick={()=>inspect(true)}>Recent imports</button>}
          {review && (
            <button type="button" className="set-btn" disabled={busy} onClick={() => show(undefined)}>
              Review again
            </button>
          )}
          <button
            type="submit"
            className="set-btn-primary"
            aria-live="polite"
            disabled={busy || !file || (!!review && !review.titles.length) || missingFiles}
          >
            <FileUp size={16} />{' '}
            {pending === 'review' ? 'Checking…' : pending === 'import' ? 'Importing…' : preview ? 'Import notes' : 'Review files'}
          </button>
        </footer>
      </form>
    </Sheet>
  );
}

export function Organize({
  note,
  folders,
  close,
  change,
}: {
  note: Note;
  folders: string[];
  close: () => void;
  change: (fields: Partial<Fields>) => void;
}) {
  const [folder, move] = useState(note.folder);
  const [tags, update] = useState(note.tags.join(', '));
  const [template, mark] = useState(note.template);
  return (
    <Sheet title="Organize note" close={close}>
      <form
        className="set-sheet-form"
        onSubmit={(e) => {
          e.preventDefault();
          change({
            folder: folder.trim(),
            tags: tags
              .split(',')
              .map((t) => t.trim())
              .filter(Boolean),
            template,
          });
          close();
        }}
      >
        <label>
          Folder
          <input
            autoFocus
            className="set-input"
            value={folder}
            onChange={(e) => move(e.target.value)}
            maxLength={360}
            list="note-folders"
            placeholder="Fieldwork/Orchard"
          />
        </label>
        <datalist id="note-folders">
          {folders.map((f) => (
            <option key={f}>{f}</option>
          ))}
        </datalist>
        <label>
          Tags
          <input
            className="set-input"
            placeholder="Research, observations"
            value={tags}
            onChange={(e) => update(e.target.value)}
          />
        </label>
        <label className="note-check">
          <input type="checkbox" checked={template} onChange={(e) => mark(e.target.checked)} /> Use as a
          template
        </label>
        {note.frontmatter && (
          <details>
            <summary>Original frontmatter</summary>
            <pre>{note.frontmatter}</pre>
          </details>
        )}
        <footer>
          <button className="set-btn-primary" type="submit">
            Apply
          </button>
        </footer>
      </form>
    </Sheet>
  );
}

type Permission = 'none' | 'read' | 'edit';
type Agent = { id: string; name: string; permission: Permission; paused: boolean };
export function AgentAccess({
  path,
  close,
  update,
  canGrant,
  space,
}: {
  path: string;
  close: () => void;
  update: () => void;
  canGrant: boolean;
  space: string;
}) {
  const list = useApiResource<{ agents: Agent[] }>(path);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async (agent: Agent, permission: Permission) => {
    setBusy(true);
    setError('');
    try {
      await api.put(path, { agentId: agent.id, expected: agent.permission, permission });
      list.update((data) => ({
        agents: data.agents.map((a) => (a.id === agent.id ? { ...a, permission } : a)),
      }));
      update();
    } catch (err) {
      setError(errorText(err, 'Couldn’t confirm access. Check the list before retrying.'));
      list.reload();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet title="Agent access" close={close} busy={busy}>
      <div className="set-sheet-form">
        <p>
          Only you can open this note in SET. A connection you allow can receive its text, including links.
          Attachments and other notes stay private.
        </p>
        {list.loading && <p role="status">Checking connections…</p>}
        {list.error && (
          <button className="set-btn" onClick={list.reload}>
            Retry connections
          </button>
        )}
        {list.data?.agents.map((a) => (
          <label key={a.id}>
            <span>
              {a.name} <span className="font-mono text-sm font-normal text-set-dim">{a.id.slice(0, 8)}</span>
              {a.paused && ' · Paused'}
            </span>
            <select
              className="set-input"
              value={a.permission}
              disabled={busy || list.loading || !!list.error}
              onChange={(e) => void save(a, e.target.value as Permission)}
            >
              <option value="none">No access</option>
              <option disabled={!canGrant || a.paused} value="read">
                Read text
              </option>
              <option disabled={!canGrant || a.paused} value="edit">
                Read and edit text
              </option>
            </select>
          </label>
        ))}
        {list.data && !list.data.agents.length && <p>No connections on this account.</p>}
        <Link className="underline" to={`/app/space/${space}/settings?tab=mcp`}>
          Manage connections
        </Link>
        {error && (
          <p role="alert" className="text-set-err">
            {error}
          </p>
        )}
      </div>
    </Sheet>
  );
}

type Version = {
  id: string;
  current: boolean;
  title: string;
  createdAt: string;
  agent: string | null;
  note?: Note;
};
export function History({
  path,
  close,
  restore,
}: {
  path: string;
  close: () => void;
  restore?: (n: Note) => void;
}) {
  const [offset, page] = useState(0);
  const [id, choose] = useState('');
  const versions = useApiResource<{ versions: Version[]; nextOffset: number | null }>(
    path + '?offset=' + offset,
  );
  const selected = useApiResource<{ versions: Version[] }>(id ? path + '?version=' + id : null);
  const v = selected.data?.versions[0];
  return (
    <Sheet title="Note history" close={close}>
      <div className="set-sheet-form">
        {!id &&
          versions.data?.versions.map((row) => (
            <button className="note-history" key={row.id} onClick={() => choose(row.id)}>
              <strong>{row.title}</strong>
              <span>
                {new Date(row.createdAt).toLocaleString()} · {row.agent || 'You'}
                {row.current && ' · Current'}
              </span>
            </button>
          ))}
        {!id && !!offset && (
          <button className="set-btn" onClick={() => page(offset - 50)}>
            Newer versions
          </button>
        )}
        {!id && !!versions.data?.nextOffset && (
          <button className="set-btn" onClick={() => page(offset + 50)}>
            Older versions
          </button>
        )}
        {(versions.loading || (id && selected.loading)) && <p role="status">Loading history…</p>}
        {(selected.error || versions.error) && (
          <button onClick={id ? selected.reload : versions.reload} className="set-btn">
            Retry history
          </button>
        )}
        {v?.note && (
          <>
            <h3 className="font-bold">{v.title}</h3>
            <p>
              {new Date(v.createdAt).toLocaleString()} · {v.agent || 'You'}
            </p>
            <p>{[v.note.folder, ...v.note.tags].filter(Boolean).join(' · ')}</p>
            <pre>{v.note.markdown || 'Empty note'}</pre>
            {!v.current && restore && (
              <button
                className="set-btn-primary"
                onClick={() => {
                  restore(v.note!);
                  close();
                }}
              >
                <ArchiveRestore size={17} /> Restore as new version
              </button>
            )}
          </>
        )}
        {id && (
          <button className="set-btn" onClick={() => choose('')}>
            All versions
          </button>
        )}
      </div>
    </Sheet>
  );
}
