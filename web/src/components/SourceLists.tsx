import { useLayoutEffect, useRef, useState } from 'react';
import { BookOpen, ChevronRight, FileText, Trash2, X } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { listKeys, listRefs, refKey, savedLists, type OpenList, type SavedList } from '../lib/readingList';
import type { QuestionSource } from '../lib/sourceQuestion';
import { useApiResource } from '../lib/useApiResource';
import { uuid } from '../lib/utils';

type Props = {
  spaceId: string;
  mode: 'browse' | 'save';
  current?: OpenList;
  selected: QuestionSource[];
  catalog: Map<string, QuestionSource>;
  close: () => void;
  accept: (list: OpenList, keys?: string[]) => void;
  removed: (id: string) => void;
};

const action = 'inline-flex min-h-11 items-center gap-1.5 font-medium underline underline-offset-4';

// One spine per source, in order. A pale spine reserves the position of a
// missing source. The visible title list carries the same information.
function Books({ list, catalog }: Pick<Props, 'catalog'> & { list: SavedList }) {
  return <svg aria-hidden="true" className="size-12 shrink-0" viewBox="0 0 32 32" shapeRendering="crispEdges" fill="#312543">
    <path d="M1 25h30v4H1z"/><path fill="#db8658" d="M2 26h28v1H2z"/>
    {list.refs.map((ref, index) => {
      const notebook = ref.kind === 'notebook';
      const missing = !('id' in ref) || !catalog.has(refKey(ref));
      const color = missing ? '#acabbb' : notebook ? '#42bcae' : ['#fe9d60', '#ab99ed', '#ef6970'][index % 3];
      return <g key={index} transform={'translate(' + (3 + 5 * index) + ' 0)'}>
        <path d={notebook ? 'M0 4h6v22H0z' : 'M0 8h6v18H0z'}/>
        <path fill={color} d={notebook ? 'M1 5h4v20H1z' : 'M1 9h4v16H1z'}/>
        {!missing && <path fill="#fff5d6" d="M1 11h4v3H1zM1 21h4v1H1z"/>}
      </g>;
    })}
  </svg>;
}

export default function SourceLists({ spaceId, mode, current, selected, catalog, close, accept, removed }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const url = '/spaces/' + spaceId + '/mcp/reading-lists';
  const { data, loading, error, reload, update } = useApiResource<unknown>(url);
  const saved = savedLists.safeParse(data).data;
  const [browse, showLists] = useState(mode === 'browse');
  const [different, saveAs] = useState(false);
  const [fresh] = useState(uuid);
  const [name, type] = useState(current?.name ?? '');
  const [deleting, confirm] = useState<SavedList>();
  const [pending, wait] = useState(false);
  const [warning, warn] = useState('');
  const [conflict, changed] = useState(false);
  const editing = !browse && !different ? current : undefined;
  const stale = conflict || (editing && saved && editing.revision !== saved.revision);
  const duplicate = saved?.lists.some(item => item.id !== editing?.id && item.name.toLowerCase() === name.trim().toLowerCase());
  const full = !editing && saved?.lists.length === 12;
  const ready = !!saved && !loading && !error && !pending && !stale;
  const title = browse ? 'Saved lists' : editing ? 'Edit list' : 'Save list';
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  useLayoutEffect(() => {
    if (deleting) ref.current?.querySelector<HTMLButtonElement>('[data-keep]')?.focus();
    else if (!browse) input.current?.focus();
    else ref.current?.querySelector('h2')?.focus();
  }, [deleting, browse]);

  async function write() {
    if (!ready || !saved) return;
    const list = { id: editing?.id ?? fresh, name: name.trim(), refs: listRefs(selected) };
    if (!deleting && (duplicate || full || !list.name || !selected.length)) return;
    wait(true);
    warn('');
    try {
      const result = savedLists.parse(await api.put(url, {
        revision: saved.revision, ...(deleting ? { remove: deleting.id } : { list }),
      }));
      if (!ref.current) return;
      const stored = result.lists.find(item => item.id === (deleting?.id ?? list.id));
      if (deleting) {
        if (stored) throw Error('Still present');
        update(() => result);
        removed(deleting.id);
        confirm(undefined);
        warn('');
      } else {
        if (stored?.name !== list.name || listKeys(stored).join() !== selected.map(refKey).join()) throw Error('List changed');
        accept({ id: list.id, name: list.name, revision: result.revision });
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) changed(true);
      else warn(e instanceof ApiError && e.status === 403 ? 'Access changed. Check your agent permissions.'
        : e instanceof ApiError && e.status === 404 ? 'A source is unavailable. Close this list and check your selection.'
        : 'Couldn’t confirm the change. Try again.');
    } finally { wait(false); }
  }

  function refresh() {
    changed(false);
    warn('');
    confirm(undefined);
    showLists(true);
    reload();
  }

  return <dialog ref={ref} aria-labelledby="lists-title" onCancel={close} onKeyDown={e => e.stopPropagation()}
    className="set-onboarding set-card m-auto max-h-[calc(100dvh-1.5rem)] w-[min(31rem,calc(100%-1.5rem))] max-w-none overflow-y-auto overscroll-contain p-0 text-set-text backdrop:bg-black/60"
    onClick={e => { if (e.target === e.currentTarget) close(); }}>
    <section className="p-4 text-left text-sm leading-relaxed [overflow-wrap:anywhere] sm:p-6">
      <header className="mb-3 flex items-start justify-between gap-2">
        <h2 id="lists-title" className="set-display text-2xl focus:outline-none" tabIndex={-1}>{title}</h2>
        <button type="button" className="set-btn-ghost -mr-2 -mt-2 grid size-11 shrink-0 place-items-center p-0"
          aria-label="Close lists" onClick={close}><X aria-hidden size={18}/></button>
      </header>
      {warning && <p role="alert" className="mb-2">{warning}</p>}
      {stale ? <p role="alert">Your lists changed on another device.{' '}
        <button type="button" className={action} onClick={refresh}>Load latest</button>
      </p> : deleting ? <>
        <p>Remove “{deleting.name}” from your devices? Pages, notebooks and watches stay in place.</p>
        <div className="mt-4 flex flex-wrap gap-4">
          <button type="button" data-keep className="set-btn min-h-11" disabled={pending}
            onClick={() => { confirm(undefined); warn(''); }}>Keep list</button>
          <button type="button" className={action + ' text-set-err'} disabled={pending} onClick={write}>
            {pending ? 'Removing…' : 'Remove list'}
          </button>
        </div>
      </> : <>
        {loading ? <p role="status">Loading lists…</p> : (error || !saved) && <p role="alert">
          {error instanceof ApiError && error.status === 403 ? 'Check your agent permissions.' : 'Couldn’t load your lists.'}{' '}
          <button type="button" className={action} onClick={reload}>Retry</button>
        </p>}
        {browse ? ready && saved && (!saved.lists.length ? <p role="status">No saved lists. Select sources and choose <b>Save list</b>.</p> : <>
          {selected.length > 0 && <p className="mb-2 text-set-dim">Opening a list replaces the current selection.</p>}
          <ul className="divide-y divide-set-border border-t border-set-border">
            {saved.lists.map(item => {
              const keys = listKeys(item);
              return <li key={item.id} className="flex items-center gap-1">
                <button type="button" className="flex min-w-0 flex-1 items-center gap-3 rounded-lg py-3 pr-1 text-left hover:bg-set-panel2"
                  aria-label={'Use ' + item.name} aria-describedby={'titles-' + item.id}
                  onClick={() => accept({ id: item.id, name: item.name, revision: saved.revision }, keys)}>
                  <Books list={item} catalog={catalog}/>
                  <span className="min-w-0 flex-1">
                    <span className="block text-base font-semibold">{item.name}</span>
                    <span id={'titles-' + item.id} className="text-set-dim">
                      {keys.map(key => catalog.get(key)?.title ?? 'Unavailable source').join(' · ')}
                    </span>
                  </span>
                  <ChevronRight size={16} aria-hidden className="shrink-0 text-set-dim"/>
                </button>
                <button type="button" className="set-btn-ghost grid size-11 shrink-0 place-items-center p-0"
                  aria-label={'Remove list ' + item.name} onClick={() => confirm(item)}>
                  <Trash2 aria-hidden size={16}/>
                </button>
              </li>;
            })}
          </ul>
        </>) : <form onSubmit={event => { event.preventDefault(); void write(); }}>
          <label className="mt-3 block font-medium">List name
            <input className="set-input mt-1.5 min-h-11 w-full text-base font-normal" required maxLength={64}
              autoComplete="off" ref={input} value={name} disabled={pending} onChange={e => { type(e.target.value); warn(''); }}/>
          </label>
          {duplicate && <p role="alert" className="mt-1">You already have a list with this name.</p>}
          <ul className="my-4 space-y-1">
            {selected.map(s => {
              const Icon = s.kind === 'page' ? FileText : BookOpen;
              return <li className="flex items-baseline gap-2" key={refKey(s)}>
                <Icon aria-hidden size={15} className="shrink-0 self-start text-set-dim mt-1"/>{s.title}
              </li>;
            })}
          </ul>
          <p className="text-set-dim">Private to you. SET saves the name and links only.</p>
          {full && <p role="alert" className="mt-2">You have 12 lists. Remove one to save another.</p>}
          <div className="mt-4 flex flex-wrap items-center gap-4">
            <button className="set-btn-primary min-h-11" type="submit" disabled={!ready || !name.trim() || duplicate || full || !selected.length}>
              {pending ? 'Saving…' : editing ? 'Update list' : 'Save list'}
            </button>
            {editing && <button type="button" className={action} disabled={pending}
              onClick={() => { type(''); saveAs(true); input.current?.focus(); }}>Save as new</button>}
            {full && <button type="button" className={action} onClick={refresh}>Manage lists</button>}
          </div>
        </form>}
      </>}
    </section>
  </dialog>;
}
