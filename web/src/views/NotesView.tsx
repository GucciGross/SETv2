import { lazy, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { createViewState } from '../lib/useViewState';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeftRight,
  ArrowUpRight,
  BookMarked,
  FileText,
  Folder,
  Hash,
  Import,
  Layers,
  LockKeyhole,
  NotebookTabs,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';
import { HomeCapture } from '../lib/useRecentWork';
import { useApp } from '../stores/app';
import { SurfaceSidebar } from '../components/SurfaceSwitch';
import { ExportNotes, ImportNotes, Sheet } from '../notes/Actions';
import {
  emptyNote,
  indexNotes,
  indexSaved,
  type Access,
  type Entry,
  type Library,
  type Note,
} from '../notes/model';
import Folders from '../notes/Folders';
import { captureLoad } from '../notes/capture';
import { drafts } from '../notes/useNoteSave';
import Meaning from '../notes/Meaning';
import Writer from '../notes/Writer';
import '../notes/notes.css';

const recent = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
type Filter = { folder?: string; tag?: string; templates?: boolean; trash?: boolean };
const useFilter = createViewState<Filter>(() => ({}));
const useSearch = createViewState(() => '');
const titleOf = (f: Filter) =>
  f.trash ? 'Trash' : f.templates ? 'Templates' : f.tag ? '#' + f.tag : f.folder || 'My notes';

function useLibrary(root: string, query: string, trashed: boolean, enabled = true) {
  const [notes, set] = useState<Entry[]>([]);
  const [loading, wait] = useState(true);
  const [error, fail] = useState(false);
  const [refresh, rerun] = useState(0);
  const reload = useCallback(() => rerun((v) => v + 1), []);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    wait(true);
    fail(false);
    if (query) set([]);
    const run = async () => {
      const results = new Map<string, Entry>();
      let offset: number | null = 0;
      try {
        do {
          const batch: Library = await api.post(
            root + '/search',
            { search: query, offset, trashed: trashed ? '1' : '0' },
            signal,
          );
          if (signal.aborted) return;
          for (const item of batch.notes) results.set(item.id, item);
          if (!offset || !batch.nextOffset) set([...results.values()]);
          offset = batch.nextOffset;
        } while (offset != null);
      } catch (e) {
        if (!signal.aborted) {
          if (e instanceof ApiError && [401, 403, 404].includes(e.status)) set([]);
          fail(true);
        }
      } finally {
        if (!signal.aborted) wait(false);
      }
    };
    const timer = setTimeout(run, query ? 170 : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [root, query, trashed, refresh, enabled]);
  function confirm(note: Note) {
    // An in-flight page can no longer be combined safely with earlier
    // offsets if a row has just moved. Only restart an incomplete index.
    if (loading || error) reload();
    else set((previous) => indexSaved(previous, note));
  }
  return { notes, loading, error, reload, confirm };
}

function NoteList({ items, open }: { items: Entry[]; open: (id: string) => void }) {
  return (
    <ul className="note-list">
      {items.map((n) => (
        <li key={n.id}>
          <button onClick={() => open(n.id)}>
            <span>
              <strong>{n.title}</strong>
              {n.preview && (
                <span className="note-snippet">
                  {n.preview
                    .replace(/(^|\n)#+ |!\[[^\]]*\]\([^)]+\)/g, ' ')
                    .replace(/\[\[(?:[^\]|]+\|)?([^\]]+)\]\]/g, '$1')
                    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')}
                </span>
              )}
              {(n.folder || n.tags.length > 0) && (
                <span className="note-meta">
                  {n.folder && (
                    <span>
                      <Folder size={13} />
                      {n.folder}
                    </span>
                  )}
                  {n.tags.slice(0, 3).map((t) => (
                    <span key={t}>#{t}</span>
                  ))}
                </span>
              )}
            </span>
            <time dateTime={n.updatedAt} title={new Date(n.updatedAt).toLocaleString()}>
              {recent.format(new Date(n.updatedAt))}
            </time>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Find({
  root,
  close,
  open,
  all,
}: {
  root: string;
  all: Entry[];
  close: () => void;
  open: (id: string) => void;
}) {
  const [term, search] = useState('');
  const query = term.trim();
  const searchResults = useLibrary(root, query, false, !!query);
  const { notes, loading, error, reload } = query
    ? searchResults
    : { notes: all.slice(0, 12), loading: false, error: false, reload: searchResults.reload };
  return (
    <Sheet title="Find a private note" close={close}>
      <div
        className="set-sheet-form"
        onKeyDown={(e) => {
          if (!['ArrowDown', 'ArrowUp'].includes(e.key) || e.nativeEvent.isComposing) return;
          const controls = Array.from(
            e.currentTarget.querySelectorAll<HTMLElement>('input, .note-list button'),
          );
          const position = controls.indexOf(e.target as HTMLElement);
          if (position < 0) return;
          e.preventDefault();
          controls[
            Math.max(0, Math.min(controls.length - 1, position + (e.key === 'ArrowDown' ? 1 : -1)))
          ].focus();
        }}
      >
        <input
          autoFocus
          aria-label="Search private notes"
          className="set-input"
          value={term}
          maxLength={200}
          placeholder="Search titles, text and tags"
          onChange={(e) => search(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
            // Closing a modal restores focus synchronously. Do not send the
            // same Enter to whichever button was focused before search.
            e.preventDefault();
            if (!loading && !error && notes[0]) open(notes[0].id);
          }}
        />
        {loading ? (
          <p role="status">Searching…</p>
        ) : error ? (
          <button className="set-btn" onClick={reload}>
            Retry search
          </button>
        ) : !notes.length ? (
          <p>No text matches.</p>
        ) : (
          <NoteList items={notes} open={open} />
        )}
        {term.trim().length >= 2 && (
          <Meaning
            root={root}
            term={term.trim()}
            all={all}
            exclude={notes}
            render={(items) => <NoteList items={items} open={open} />}
          />
        )}
      </div>
    </Sheet>
  );
}

const SyncedNotes = lazy(() =>
  import('../components/MemoryLinks').then((module) => ({ default: module.SyncedNotes })),
);

function Notes({ user, space, access }: { user: string; space: string; access: Access }) {
  const { noteId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const root = '/spaces/' + space + '/notes';
  const path = '/app/space/' + space + '/notes';
  const [filter, select] = useFilter(space);
  const [dialog, show] = useState<'find' | 'import' | 'sync'>();
  const [term, search] = useSearch(space);
  const fresh = noteId === 'new';
  const library = useLibrary(root, '', false);
  const fromSearch = !!term.trim() || !!filter.trash;
  const matches = useLibrary(root, term.trim(), !!filter.trash, fromSearch && !noteId);
  const { error, loading } = fromSearch ? matches : library;
  const notes = library.notes;
  const graph = useMemo(() => indexNotes(notes), [notes]);
  const folders = useMemo(
    () =>
      Array.from(
        new Set(
          notes.flatMap((n) =>
            n.folder ? n.folder.split('/').map((_, i, a) => a.slice(0, i + 1).join('/')) : [],
          ),
        ),
      ).sort((a, b) => a.localeCompare(b)),
    [notes],
  );
  const tags = useMemo(() => [...new Set(notes.flatMap((n) => n.tags))].sort(), [notes]);
  const filterNotes = (collection: Entry[]) =>
    collection
      .filter((n) => !filter.templates || n.template)
      .filter((n) => !filter.tag || n.tags.includes(filter.tag))
      .filter((n) => !filter.folder || n.folder === filter.folder || n.folder.startsWith(filter.folder + '/'));
  const filtered = filterNotes(fromSearch ? matches.notes : notes);
  const open = (id: string) => {
    show(undefined);
    navigate(path + '/' + id);
  };
  const pick = (f: Filter) => {
    select(f);
    search('');
    if (noteId) navigate(path);
  };
  const reload = useCallback(() => {
    library.reload();
    matches.reload();
  }, [library.reload, matches.reload]);
  // Coalesce committed changes. A save in this tab normally already updated
  // the index by the time its echo arrives. Other devices need only one row.
  const live = useRef({ library, fromSearch });
  live.current = { library, fromSearch };
  useEffect(() => {
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const changes = new Map<string, string>();
    async function refresh() {
      timer = undefined;
      const { library, fromSearch } = live.current;
      const pending = [...changes].filter(
        ([id, revision]) => !id || !library.notes.some((n) => n.id === id && n.baseId === revision),
      );
      changes.clear();
      if (!pending.length) return;
      if (pending.length > 1 || !pending[0][0] || fromSearch || library.error) return reload();
      try {
        const { note } = await api.get<{ note: Note }>(root + '/' + pending[0][0], abort.signal);
        if (!abort.signal.aborted) live.current.library.confirm(note);
      } catch {
        if (!abort.signal.aborted) reload();
      }
    }
    const changed = (event: Event) => {
      const message = (event as CustomEvent).detail;
      const id = message?.noteId;
      changes.set(typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id) ? id : '', message?.baseId);
      timer ??= setTimeout(refresh, 180);
    };
    window.addEventListener('set:private-notes-changed', changed);
    return () => {
      abort.abort();
      clearTimeout(timer);
      window.removeEventListener('set:private-notes-changed', changed);
    };
  }, [root, reload]);
  const [start, setStart] = useState<Note>();
  useEffect(() => {
    if (!fresh) setStart(undefined);
  }, [fresh]);
  const create = (template?: Note) => {
    if (!access.write) return;
    setStart(template);
    navigate(path + '/new');
  };
  useEffect(() => {
    const find = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !document.querySelector('dialog[open]')) {
        e.preventDefault();
        show('find');
      }
    };
    const capture = () => {
      if (access.write && !document.querySelector('dialog[open]')) create();
    };
    window.addEventListener('keydown', find);
    window.addEventListener('set:new-note', capture);
    window.addEventListener('focus', reload);
    window.addEventListener('online', reload);
    return () => {
      window.removeEventListener('keydown', find);
      window.removeEventListener('set:new-note', capture);
      window.removeEventListener('focus', reload);
      window.removeEventListener('online', reload);
    };
  }, [access.write, path, reload]);
  useEffect(() => {
    const el = document.querySelector('[data-scroll-root]');
    if (el) el.scrollTop = 0;
  }, [location.key]);
  const pending = !noteId && access.write ? drafts(user, space) : [];
  const selected = useApiResource<{ note: Note }>(
    noteId && !fresh && /^[0-9a-f-]{36}$/.test(noteId) ? root + '/' + noteId : null,
  );
  // Keep the editor mounted through the first confirmed save and URL change.
  const created = useRef<{ key: string; note: Note }>();
  const justCreated =
    noteId && created.current?.note.id === noteId && created.current.key === location.state?.writer;
  const target = useContext(HomeCapture)?.target;
  const result = target && noteId && !fresh && !justCreated
    ? captureLoad(noteId, target.baseId, selected)
    : undefined;
  useEffect(() => {
    if (result === 'loaded' || result === 'failed') target?.finish(result);
  }, [target, result]);
  const existing = selected.data?.note;
  const initial = fresh ? emptyNote() : justCreated ? created.current!.note
    : existing?.id === noteId && (!result || result === 'loaded') ? existing : undefined;
  const editorKey = fresh ? location.key : justCreated ? created.current!.key : noteId;
  const current = notes.find((n) => n.id === noteId);
  const go = (n: Note, leaving = false) => {
    library.confirm(n);
    if (leaving) return;
    if (n.archived) {
      select({ trash: true });
      navigate(path, { replace: true });
    } else if (fresh) {
      created.current = { key: location.key, note: n };
      navigate(path + '/' + n.id, { replace: true, state: { writer: location.key } });
    } else if (filter.trash) select({});
  };
  return (
    <>
      <SurfaceSidebar>
        <nav className="note-nav" aria-label="Private notes">
          {access.write && noteId && (
            <button className="set-btn-primary" onClick={() => create()}>
              <Plus size={16} /> New note
            </button>
          )}
          <button className="set-nav-link" onClick={() => show('find')}>
            <Search size={17} /> Find a note <kbd>Ctrl K</kbd>
          </button>
          <button
            className="set-nav-link"
            aria-current={(!noteId && !Object.keys(filter).length) || undefined}
            onClick={() => pick({})}
          >
            <NotebookTabs size={17} /> All notes
          </button>
          <Link className="set-nav-link" to={'/app/space/' + space + '/memory'}>
            <BookMarked size={17} /> Memory
          </Link>
          {notes.some((n) => n.template) && (
            <button
              className="set-nav-link"
              aria-current={(!noteId && filter.templates) || undefined}
              onClick={() => pick({ templates: true })}
            >
              <Layers size={17} /> Templates
            </button>
          )}
          {!!folders.length && (
            <details open>
              <summary>Folders</summary>
              <Folders
                space={space}
                folders={folders}
                current={noteId ? current?.folder : filter.folder}
                select={(folder) => pick({ folder })}
              />
            </details>
          )}
          {!!notes.length && (
            <details open>
              <summary>Recent</summary>
              {notes.slice(0, 7).map((n) => (
                <Link
                  className="set-nav-link"
                  key={n.id}
                  title={n.title}
                  to={path + '/' + n.id}
                  aria-current={n.id === noteId ? 'page' : undefined}
                >
                  <FileText size={16} />
                  <span className="truncate">{n.title}</span>
                </Link>
              ))}
            </details>
          )}
          {!!tags.length && (
            <details>
              <summary>Tags</summary>
              {tags.map((tag) => (
                <button
                  key={tag}
                  className="set-nav-link"
                  aria-current={(!noteId && filter.tag === tag) || undefined}
                  onClick={() => pick({ tag })}
                >
                  <Hash size={16} />
                  <span className="truncate">{tag}</span>
                </button>
              ))}
            </details>
          )}
          <hr />
          <button className="set-nav-link" aria-haspopup="dialog" onClick={() => show('sync')}>
            <ArrowLeftRight size={17} aria-hidden /> Synced notes
          </button>
          {access.imports && (
            <button className="set-nav-link" onClick={() => show('import')}>
              <Import size={17} /> Import
            </button>
          )}
          {access.download && notes.length > 0 && (
            <ExportNotes path={root + '/export'} folder={filter.folder} />
          )}
          <button
            className="set-nav-link"
            onClick={() => pick({ trash: true })}
            aria-current={(!noteId && filter.trash) || undefined}
          >
            <Trash2 size={17} /> Trash
          </button>
        </nav>
      </SurfaceSidebar>
      {!noteId ? (
        <div className="set-view note-home">
          <div className="note-heading">
            <h1 className="set-display">{titleOf(filter)}</h1>
            {access.write && !filter.trash && (
              <button className="set-btn-primary" onClick={() => create()}>
                <Plus size={17} /> New note
              </button>
            )}
          </div>
          {!filter.trash && (
            <p className="note-privacy">
              <LockKeyhole size={14} /> Private to you and the connections you choose
            </p>
          )}
          {!!pending.length && (
            <div className="note-notice">
              <span>Unsent drafts on this device</span>
              {pending.map((d) => (
                <button key={d.key} onClick={() => open(d.value.id || 'new')}>
                  {d.value.changes.title || notes.find((n) => n.id === d.value.id)?.title || 'Untitled'}{' '}
                  <ArrowUpRight size={14} />
                </button>
              ))}
            </div>
          )}
          {(notes.length > 0 || filter.trash || term) && (
            <div className="note-search">
              <Search size={17} aria-hidden />
              <input
                type="text"
                value={term}
                maxLength={200}
                placeholder="Search your notes"
                aria-label="Search your notes"
                onChange={(e) => search(e.target.value)}
              />
              {term && (
                <button className="set-btn-ghost" aria-label="Clear search" onClick={() => search('')}>
                  <X size={16} />
                </button>
              )}
            </div>
          )}
          {error && (
            <p role="alert">
              Couldn’t refresh your notes.{' '}
              <button className="underline" onClick={reload}>
                Retry
              </button>
            </p>
          )}
          {loading && !filtered.length ? (
            <p role="status" className="py-8 text-set-dim">
              Opening notes…
            </p>
          ) : filtered.length ? (
            <NoteList items={filtered} open={open} />
          ) : !error && term.trim() ? (
            <p className="text-set-dim mt-5">No text matches.</p>
          ) : (
            !error && (
              <div className="note-empty">
                <h2>{filter.trash ? 'Trash is empty' : notes.length ? 'No notes here yet' : 'No notes yet'}</h2>
                {!term && !filter.trash && !notes.length && !access.write && (
                  <p>Ask a workspace owner for draft permission to write notes here.</p>
                )}
                {!term && !filter.trash && access.imports && (
                  <button className="set-btn" onClick={() => show('import')}>
                    <Import size={16} /> Import notes
                  </button>
                )}
              </div>
            )
          )}
          {!filter.trash && term.trim().length >= 2 && (
            <Meaning
              root={root}
              term={term.trim()}
              all={filterNotes(notes)}
              exclude={filtered}
              render={(items) => <NoteList items={items} open={open} />}
            />
          )}
        </div>
      ) : initial && !(fresh && !access.write) ? (
        <Writer
          key={editorKey}
          user={user}
          space={space}
          initial={initial}
          current={current}
          notes={notes}
          access={access}
          graph={graph}
          folders={folders}
          open={open}
          complete={!library.loading && !library.error}
          start={fresh ? start : undefined}
          folder={fresh ? filter.folder : undefined}
          tag={fresh ? filter.tag : undefined}
          onSaved={go}
          onAccess={reload}
          create={create}
          back={() => navigate(path)}
          find={() => show('find')}
        />
      ) : (
        <div className="set-view">
          {selected.loading ? (
            <p role="status">Opening note…</p>
          ) : (
            <>
              <p role="alert">
                {result === 'failed'
                  ? 'Couldn’t open the saved version. Your shortcut is still on Home.'
                  : 'This note is unavailable. Check your connection and access.'}
              </p>
              <button className="set-btn" onClick={selected.reload}>
                Retry
              </button>
              {result === 'failed' && (
                <Link className="set-btn-ghost" to={'/app/space/' + space}>Home</Link>
              )}
              <Link className="set-btn-ghost" to={path}>
                All notes
              </Link>
            </>
          )}
        </div>
      )}
      {dialog === 'sync' && (
        <Suspense fallback={<p role="status">Opening synced notes…</p>}>
          <SyncedNotes
            spaceId={space}
            account={user}
            initial={null}
            canEdit={access.memoryLinks}
            close={() => show(undefined)}
          />
        </Suspense>
      )}
      {dialog === 'find' && <Find root={root} all={notes} close={() => show(undefined)} open={open} />}
      {dialog === 'import' && (
        <ImportNotes
          root={root}
          files={access.files}
          folder={filter.folder ?? ''}
          close={() => show(undefined)}
          openNote={open}
          findNote={() => show('find')}
          complete={(id) => {
            reload();
            open(id);
          }}
          undone={ids=>{
            show(undefined);
            reload();
            if (noteId && ids.includes(noteId)) pick({ trash:true });
          }}
        />
      )}
    </>
  );
}

export default function NotesView() {
  const { spaceId } = useParams();
  const user = useApp((s) => s.user?.id);
  const space = useApp((s) => s.spaces.find((s) => s.id === spaceId));
  const current = useApp((s) => s.currentSpaceId);
  if (!user || !space || current !== space.id) return null;
  const can = (grant: string) =>
    space.role === 'owner' || space.role === 'editor' || !!space.permissions?.includes(grant);
  return (
    <Notes
      key={user + space.id}
      user={user}
      space={space.id}
      access={{
        write: can('drafts'),
        pages: can('pages'),
        imports: can('drafts') && can('imports'),
        download: can('export'),
        files: can('files'),
        agents: can('mcpUse'),
        memoryLinks: can('memoryLinks'),
      }}
    />
  );
}
