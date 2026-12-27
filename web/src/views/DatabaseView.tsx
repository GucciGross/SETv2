import { useEffect, useState } from 'react';
import { useBlocker, useParams, useSearchParams } from 'react-router-dom';
import { useAgentContext } from '@copilotkit/react-core/v2';
import { CalendarDays, Columns3, LayoutGrid, MoreHorizontal, Pencil, Plus, Sparkles, Table2 } from 'lucide-react';
import { Board, Calendar, Gallery, Table, type Change } from '../components/database/DatabaseViews';
import { RowDialog, type RowDraft } from '../components/database/RowDialog';
import WorkspaceDialog from '../components/WorkspaceDialog';
import ListFilter from '../components/ListFilter';
import { uuid } from '../lib/utils';
import { api } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';
import { databaseAccess, displayCell, rowTitle, starterColumns, type Column, type DatabaseData, type Row, type View } from '../lib/database';
import { useApp } from '../stores/app';
import { useNotebookCatalog } from '../lib/notebookCatalog';
import { toast } from '../components/Toast';

const views = {
  table: { label: 'Table', icon: Table2, render: Table },
  kanban: { label: 'Board', icon: Columns3, render: Board },
  calendar: { label: 'Calendar', icon: CalendarDays, render: Calendar },
  gallery: { label: 'Gallery', icon: LayoutGrid, render: Gallery },
};

export default function DatabaseView() {
  const { spaceId, dbId } = useParams();
  const user = useApp(s => s.user?.id);
  if (!spaceId || !dbId || !user) return null;
  return <Database key={user + '/' + spaceId + '/' + dbId} spaceId={spaceId} dbId={dbId} />;
}

type Write = Change & { failed?: boolean };
const fieldKey = (row: Row, column: Column) => row.id + '/' + column.id;

function Database({ spaceId, dbId }: { spaceId: string; dbId: string }) {
  const space = useApp(s => s.currentSpaceId === spaceId ? s.spaces.find(item => item.id === spaceId) : undefined);
  const access = databaseAccess(space);
  const { databases } = useNotebookCatalog();
  const url = '/databases/' + dbId;
  const { data, error, loading, reload, update } = useApiResource<DatabaseData>(space ? url : null);
  const db = data?.database.id === dbId && data.database.space_id === spaceId ? data.database : null;
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState('');
  const [draft, setDraft] = useState<RowDraft>();
  const [tool, setTool] = useState<'newView' | 'rename' | 'fill' | 'column'>();
  const [tools, setTools] = useState(false);
  const [title, setTitle] = useState('');
  const [hint, setHint] = useState('');
  const [count, setCount] = useState('5');
  const [kind, setKind] = useState<Column['type']>('text');
  const [choices, setChoices] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [writes, setWrites] = useState<Record<string, Write>>({});
  const changes = Object.values(writes);
  const failed = changes.filter(w => w.failed);
  const active = changes.some(w => !w.failed);
  const blocker = useBlocker(({ currentLocation, nextLocation }) => currentLocation.pathname !== nextLocation.pathname && !!changes.length);
  useEffect(() => {
    if (blocker.state !== 'blocked' || active) return;
    if (failed.length) blocker.reset();
    else blocker.proceed();
  }, [active, failed.length, blocker]);
  useEffect(() => {
    if (!changes.length) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [changes.length]);

  // Live changes arrive from SET's workspace socket. Refresh again on return
  // to this tab in case the client missed events while it was suspended.
  useEffect(() => {
    const refresh = () => { if (!document.hidden) reload(); };
    window.addEventListener('set:space-meta-changed', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('set:space-meta-changed', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [reload]);

  const current = data?.views.find(view => view.id === params.get('view')) ?? data?.views[0];
  useAgentContext({
    description: 'Current database, columns and selected view',
    value: db ? JSON.stringify({ id: db.id, name: db.name, columns: db.schema, view: current?.name }) : '(no database open)',
  });
  if (!db || !data || !space) return loading ? <p role="status" className="p-6 text-set-dim">Loading database…</p>
    : <p role="alert" className="p-6 text-sm">Couldn’t open this database in this workspace.{' '}
      <button type="button" className="min-h-11 underline" onClick={reload}>Retry</button></p>;

  const columns = db.schema.length ? db.schema : starterColumns.slice(0, 1);
  const available = (Object.keys(views) as View['type'][]).filter(key => !data.views.some(view => view.type === key));
  const Render = views[current?.type ?? 'table'].render;
  const query = filter.trim().toLocaleLowerCase();
  const rows = data.rows.map(row => {
    const edits = changes.filter(edit => edit.row.id === row.id);
    if (!edits.length) return row;
    const cells = { ...row.cells };
    for (const change of edits) cells[change.column.id] = change.value;
    return { ...row, cells };
  }).filter(row => !query || [row.page_title, ...Object.values(row.cells)].some(v => displayCell(v).toLocaleLowerCase().includes(query)));

  function selectView(id: string) {
    const next = new URLSearchParams(params);
    next.set('view', id);
    setParams(next, { replace: true });
  }

  function clear(key: string) {
    setWrites(old => {
      const next = { ...old };
      delete next[key];
      return next;
    });
  }

  async function change(edit: Change) {
    const { row, column, value } = edit;
    const key = fieldKey(row, column);
    if (!access.rows || (writes[key] && !writes[key].failed)) return;
    setWrites(old => ({ ...old, [key]: { row, column, value } }));
    try {
      await api.patch('/rows/' + row.id, { cells: { [column.id]: value } });
      update(previous => ({ ...previous, rows: previous.rows.map(item => item.id === row.id
        ? { ...item, cells: { ...item.cells, [column.id]: value } } : item) }));
      clear(key);
    } catch {
      setWrites(old => ({ ...old, [key]: { ...edit, failed: true } }));
    }
  }

  function refresh() { reload(); databases.reload(); }
  function open(next: NonNullable<typeof tool>) {
    setProblem('');
    setTitle(next === 'rename' ? db!.name : '');
    setTool(next);
  }
  async function run(type?: View['type']) {
    if (busy) return;
    setBusy(true);
    setProblem('');
    try {
      if (tool === 'newView' && type && access.views) {
        const { view } = await api.post(url + '/views', { name: views[type].label, type,
          config: type === 'kanban' ? { groupBy: columns.find(c => c.type === 'select')?.id }
            : type === 'calendar' ? { dateColumn: columns.find(c => c.type === 'date')?.id } : {},
        });
        selectView(view.id);
      } else if (tool === 'fill' && access.fill) {
        const { created } = await api.post(url + '/autofill', { count: Number(count), hint: hint.trim() || undefined });
        toast('Added ' + created + (created === 1 ? ' row' : ' rows'), 'ok');
        setFilter('');
      } else if (tool === 'rename' && access.database && title.trim()) {
        await api.patch(url, { name: title.trim() });
      } else if (tool === 'column' && access.database && title.trim()) {
        const options = Array.from(new Set(choices.split(',').map(v => v.trim()).filter(Boolean))).map(value => ({ value }));
        const optionField = kind === 'select' || kind === 'multiSelect';
        if (optionField && !options.length) { setProblem('Enter at least one option.'); return; }
        if (columns.some(c => c.name.toLocaleLowerCase() === title.trim().toLocaleLowerCase())) {
          setProblem('A column has this name. Choose another.'); return;
        }
        await api.patch(url, { addColumn: { id: uuid(), name: title.trim(), type: kind, config: optionField ? { options } : undefined } });
        setChoices('');
        setKind('text');
      }
      setTool(undefined);
    } catch {
      setProblem(tool === 'fill' ? 'Couldn’t confirm the new rows. Check the table and AI settings before trying again.'
        : 'Couldn’t confirm the change. Check this database before trying again.');
    } finally { refresh(); setBusy(false); }
  }

  return <div className="set-view db-workspace !max-w-[86rem]">
    <header className="mb-4 flex flex-wrap items-center gap-2">
      <h1 className="set-display mr-auto min-w-0 break-words text-[2rem] sm:text-[2.625rem]">{db.icon && db.icon + ' '}{db.name}</h1>
      {(access.database || access.fill || (access.views && !!available.length)) &&
        <button aria-label="Database tools" title="Database tools" aria-controls="database-tools" aria-expanded={tools}
          className="set-btn-ghost grid size-11 place-items-center" onClick={() => setTools(v => !v)}><MoreHorizontal size={19} aria-hidden /></button>}
      {access.rows && <button type="button" aria-haspopup="dialog" className="set-btn-primary inline-flex min-h-11 items-center gap-1.5"
        onClick={e => { e.currentTarget.focus(); setDraft({}); }}><Plus size={16} aria-hidden /> New row</button>}
    </header>
    <div hidden={!tools} id="database-tools">
      <div className="mb-3 flex flex-wrap items-center gap-x-2 border-y border-set-border py-1">
        {access.database && <>
          <button type="button" className="set-btn-ghost inline-flex min-h-11 items-center gap-2" onClick={() => open('rename')}><Pencil size={15} aria-hidden /> Rename</button>
          <button type="button" className="set-btn-ghost inline-flex min-h-11 items-center gap-2" onClick={() => open('column')}><Plus size={15} aria-hidden /> Add column</button>
        </>}
        {access.views && available.length > 0 && <button type="button" className="set-btn-ghost inline-flex min-h-11 items-center gap-2"
          onClick={() => open('newView')}><Plus size={15} aria-hidden /> Add view</button>}
        {access.fill && <button type="button" className="set-btn-ghost inline-flex min-h-11 items-center gap-2"
          onClick={() => open('fill')}><Sparkles size={15} aria-hidden /> Auto-fill</button>}
      </div>
    </div>
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 flex-wrap gap-1" role="group" aria-label="Database views">
        {data.views.map(view => {
          const Icon = views[view.type].icon;
          return <button key={view.id} type="button" className="set-format-button relative inline-flex min-h-11 min-w-0 items-center gap-2 rounded-lg px-2 text-sm font-medium text-set-dim aria-pressed:text-set-accent sm:px-3"
            aria-pressed={current?.id === view.id} onClick={() => selectView(view.id)}>
            <Icon size={15} aria-hidden className="shrink-0 max-md:hidden" />
            <span className="break-words">{view.name}</span>
          </button>;
        })}
      </div>
      {data.rows.length > 0 && <div className="flex min-w-0 flex-1 basis-48 md:max-w-72">
        <ListFilter label="Filter rows" value={filter} change={setFilter} />
      </div>}
    </div>
    {error && <p className="mb-2 text-sm text-set-err" role="alert">Couldn’t refresh this database.{' '}
      <button className="min-h-11 underline" onClick={reload}>Retry</button></p>}
    {active && <span className="sr-only" role="status">Saving changes…</span>}
    {failed.map(edit => {
      const key = fieldKey(edit.row, edit.column);
      return <div role="alert" key={key} className="mb-2 flex flex-wrap items-center gap-x-3 text-sm">
        <span className="break-words text-set-err">Couldn’t save {edit.column.name} for “{rowTitle(edit.row, columns)}”.</span>
        {access.rows && <button className="min-h-11 font-medium underline" onClick={() => change(edit)}>Retry save</button>}
        <button className="min-h-11 underline" onClick={() => { clear(key); reload(); }}>Discard change</button>
      </div>;
    })}
    {!rows.length && query ? <p role="status" className="border-t border-set-border py-6 text-set-dim">No matching rows.</p>
      : !rows.length && current?.type !== 'calendar' && current?.type !== 'kanban'
        ? <p className="border-t border-set-border py-6 text-set-dim">No rows yet.</p>
        : <Render columns={columns} rows={rows} spaceId={spaceId} view={current} editable={access.rows}
            pending={(row, col) => !!writes[fieldKey(row, col)]} open={setDraft} change={change} />}
    {draft && <RowDialog columns={columns} spaceId={spaceId} dbId={dbId} draft={draft} close={() => setDraft(undefined)}
      editable={access.rows} linkPage={access.pages} refresh={refresh} />}
    {tool && <WorkspaceDialog title={{ newView: 'Add view', column: 'Add column', rename: 'Rename database', fill: 'Auto-fill with AI' }[tool]}
      close={() => setTool(undefined)} busy={busy}>
      {tool === 'newView' ? available.map(type => {
        const { label, icon: Icon } = views[type];
        return <button type="button" key={type} className="set-btn-ghost flex min-h-11 w-full items-center gap-2" disabled={busy}
          onClick={() => run(type)}><Icon size={16} aria-hidden />{label}</button>;
      }) : <form onSubmit={e => { e.preventDefault(); void run(); }} className="space-y-3 text-sm">
        {tool === 'fill' ? <>
          <p className="leading-relaxed text-set-dim">SET sends column names, sample rows and your instructions to the workspace AI provider. Charges may apply.</p>
          <label className="block font-medium">Rows
            <input className="set-input mt-1 min-h-11" type="number" min={1} max={25} required disabled={busy}
              value={count} onChange={e => setCount(e.target.value)} />
          </label>
          <label className="block font-medium">Instructions (optional)
            <input className="set-input mt-1 min-h-11" value={hint} disabled={busy} maxLength={500} onChange={e => setHint(e.target.value)} />
          </label>
        </> : <>
          <label className="block font-medium">{tool === 'rename' ? 'Database name' : 'Column name'}
            <input className="set-input mt-1 min-h-11" required data-initial-focus disabled={busy} value={title} onChange={e => setTitle(e.target.value)}/>
          </label>
          {tool === 'column' && <>
            <label className="block font-medium">Type
              <select className="set-input mt-1 min-h-11" disabled={busy} value={kind} onChange={e => setKind(e.target.value as Column['type'])}>
                {Object.entries({ text: 'Text', select: 'Select', multiSelect: 'Multiple select', date: 'Date', number: 'Number', checkbox: 'Checkbox', url: 'URL', person: 'Person' })
                  .map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            {(kind === 'select' || kind === 'multiSelect') && <label className="block font-medium">Options, separated by commas
              <input className="set-input mt-1 min-h-11" required disabled={busy} value={choices} onChange={e => setChoices(e.target.value)} />
            </label>}
          </>}
        </>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="set-btn-ghost min-h-11" disabled={busy} onClick={() => setTool(undefined)}>Cancel</button>
          <button className="set-btn-primary min-h-11" disabled={busy || (tool !== 'fill' && !title.trim())}>
            {busy ? (tool === 'fill' ? 'Generating…' : 'Saving…') : tool === 'fill' ? 'Generate rows' : tool === 'rename' ? 'Save name' : 'Add column'}
          </button>
        </div>
      </form>}
      {problem && <p role="alert" className="mt-3 text-sm text-set-err">{problem}</p>}
    </WorkspaceDialog>}
  </div>;
}
