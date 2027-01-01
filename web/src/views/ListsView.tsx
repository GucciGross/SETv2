import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { PullToRefresh } from '../components/PullToRefresh';
import { StartPageDraft } from '../components/PageDraftReview';
import MediaIndex from '../components/MediaIndex';
import Collections from '../components/Collections';
import MemoryLinks from '../components/MemoryLinks';
import { toast } from '../components/Toast';
import { useLongPress } from '../lib/useLongPress';
import { haptic } from '../lib/haptic';
import { Link, useParams, useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import PageActionsSheet from '../components/PageActionsSheet';
import PageTrash from '../components/PageTrash';
import WorkspaceDialog from '../components/WorkspaceDialog';
import ListFilter from '../components/ListFilter';
import { databaseAccess, starterColumns } from '../lib/database';
import { useNotebookCatalog } from '../lib/notebookCatalog';
import { useNewPage } from '../lib/useNewPage';
import { createViewState } from '../lib/useViewState';
import { useApp, type PageMeta } from '../stores/app';
import { ChevronDown, MoreHorizontal, Database, FileText, GitBranch, Plus, Upload } from 'lucide-react';

/** Import a graphify codebase-graph vault as a page tree that mirrors the repo. */
function CodeGraphModal({ canEdit, onClose }: { canEdit: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const loadSpaces = useApp((s) => s.loadSpaces);
  const [name, setName] = useState('');
  const [createSpace, setCreateSpace] = useState(true);
  const newSpace = !canEdit || createSpace;
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<File | null>(null);

  const [error, setError] = useState('');
  const pick = (f: File | null) => {
    setError('');
    setFile(f);
    if (f && !name.trim()) setName(f.name.replace(/\.zip$/i, '').replace(/[-_]+/g, ' ').trim());
  };

  const run = async () => {
    if (!file || busy) return;
    setBusy(true);
    setError('');
    try {
      const current = useApp.getState().currentSpaceId;
      const res = await api.upload(`/spaces/${current}/import-codegraph`, [file], {
        name: name.trim() || 'Codebase graph',
        newSpace: newSpace ? '1' : '0',
      });
      toast(`Imported ${res.pages} notes across ${res.directories} directories`, 'ok');
      if (newSpace) await loadSpaces();
      onClose();
      navigate(`/app/space/${res.spaceId}`);
    } catch {
      setError('Couldn’t confirm the import. Check your workspaces before trying again.');
      setBusy(false);
    }
  };

  return (
    <WorkspaceDialog title="Import codebase graph" close={onClose} busy={busy}>
      <p className="text-sm leading-relaxed text-set-dim">Choose a ZIP of the Obsidian vault exported by graphify. SET turns each note into a page and keeps the links between them.</p>
      <details className="my-2 text-sm">
        <summary className="cursor-pointer py-2 font-medium">Prepare the ZIP</summary>
        <pre className="set-mono overflow-x-auto rounded-lg bg-set-panel2 p-3 text-xs">{`uv tool install graphifyy
graphify extract <repo> --code-only
graphify export obsidian --dir vault
zip -r vault.zip vault`}</pre>
      </details>
      <label className="mb-3 block text-sm font-medium">Graph name
        <input className="set-input mt-1 min-h-11" placeholder="Codebase graph" disabled={busy}
          value={name} maxLength={120} onChange={e => setName(e.target.value)} />
      </label>
      {canEdit ? (
        <label className="mb-3 flex min-h-11 cursor-pointer items-center gap-2 text-sm">
          <input type="checkbox" checked={newSpace} disabled={busy} onChange={e => setCreateSpace(e.target.checked)} />
          Create a new workspace for it
        </label>
      ) : <p className="mb-4 text-sm text-set-dim">The graph will open in a new workspace.</p>}
      <label className="set-btn mb-4 flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 focus-within:ring-2 focus-within:ring-set-accent">
        <Upload size={15} aria-hidden className="shrink-0" />
        <span className="min-w-0 break-all">{file ? file.name : 'Choose vault ZIP'}</span>
        <input type="file" className="sr-only" aria-label="Choose vault ZIP" accept=".zip" disabled={busy} onChange={e => pick(e.target.files?.[0] ?? null)} />
      </label>
      {error && <p role="alert" className="mb-3 text-sm text-set-err">{error}</p>}
      <div className="flex justify-end gap-2">
        <button className="set-btn-ghost min-h-11" disabled={busy} onClick={onClose}>Cancel</button>
        <button className="set-btn-primary min-h-11" disabled={!file || busy} onClick={run}>
          {busy ? 'Importing…' : 'Import'}
        </button>
      </div>
    </WorkspaceDialog>
  );
}

// Keep only the list position and criteria in this member's session. Rebuild
// the results from the workspace's authorized page list on every return.
const usePageFilter = createViewState(() => '');
const usePageOrder = createViewState(() => 'recent');
const usePagePosition = createViewState(() => ({ id: '' }));

export function PagesList() {
  const { spaceId } = useParams();
  const user = useApp(s => s.currentSpaceId === spaceId && s.user?.id);
  return spaceId && user ? <Pages key={user + spaceId} spaceId={spaceId} /> : null;
}

function Pages({ spaceId }: { spaceId: string }) {
  const space = useApp(s => s.spaces.find(item => item.id === spaceId));
  const pages = useApp(s => s.pages);
  const ready = useApp(s => s.pagesReady);
  const error = useApp(s => s.pageListError);
  const refresh = useApp(s => s.refreshPages);
  const { creating, newPage } = useNewPage(spaceId);
  const canEdit = space?.role === 'owner' || space?.role === 'editor';
  const granted = (permission: string) => canEdit || !!space?.permissions?.includes(permission);
  const access = { pages: granted('pages'), share: granted('share'), trash: granted('trash') };
  const [tools, setTools] = useState(false);
  const [importing, setImporting] = useState(false);
  const [codegraphOpen, setCodegraphOpen] = useState(false);
  const [actionId, setActionId] = useState('');
  const [filter, setFilter] = usePageFilter(spaceId);
  const [order, setOrder] = usePageOrder(spaceId);
  const [position] = usePagePosition(spaceId);
  const previous = useRef<HTMLAnchorElement>(null);

  const query = filter.trim().toLocaleLowerCase();
  const titles = useMemo(() => new Map(pages.map(p => [p.id, p.title])), [pages]);
  const sorted = useMemo(() => {
    const terms = query.split(/\s+/);
    const matches = pages.filter(p => {
      if (!query) return true;
      const text = [p.title || 'Untitled', p.parent_id && titles.get(p.parent_id)].join(' ').toLocaleLowerCase();
      return terms.every(term => text.includes(term));
    });
    return matches.sort(order === 'title'
      ? (a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' })
      : (a, b) => (b.updated_at ?? '').localeCompare(a.updated_at ?? ''));
  }, [pages, titles, query, order]);
  useLayoutEffect(() => {
    if (!ready || !position.id) return;
    position.id = '';
    previous.current?.focus({ preventScroll: true });
    previous.current?.scrollIntoView({ block: 'nearest' });
  }, [ready, position]);
  const selected = actionId && pages.find(page => page.id === actionId);
  const openActions = (id: string) => {
    haptic(14);
    setActionId(id);
  };

  async function importZip(file: File) {
    if (importing) return;
    setImporting(true);
    try {
      const res = await api.upload('/spaces/' + spaceId + '/import-zip', [file]);
      toast(`Imported ${res.pages} pages${res.databases ? `, ${res.databases} databases` : ''}${res.images ? `, ${res.images} images` : ''}`, 'ok');
      setFilter('');
      await refresh(spaceId);
    } catch {
      toast('Couldn’t confirm the import. Check Pages before trying again.', 'error');
      void refresh(spaceId);
    } finally {
      setImporting(false);
    }
  }

  const hasActions = access.pages || access.share || access.trash;
  return (
    <PullToRefresh onRefresh={() => refresh(spaceId)}>
      <div className="set-view !max-w-[64rem]">
        <header className="mb-5 flex flex-wrap items-center gap-2">
          <h1 className="set-display mr-auto text-[2rem] min-[360px]:text-4xl sm:text-[2.625rem]">Pages</h1>
          <button type="button" className="set-btn-ghost inline-flex min-h-11 items-center gap-1.5 max-sm:px-2" aria-expanded={tools}
            aria-controls="page-tools" onClick={() => setTools(v => !v)}>
            Tools <ChevronDown size={15} aria-hidden className={'max-[359px]:hidden ' + (tools ? 'rotate-180' : '')} />
          </button>
          {access.pages && <button type="button" className="set-btn-primary flex min-h-11 items-center gap-1.5 max-sm:px-3"
            aria-describedby="new-page-access"
            disabled={creating} aria-busy={creating} onClick={() => { haptic(10); void newPage(); }}>
            <Plus size={16} aria-hidden /> {creating ? 'Creating…' : 'New page'}
          </button>}
          {access.pages && <p id="new-page-access" className="basis-full text-balance text-sm leading-relaxed text-set-dim [overflow-wrap:anywhere]">
            Everyone in <strong className="font-medium text-set-text">{space?.name}</strong> can read new pages as you write.
          </p>}
        </header>
        <div id="page-tools" hidden={!tools} className="mb-5 border-y border-set-border py-3">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            {granted('drafts') && <StartPageDraft spaceId={spaceId} />}
            {access.pages && <Link className="inline-flex min-h-11 items-center px-2 text-sm font-medium text-set-accent hover:underline"
              to={'/app/space/' + spaceId + '/knowledge-health'}>Knowledge health</Link>}
            {access.trash && <PageTrash spaceId={spaceId} canRestore/>}
            <MemoryLinks spaceId={spaceId} canEdit={granted('memoryLinks')} />
            {granted('imports') && <label
              className="set-btn inline-flex min-h-11 cursor-pointer items-center gap-1.5 focus-within:ring-2 focus-within:ring-set-accent"
              title="Import an Obsidian vault or Notion export (ZIP of Markdown, images and CSV files)">
              <Upload size={15} aria-hidden /> {importing ? 'Importing…' : 'Import ZIP'}
              <input type="file" className="sr-only" accept=".zip" disabled={importing} onChange={e => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void importZip(file);
              }} />
            </label>}
            <button type="button" className="set-btn-ghost inline-flex min-h-11 items-center gap-1.5" aria-haspopup="dialog"
              title="Import a graphify codebase graph" onClick={e => { e.currentTarget.focus(); setCodegraphOpen(true); }}>
              <GitBranch size={15} aria-hidden /> Code graph
            </button>
          </div>
          <MediaIndex spaceId={spaceId} editor={granted('indexFiles')} filesAllowed={granted('files')} />
          <Collections spaceId={spaceId} owner={space?.role === 'owner'} />
        </div>
        {!ready && !error && <p role="status" className="border-t border-set-border py-6 text-set-dim">Loading pages…</p>}
        {ready && !error && pages.length === 0 && <p className="border-t border-set-border py-7 text-set-dim">
          No pages yet.{granted('imports') && !tools && <> <button type="button" className="min-h-11 font-medium text-set-accent underline underline-offset-4"
            onClick={() => setTools(true)}>Show import tools</button></>}
        </p>}
        {pages.length > 0 && <>
          <div className="mb-2 flex flex-wrap items-stretch gap-2">
            <div className="min-w-0 flex-[1_1_12rem]">
              <ListFilter label="Filter pages" placeholder="Find by title or parent page" value={filter} change={setFilter} />
            </div>
            <select aria-label="Sort pages" className="set-input min-h-11 !w-auto max-w-[44%] cursor-pointer text-sm"
              value={order} onChange={e => setOrder(e.target.value)}>
              <option value="recent">Last edited</option>
              <option value="title">Title A–Z</option>
            </select>
          </div>
          <p role="status" className="mb-2 text-sm tabular-nums text-set-dim">
            {sorted.length ? (query ? sorted.length + ' of ' : '') + pages.length + (pages.length === 1 ? ' page' : ' pages') : 'No matching pages.'}
          </p>
          <ul className="divide-y divide-set-border border-y border-set-border empty:hidden">
            {sorted.map(page => <PageRow key={page.id} page={page} spaceId={spaceId}
              previous={position.id === page.id ? previous : undefined} remember={() => { position.id = page.id; }}
              parent={page.parent_id ? titles.get(page.parent_id) : undefined} onActions={hasActions ? openActions : undefined} />)}
          </ul>
        </>}
      </div>
      {hasActions && selected && <PageActionsSheet page={selected} access={access} spaceId={spaceId} onDone={() => setActionId('')} />}
      {codegraphOpen && <CodeGraphModal canEdit={granted('codegraph')} onClose={() => setCodegraphOpen(false)} />}
    </PullToRefresh>
  );
}

function PageRow({ page, parent, spaceId, onActions, previous, remember }: {
  page: PageMeta; parent?: string; spaceId: string; onActions?: (id: string) => void;
  previous?: React.Ref<HTMLAnchorElement>; remember: () => void;
}) {
  const context = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const show = () => {
    trigger.current?.focus({ preventScroll: true });
    onActions?.(page.id);
  };
  const press = useLongPress(show);
  const title = page.title || 'Untitled';
  const edited = page.updated_at && new Date(page.updated_at);
  return <li className="group flex items-center hover:bg-set-panel2/60 motion-safe:transition-colors">
    <Link className="flex min-h-14 min-w-0 flex-1 items-center gap-3 py-3 sm:px-3" aria-label={title}
      ref={previous} aria-describedby={parent ? context : undefined}
      to={'/app/space/' + spaceId + '/page/' + page.id} {...(onActions && press)}
      onClick={event => {
        if (onActions) press.onClick(event);
        if (!event.defaultPrevented && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) remember();
      }}>
      {page.icon ? <span aria-hidden className="shrink-0">{page.icon}</span> :
        <FileText size={17} className="shrink-0 text-set-dim group-hover:text-set-accent" aria-hidden />}
      <span className="min-w-0 flex-1 break-words text-[0.9375rem] font-medium">
        {title}
        {parent && <span id={context} className="mt-0.5 block text-sm font-normal text-set-dim [overflow-wrap:anywhere]">{parent}</span>}
      </span>
      {edited && <time dateTime={page.updated_at} title={edited.toLocaleString()} className="shrink-0 text-xs tabular-nums text-set-dim">
        {edited.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: edited.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })}
      </time>}
    </Link>
    {onActions && <button ref={trigger} type="button" className="set-btn-ghost grid size-11 shrink-0 place-items-center p-0"
      aria-label={'Actions for ' + title} aria-haspopup="dialog" onClick={show}>
      <MoreHorizontal size={18} aria-hidden />
    </button>}
  </li>;
}

export function DatabasesList() {
  const { spaceId } = useParams();
  return spaceId ? <Databases key={spaceId} spaceId={spaceId} /> : null;
}

function Databases({ spaceId }: { spaceId: string }) {
  const { databases } = useNotebookCatalog();
  const space = useApp(s => s.currentSpaceId === spaceId ? s.spaces.find(item => item.id === spaceId) : undefined);
  const access = databaseAccess(space);
  const navigate = useNavigate();
  const [filter, setFilter] = useState('');
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const all = databases.data?.databases ?? [];
  const items = all.filter(db => db.name.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase()));

  async function create() {
    if (!access.database || !name.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      const { database } = await api.post('/databases', { spaceId, name: name.trim(), columns: starterColumns });
      navigate('/app/space/' + spaceId + '/db/' + database.id);
    } catch {
      setError('Couldn’t confirm creation. Check Databases before trying again.');
    } finally {
      databases.reload();
      setBusy(false);
    }
  }

  return <PullToRefresh onRefresh={async () => databases.reload()}>
    <div className="set-view !max-w-[64rem]">
      <header className="mb-5 flex flex-wrap items-center gap-2">
        <h1 className="set-display mr-auto text-[2rem] min-[360px]:text-4xl sm:text-[2.625rem]">Databases</h1>
        {access.database && <button type="button" className="set-btn-primary inline-flex min-h-11 items-center gap-1.5"
          aria-label="New database" aria-haspopup="dialog" onClick={e => { e.currentTarget.focus(); setError(''); setCreating(true); }}>
          <Plus size={16} aria-hidden /> <span>New<span className="max-sm:sr-only"> database</span></span>
        </button>}
      </header>
      {all.length > 0 && <div className="mb-4 flex"><ListFilter label="Filter databases" value={filter} change={setFilter} /></div>}
      {databases.error && <p role="alert" className="py-2 text-sm">Couldn’t load databases.{' '}
        <button type="button" className="min-h-11 underline" onClick={databases.reload}>Retry</button></p>}
      {databases.loading && !databases.data && <p role="status" className="py-6 text-set-dim">Loading databases…</p>}
      {!databases.error && databases.data && !items.length && <p role="status" className="border-t border-set-border py-7 text-set-dim">
        {all.length ? 'No matching databases.' : 'No databases in this workspace yet.'}
      </p>}
      <ul className="divide-y divide-set-border border-y border-set-border empty:hidden">
        {items.map(db => <li key={db.id}>
          <Link className="group flex min-h-14 items-center gap-3 py-3 hover:bg-set-panel2/60 sm:px-3"
            to={'/app/space/' + spaceId + '/db/' + db.id}>
            <Database size={17} className="shrink-0 text-set-dim group-hover:text-set-accent" aria-hidden />
            <span className="min-w-0 flex-1 break-words text-[0.9375rem] font-medium">{db.name}</span>
            <span className="shrink-0 text-xs tabular-nums text-set-dim">{db.row_count} {Number(db.row_count) === 1 ? 'row' : 'rows'}</span>
          </Link>
        </li>)}
      </ul>
      {access.database && creating && <WorkspaceDialog title="New database" busy={busy} close={() => setCreating(false)}>
        <form onSubmit={e => { e.preventDefault(); void create(); }}>
          <label className="block text-sm font-medium">Database name
            <input data-initial-focus className="set-input mt-1 min-h-11" required disabled={busy}
              value={name} onChange={e => setName(e.target.value)}/>
          </label>
          <p className="mt-2 text-sm text-set-dim">Start with Name, Status and Due date.</p>
          {error && <p role="alert" className="mt-3 text-sm text-set-err">{error}</p>}
          <div className="mt-6 flex justify-end gap-2">
            <button type="button" className="set-btn-ghost min-h-11" disabled={busy} onClick={() => setCreating(false)}>Cancel</button>
            <button className="set-btn-primary min-h-11" disabled={busy || !name.trim()}>{busy ? 'Creating…' : 'Create database'}</button>
          </div>
        </form>
      </WorkspaceDialog>}
    </div>
  </PullToRefresh>;
}
