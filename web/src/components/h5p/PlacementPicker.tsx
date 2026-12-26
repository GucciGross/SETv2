import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, Check, Plus, Search, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../../lib/api';
import { pathUrl } from '../../lib/learningPaths';
import { useApiResource } from '../../lib/useApiResource';
import { useApp } from '../../stores/app';
import GuideMark from '../onboarding/GuideMark';
import { Landscape, useHomeScene } from '../scenery/Landscape';
import { activityApi, type H5PActivity } from './api';
import { useSearchPending } from './useActivitySearch';

type Path = { pathId: string; title: string; createdAt: string; lessonCount: number; attached: boolean };
type Results = { paths: Path[]; publishedRevision: number | null; nextOffset?: number };
type Props = { activity: H5PActivity; close: () => void; review: () => void };
const date = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

export default function PlacementPicker({ activity, close, review }: Props) {
  const { spaceId, id, publishedRevision } = activity;
  const userId = useApp(s => s.user?.id);
  const { scene } = useHomeScene(userId ?? '', spaceId);
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, search] = useState('');
  const [offset, page] = useState(0);
  const [adding, setAdding] = useState('');
  const [added, setAdded] = useState<Path>();
  const [failed, setFailed] = useState('');
  const [unavailable, setUnavailable] = useState(false);
  const [changed, setChanged] = useState(false);
  const term = query.trim();
  const waiting = useSearchPending(term);
  const params = new URLSearchParams({ search: term, offset: String(offset) });
  const url = '/spaces/' + spaceId + '/h5p/activities/' + id + '/paths?' + params;
  const { data, loading, error, reload } = useApiResource<Results>(waiting || added ? null : url);
  const conflict = changed || data && data.publishedRevision !== publishedRevision;
  const paths = data?.paths ?? [];
  const pending = waiting || loading;

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    element.querySelector('h2')?.focus({ preventScroll: true });
    return () => element.close();
  }, []);
  useLayoutEffect(() => {
    if (added || conflict || unavailable) {
      dialog.current?.scrollTo(0, 0);
      dialog.current?.querySelector<HTMLElement>('[data-next]')?.focus({ preventScroll: true });
    }
  }, [added, conflict, unavailable]);

  async function attach(path: Path) {
    if (!publishedRevision || adding || path.attached || pending || error || conflict ||
        useApp.getState().currentSpaceId !== spaceId) return;
    setAdding(path.pathId);
    setFailed('');
    try {
      await api.put(activityApi(id, '/placements'), {
        kind: 'path', id: path.pathId, expectedPublishedRevision: publishedRevision,
      });
      setAdded(path);
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 409) setChanged(true);
      else if (reason instanceof ApiError && [403, 404].includes(reason.status)) setUnavailable(true);
      else setFailed(path.pathId);
    } finally { setAdding(''); }
  }

  const changePage = (index: number) => {
    page(index);
    setFailed('');
    dialog.current?.scrollTo(0, 0);
    dialog.current?.querySelector('input')?.focus({ preventScroll: true });
  };
  return <dialog ref={dialog} aria-labelledby="pick-path" onKeyDown={e => e.stopPropagation()}
    onCancel={close} onClick={e => { if (e.target === e.currentTarget) close(); }}
    className="set-card m-auto max-h-[calc(100dvh-1.5rem)] w-[min(34rem,calc(100%-1.5rem))] max-w-none overflow-y-auto overscroll-contain p-0 text-left text-set-text backdrop:bg-black/60">
    <div className="space-y-4 p-4 text-sm [overflow-wrap:anywhere] sm:p-6">
      <header className="flex items-start gap-3">
        <GuideMark goal="train"/>
        <div className="min-w-0 flex-1">
          <h2 id="pick-path" tabIndex={-1} className="set-display text-2xl focus:outline-none">
            {added ? 'Added to learning path' : 'Add to learning path'}
          </h2>
          <p className="mt-1 text-set-dim">{activity.title} · <span className="whitespace-nowrap">Revision {publishedRevision}</span></p>
        </div>
        <button type="button" aria-label="Close" className="set-btn-ghost -mr-2 -mt-2 grid size-11 shrink-0 place-items-center p-0"
          onClick={close}><X aria-hidden size={18}/></button>
      </header>
      {added ? <Landscape scene={scene}>
        <p role="status" className="set-display text-2xl">{added.title}</p>
        <p className="my-2">Assignments haven’t changed.</p>
        <Link data-next className="set-btn-primary mt-1 inline-flex min-h-11 items-center gap-2"
          to={pathUrl(spaceId, added.pathId)}>Open learning path <ArrowRight aria-hidden size={16}/></Link>
      </Landscape> : conflict ? <div role="alert" className="space-y-3">
        <p>The publication changed. Check the latest revision before adding it.</p>
        <button type="button" data-next className="set-btn min-h-11" onClick={review}>Review activity</button>
      </div> : unavailable ? <div role="alert">
        <p>The path or activity is no longer available to you.</p>
        <button type="button" data-next className="set-btn mt-3 min-h-11" onClick={() => {
          setUnavailable(false);
          reload();
        }}>Refresh paths</button>
      </div> : <>
        <p className="leading-relaxed">Future publications update this live path. Assignments and saved editions stay the same.</p>
        <label className="relative block">
          <Search aria-hidden size={17} className="pointer-events-none absolute left-3 top-3.5 text-set-dim"/>
          <input type="search" aria-label="Search learning paths" placeholder="Search learning paths" disabled={!!adding}
            maxLength={160} className="set-input min-h-11 w-full !pl-10 !text-base" value={query}
            onChange={e => { search(e.target.value); page(0); setFailed(''); }}/>
        </label>
        {pending ? <p role="status">Loading paths…</p>
          : error ? <p role="alert">Couldn’t load learning paths. <button className="set-btn min-h-11" onClick={reload}>Retry</button></p>
          : !paths.length ? <div role="status">
            {term ? 'No matching paths.' : offset ? 'No more paths.' : 'No learning paths with lessons yet.'}{' '}
            {term ? <button className="min-h-11 underline" onClick={() => { search(''); changePage(0); }}>Clear search</button> :
              <Link className="inline-flex min-h-11 items-center underline" to={pathUrl(spaceId)}>Open Learning Paths</Link>}
          </div>
          : <ul aria-label="Learning paths" className="divide-y divide-set-border border-y border-set-border">
            {paths.map(path => <li key={path.pathId} className="py-2">
              <div className="flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <Link to={pathUrl(spaceId, path.pathId)} className="font-semibold hover:underline">{path.title}</Link>
                  <p className="mt-0.5 text-xs text-set-dim">
                    {path.lessonCount} {path.lessonCount === 1 ? 'lesson' : 'lessons'} · {date.format(new Date(path.createdAt))}
                  </p>
                </div>
                {path.attached ? <Link className="inline-flex min-h-11 shrink-0 items-center gap-1.5 text-set-accent hover:underline"
                  to={pathUrl(spaceId, path.pathId)} aria-label={'Open ' + path.title}>
                  <Check size={16} aria-hidden/>Added
                </Link> : <button type="button" className="set-btn inline-flex min-h-11 shrink-0 items-center gap-1"
                  disabled={!!adding} aria-label={(failed === path.pathId ? 'Retry adding to ' : 'Add to ') + path.title}
                  onClick={() => void attach(path)}>
                  <Plus aria-hidden size={15}/>{adding === path.pathId ? 'Adding…' : failed === path.pathId ? 'Retry' : 'Add'}
                </button>}
              </div>
              {failed === path.pathId && <p role="alert" className="mt-1 text-set-warn">
                Couldn’t confirm the change. Retry to add it to this path.
              </p>}
            </li>)}
          </ul>}
        {!pending && !error && (!!offset || data?.nextOffset !== undefined) && <nav aria-label="Path results" className="flex justify-between gap-3">
          <button className="set-btn min-h-11" disabled={!offset || !!adding} onClick={() => changePage(Math.max(0, offset - 8))}>Previous</button>
          <button className="set-btn min-h-11" disabled={data?.nextOffset === undefined || !!adding} onClick={() => { if (data?.nextOffset !== undefined) changePage(data.nextOffset); }}>Next</button>
        </nav>}
      </>}
    </div>
  </dialog>;
}
