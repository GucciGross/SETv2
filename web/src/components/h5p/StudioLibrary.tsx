import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Layers, Puzzle } from 'lucide-react';
import { api } from '../../lib/api';
import { useApiResource } from '../../lib/useApiResource';
import { NewActivity } from './NewActivity';
import { useActivitySearch } from './useActivitySearch';
import { studioPath, type StudioStatus } from './api';

type ContentType = { machineName: string; title: string; summary?: string; majorVersion: number; minorVersion: number };
type Catalog = { catalog: { libraries: ContentType[] } };

export function LoadError({ label, retry }: { label: string; retry: () => void }) {
  return <div role="alert" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-set-warn/50 px-3 text-sm">
    Couldn’t load {label}.
    <button type="button" className="min-h-11 font-medium text-set-accent hover:underline" onClick={retry}>Retry</button>
  </div>;
}

export default function StudioLibrary({ spaceId }: { spaceId: string }) {
  const root = '/spaces/' + spaceId + '/h5p';
  const [search, setSearch] = useState('');
  const [typeSearch, setTypeSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [offset, setOffset] = useState(0);
  const [types, setTypes] = useState(false);
  const [checking, setChecking] = useState('');
  const [receipt, setReceipt] = useState('');
  const [error, setError] = useState('');
  const info = useApiResource<StudioStatus>(root + '/status');
  const status = info.error ? undefined : info.data;
  const list = useActivitySearch(spaceId, !types, search, filter, offset);
  const data = list.data;
  const catalog = useApiResource<Catalog>(types ? root + '/catalog' : null);
  const query = typeSearch.trim().toLowerCase();
  const matches = catalog.data?.catalog.libraries?.filter(t =>
    [t.title, t.machineName, t.summary].join(' ').toLowerCase().includes(query));
  const restricted = filter !== 'all' || !!search || offset > 0;

  async function check(machineName: string, title: string) {
    if (!status?.canInstall || checking) return;
    setChecking(machineName);
    setError('');
    setReceipt('');
    try {
      const result = await api.post(root + '/libraries', { machineName });
      if (!result.verified) throw new Error('Verification failed. Check the installed content types.');
      setReceipt(title + ' verified.' + (result.changed.length ? ' Libraries updated (' + result.changed.length + ').' : ''));
      info.reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Verification failed. Check the server connection.');
    } finally {
      setChecking('');
    }
  }

  return <section className="h-full min-w-0 overflow-y-auto p-4 md:p-7" aria-label="H5P Studio">
    <div className="mx-auto max-w-6xl">
      <header className="mb-5 flex flex-wrap items-start justify-between gap-4">
        <h1 className="set-display flex items-center gap-3 text-3xl sm:text-4xl"><Puzzle className="text-set-accent" aria-hidden />H5P Studio</h1>
        {status?.canEdit && <NewActivity spaceId={spaceId} ready={status.ready} disabled={!!checking}
          maxPackageMB={status.maxPackageMB ?? 100} />}
      </header>
      {info.error && <LoadError label="H5P settings" retry={info.reload} />}
      {status && !status.ready && <div role="status" className="set-card mb-4 border-set-warn/50 p-4">
        <h2 className="text-sm font-semibold">H5P needs setup</h2>
        <p className="mt-1 text-sm text-set-dim">Ask the server administrator to run <code>npm run h5p:setup</code> in the server directory or rebuild the server image. Existing content stays in SET.</p>
        <button className="set-btn mt-2 min-h-11 text-sm" onClick={info.reload} disabled={info.loading}>Check again</button>
      </div>}
      {!!status?.bundle?.missing.length && <div role="alert" className="set-card mb-4 border-set-warn/50 p-4 text-sm [overflow-wrap:anywhere]">
        <p>Content types need repair — {status.bundle.missing.join(', ')}</p>
        {status.canInstall ? <button className="set-btn mt-2 min-h-11" disabled={!!checking}
          onClick={() => void check(status.bundle.missing[0], 'Content type')}>Repair bundled content types</button>
          : <p className="mt-1 text-set-dim">Ask a workspace owner to repair these types.</p>}
      </div>}
      {error && <p role="alert" className="mb-3 break-words text-sm text-set-warn">{error}</p>}
      {(checking || receipt) && <p role="status" className="mb-3 text-sm text-set-dim">{checking ? 'Verifying files…' : receipt}</p>}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex max-w-full flex-wrap gap-1 rounded-lg border border-set-border p-1" role="group" aria-label="Studio section">
          <button className={`min-h-11 px-3 text-sm ${types ? 'set-btn-ghost' : 'set-btn-primary'}`} aria-pressed={!types} onClick={() => { setTypes(false); setReceipt(''); }}>Activities {data && data.total > 0 ? '(' + data.total + ')' : ''}</button>
          <button className={`min-h-11 px-3 text-sm ${types ? 'set-btn-primary' : 'set-btn-ghost'}`} aria-pressed={types} onClick={() => setTypes(true)}>Content types</button>
        </div>
        <div className="flex w-full min-w-0 max-w-full flex-wrap gap-2 sm:w-auto">
          <input type="search" className="set-input min-h-11 w-full min-w-0 sm:w-56" maxLength={100}
            placeholder={types ? 'Find a content type' : 'Search activities'} aria-label="Search H5P Studio"
            value={types ? typeSearch : search} onChange={e => {
              if (types) setTypeSearch(e.target.value);
              else { setSearch(e.target.value); setOffset(0); }
            }} />
          {!types && status?.canEdit && <select aria-label="Activity status" className="set-input min-h-11 w-full sm:w-auto"
            value={filter} onChange={e => { setFilter(e.target.value); setOffset(0); }}>
            <option value="all">All activities</option><option value="published">Published</option>
            <option value="draft">Unpublished changes</option><option value="archived">Archived</option>
          </select>}
        </div>
      </div>
      {!types ? <>
        {list.error && <LoadError label="activities" retry={list.reload} />}
        {list.loading && <p role="status" className="text-sm text-set-dim">Loading activities…</p>}
        {data?.activities.length === 0 && !list.loading && !list.error && <div className="set-card p-6 text-center">
          <Layers size={28} className="mx-auto mb-3 text-set-dim" aria-hidden />
          <h2 className="font-semibold">{restricted ? 'No matching activities' :
            data.canEdit ? 'No activities yet' : 'No published activities yet'}</h2>
          {restricted ? <button className="set-btn mt-3 min-h-11" onClick={() => {
            setSearch(''); setFilter('all'); setOffset(0);
          }}>Clear filters</button> : data.canEdit && <p className="mt-2 text-sm text-set-dim">
            Workspace editors can see drafts. Learners see published versions.
          </p>}
        </div>}
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{data?.activities.map((activity) => <Link to={studioPath(spaceId, activity.id)} key={activity.id} className="set-card p-5 hover:border-set-accent/50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-set-accent min-w-0 group">
          <div className="flex justify-between gap-3 mb-7"><span className="p-2 rounded-lg bg-set-panel2"><Puzzle size={20} className="text-set-accent" /></span><span className="text-xs text-set-dim">{activity.archived ? 'Archived' : activity.publishedRevision ? activity.hasUnpublishedChanges ? 'Published · draft changes' : 'Published' : 'Draft'}</span></div>
          <h2 className="font-semibold break-words group-hover:text-set-accent">{activity.title}</h2><p className="text-xs text-set-dim mt-2 break-words">{activity.library ?? 'No content type selected'}</p><div className="flex justify-between gap-2 mt-5 text-xs text-set-dim"><span>{activity.draftRevision ? 'Revision ' + activity.draftRevision : 'New draft'}</span><span>{new Date(activity.updatedAt).toLocaleDateString()}</span></div>
        </Link>)}</div>
        {data && data.total > 40 && <div className="flex justify-center items-center gap-3 mt-5 flex-wrap"><button className="set-btn min-h-11" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 40))}>Previous</button><span className="text-xs text-set-dim">{offset + 1}–{Math.min(offset + 40, data.total)} of {data.total}</span><button className="set-btn min-h-11" disabled={offset + 40 >= data.total} onClick={() => setOffset(offset + 40)}>Next</button></div>}
      </> : <>
        {catalog.error && <LoadError label="content types" retry={catalog.reload} />}
        {catalog.loading && <p role="status" className="text-sm text-set-dim">Loading content types…</p>}
        {matches && !matches.length && <div className="set-card p-6 text-center">
          <h2 className="font-semibold">{query ? 'No matching content types' : 'No content types available'}</h2>
          {typeSearch && <button className="set-btn mt-3 min-h-11" onClick={() => setTypeSearch('')}>Clear search</button>}
        </div>}
        {!!matches?.length && <p className="mb-4 text-sm text-set-dim">
          {status?.bundle && <>{status.bundle.contentTypes} bundled types · {status.bundle.libraries} library versions. </>}
          SET checks files and dependencies before marking a type ready. Uploads can’t install code.
        </p>}
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{matches?.map(type => {
          const installed = status?.installed.find(l => l.machineName === type.machineName && l.majorVersion === type.majorVersion && l.minorVersion === type.minorVersion);
          return <article key={type.machineName} className="set-card flex min-w-0 flex-col p-4 [overflow-wrap:anywhere]">
            <h2 className="break-words text-sm font-semibold">{type.title}</h2>
            <p className="mb-3 mt-2 flex-1 text-sm text-set-dim">{type.summary}</p>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm text-set-dim">{!status ? info.loading ? 'Checking…' : 'Status unavailable'
                : installed?.usable ? `Ready ${installed.majorVersion}.${installed.minorVersion}.${installed.patchVersion}` : 'Needs repair'}</span>
              {status?.canInstall && <button className="set-btn min-h-11 text-sm" disabled={!!checking}
                onClick={() => void check(type.machineName, type.title)}>
                {checking === type.machineName ? 'Verifying…' : installed?.usable ? 'Verify type' : 'Repair type'}
              </button>}
            </div>
          </article>;
        })}</div>
      </>}
    </div>
  </section>;
}
