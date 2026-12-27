import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Boxes, ChevronRight, Download, FileText, Folder } from 'lucide-react';
import { api } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';
import { useNotebookCatalog } from '../lib/notebookCatalog';
import { useApp } from '../stores/app';
import WorkspaceDialog from '../components/WorkspaceDialog';

type Dataset = { id: string; name: string; category: string; description: string };
type Entry = { type: 'file' | 'directory'; path: string; size: number };
type Imported = { model?: { id: string }; notebookId?: string };

function importType(file: string) {
  if (/\.(glb|gltf|stl|obj|urdf|step|stp)$/i.test(file)) return 'model';
  if (/\.(md|markdown|txt|json|pdf|parquet)$/i.test(file)) return 'document';
  return null;
}

function size(bytes: number) {
  if (bytes >= 1_000_000) return (bytes / 1e6).toFixed(1) + ' MB';
  return bytes >= 1_000 ? Math.round(bytes / 1e3) + ' KB' : bytes + ' B';
}

function folder(category: string, dataset?: string, path?: string) {
  const params = new URLSearchParams();
  if (category) params.set('category', category);
  if (dataset) params.set('dataset', dataset);
  if (path) params.set('path', path);
  return { search: params.toString() };
}

export default function LibraryView() {
  const { spaceId } = useParams();
  const [params, setParams] = useSearchParams();
  const { data, error, reload } = useApiResource<{ catalog: Dataset[] }>('/library/catalog');
  const catalog = data?.catalog ?? [];
  const categories = [...new Set(catalog.map(c => c.category))];
  const category = categories.find(c => c === params.get('category')) ?? '';
  const dataset = catalog.find(c => c.id === params.get('dataset'));
  if (spaceId && dataset) return <DatasetFiles key={spaceId + '/' + dataset.id} dataset={dataset}
    spaceId={spaceId} category={category} path={params.get('path') ?? ''} />;

  return <div className="set-view !max-w-[64rem]">
    <h1 className="set-display mb-4 text-4xl sm:text-[2.625rem]">Library</h1>
    {error ? <p className="text-sm text-set-err" role="alert">Couldn’t load the catalog.{' '}
      <button className="min-h-11 underline" onClick={reload}>Retry</button></p>
      : !data ? <p role="status" className="text-sm text-set-dim">Loading catalog…</p>
      : !catalog.length ? <p role="status" className="text-sm text-set-dim">No datasets available.</p>
      : <>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 text-sm text-set-dim">
          <span>Open datasets from Hugging Face</span>
          <label className="flex items-center gap-2 max-sm:w-full">Category
            <select className="set-input min-h-11 min-w-0 text-sm" value={category}
              onChange={e => setParams(folder(e.target.value).search, { replace: true })}>
              <option value="">All datasets</option>
              {categories.map(c => <option key={c}>{c}</option>)}
            </select>
          </label>
        </div>
        <ul className="divide-y divide-set-border border-y border-set-border">
          {catalog.filter(c => !category || c.category === category).map(c => <li key={c.id}>
            <Link to={folder(category, c.id)} className="group flex items-center gap-3 py-4 hover:bg-set-panel2 sm:px-2">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span className="font-semibold group-hover:underline">{c.name}</span>
                  {!category && <span className="text-xs text-set-dim">{c.category}</span>}
                </div>
                <p className="mt-1 text-sm leading-relaxed text-set-dim">{c.description}</p>
              </div>
              <ChevronRight size={17} className="shrink-0 text-set-dim" aria-hidden />
            </Link>
          </li>)}
        </ul>
      </>}
  </div>;
}

function DatasetFiles({ spaceId, category, dataset, path }: { spaceId: string; category: string; dataset: Dataset; path: string }) {
  const navigate = useNavigate();
  const space = useApp(s => s.currentSpaceId === spaceId ? s.spaces.find(item => item.id === spaceId) : undefined);
  const threeD = useApp(s => s.surfaces.threeD);
  const canImport = space?.role === 'owner' || space?.role === 'editor' || !!space?.permissions?.includes('library');
  const { allNotebooks, refresh } = useNotebookCatalog();
  const { data, error, reload } = useApiResource<{ entries: Entry[] }>(space ?
    '/library/datasets/' + encodeURIComponent(dataset.id) + '/browse?' + new URLSearchParams({ spaceId, path }) : null);
  const [choice, setChoice] = useState<Entry>();
  const [notebookId, setNotebookId] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const crumbs = path.split('/').filter(Boolean);
  const isDocument = choice && importType(choice.path) === 'document';
  const defaultTitle = dataset.id.split('/')[1] + ' imports';
  const notebooks = allNotebooks.data?.notebooks ?? [];
  const existing = notebooks.find(n => n.title === defaultTitle);

  async function importEntry() {
    if (!choice || !canImport || busy) return;
    setProblem('');
    setBusy(true);
    try {
      const result = await api.post<Imported>('/library/import', {
        spaceId, datasetId: dataset.id, path: choice.path,
        notebookId: isDocument ? notebookId || existing?.id : undefined,
      });
      const target = result.model ? '/model/' + result.model.id : result.notebookId ? '/notebook/' + result.notebookId : null;
      if (!target) throw Error();
      refresh();
      if (useApp.getState().currentSpaceId === spaceId) navigate('/app/space/' + spaceId + target);
    } catch {
      setProblem('Couldn’t confirm the import. Check ' + (isDocument ? 'Notebooks' : '3D Models') + ' before trying again.');
    } finally { setBusy(false); }
  }

  return <div className="set-view !max-w-[64rem]">
    <Link className="mb-2 inline-flex min-h-11 items-center gap-1.5 text-sm text-set-dim hover:underline" to={folder(category)}>
      <ArrowLeft size={15} aria-hidden /> Library
    </Link>
    <h1 className="set-display mb-2 break-words text-4xl sm:text-[2.625rem]">{dataset.name}</h1>
    <p className="mb-4 break-words text-sm text-set-dim">Hugging Face · {dataset.id}</p>
    {crumbs.length > 0 && <nav aria-label="Folders" className="mb-3 flex flex-wrap items-center gap-1 text-sm">
      <Link className="inline-flex min-h-11 items-center text-set-accent hover:underline" to={folder(category, dataset.id)}>Files</Link>
      {crumbs.map((name, index) => <span key={index} className="flex min-w-0 items-center gap-1">
        <ChevronRight className="shrink-0 text-set-dim" size={14} aria-hidden />
        {index === crumbs.length - 1 ? <span className="min-w-0 break-words" aria-current="page">{name}</span>
          : <Link className="inline-flex min-h-11 min-w-0 items-center break-words text-set-accent hover:underline"
              to={folder(category, dataset.id, crumbs.slice(0, index + 1).join('/'))}>{name}</Link>}
      </span>)}
    </nav>}
    {error && <p role="alert" className="text-sm text-set-err">Couldn’t load this folder from Hugging Face.{' '}
      <button className="min-h-11 underline" onClick={reload}>Retry</button></p>}
    {!error && !data && <p role="status" className="py-3 text-sm text-set-dim">Loading files…</p>}
    {!error && data && !data.entries.length && <p role="status" className="py-3 text-sm text-set-dim">This folder is empty.</p>}
    <ul className="divide-y divide-set-border border-y border-set-border empty:hidden">
      {data?.entries.map(entry => {
        const name = entry.path.split('/').pop();
        if (entry.type === 'directory') return <li key={entry.path}>
          <Link className="flex min-h-14 items-center gap-3 py-2 text-sm hover:bg-set-panel2"
            to={folder(category, dataset.id, entry.path)}>
            <Folder size={17} className="shrink-0 text-set-accent" aria-hidden />
            <span className="min-w-0 break-words font-medium">{name}</span>
            <ChevronRight size={16} className="ml-auto shrink-0 text-set-dim" aria-hidden />
          </Link>
        </li>;
        const mode = importType(entry.path);
        const Icon = mode === 'model' ? Boxes : FileText;
        return <li key={entry.path} className="flex min-h-14 items-center gap-3 py-3 text-sm">
          <Icon size={17} className="shrink-0 text-set-dim" aria-hidden />
          <div className="min-w-0 flex-1">
            <span className="break-words">{name}</span>
            <div className="mt-0.5 text-xs text-set-dim">{size(entry.size)}
              {mode && entry.size > 250 * 1024 * 1024 && ' · Over the 250 MiB limit'}
              {mode === 'model' && !threeD && ' · 3D & CAD is off'}
            </div>
          </div>
          {canImport && mode && entry.size <= 250 * 1024 * 1024 && (mode !== 'model' || threeD) &&
            <button className="set-btn inline-flex min-h-11 items-center gap-1.5 text-sm"
              aria-label={'Import ' + name} aria-haspopup="dialog" onClick={e => {
                e.currentTarget.focus();
                setProblem('');
                setChoice(entry);
              }}>
              <Download size={14} aria-hidden /> Import
            </button>}
        </li>;
      })}
    </ul>
    {canImport && choice && <WorkspaceDialog title={isDocument ? 'Import into a notebook' : 'Import into 3D Models'}
      busy={busy} close={() => setChoice(undefined)}>
      <form className="space-y-3 text-sm" onSubmit={e => { e.preventDefault(); void importEntry(); }}>
        <p className="break-words">{choice.path}</p>
        {isDocument && <>
          <label className="block font-medium">Notebook
            <select className="set-input mt-1 min-h-11" data-initial-focus disabled={busy || !allNotebooks.data}
              value={notebookId} onChange={e => setNotebookId(e.target.value)}>
              <option value="">{existing ? defaultTitle : 'Create “' + defaultTitle + '”'}</option>
              {notebooks.filter(n => n.id !== existing?.id).map(n => <option key={n.id} value={n.id}>{n.title}</option>)}
            </select>
          </label>
          {allNotebooks.error && <p role="alert">Couldn’t load notebooks.{' '}
            <button type="button" className="min-h-11 underline" onClick={allNotebooks.reload}>Retry</button></p>}
          {allNotebooks.loading && !allNotebooks.data && <p role="status">Loading notebooks…</p>}
          <p className="text-set-dim">SET adds this file as a source and queues it for indexing.</p>
        </>}
        {problem && <p role="alert" className="text-set-err">{problem}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="set-btn-ghost min-h-11" disabled={busy} onClick={() => setChoice(undefined)}>Cancel</button>
          <button className="set-btn-primary min-h-11" disabled={busy || (isDocument && !allNotebooks.data)}>
            {busy ? 'Importing…' : 'Import'}
          </button>
        </div>
      </form>
    </WorkspaceDialog>}
  </div>;
}
