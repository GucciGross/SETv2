import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, ApiError } from '../../lib/api';
import type { CardTarget } from '../../lib/cardTargets';
import { uuid } from '../../lib/utils';
import { RecallDeck, type Card } from './RecallDeck';
import { studioPath, type H5PActivity, type Placement } from './api';

export interface NotebookSource { id: string; name: string; status: string }
export type Review = { notebook?: string; origin: NonNullable<H5PActivity['cardSource']>; excerpt: string; truncated: boolean; cards: Card[] };

type Input = { spaceId: string; mode?: 'remake' | 'passage'; onCancel: () => void; leaveWarning: MutableRefObject<string> } & (
  | { placement: Placement; sources?: NotebookSource[]; choices?: never }
  | { choices: CardTarget[]; placement?: never; sources?: never }
);

export function SourceCards({ spaceId, mode, placement: target, sources = [], choices, onCancel, leaveWarning }: Input) {
  const navigate = useNavigate();
  const base = '/spaces/' + spaceId + '/h5p';
  const [selected, setSelected] = useState('');
  const choice = choices?.[Number(selected)] ?? choices?.[0];
  const chunkId = choice?.chunkId;
  const placement = choice ? { kind: choice.kind, id: choice.id } : target!;
  const notebook = placement.kind === 'notebook';
  const sourceId = choice ? choice.sourceId ?? '' : selected || sources.find(source => source.status === 'ready')?.id || '';
  const form = useRef<HTMLFormElement>(null);
  const [review, setReview] = useState<Review>();
  const [cards, setCards] = useState<Card[]>([]);
  const [title, setTitle] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [stale, setStale] = useState(false);
  const request = useRef<{ body: string; id: string }>();
  const edited = useRef(false);
  const alert = useRef<HTMLDivElement>(null);
  const excerpt = useRef<HTMLDetailsElement>(null);

  // Share the route's existing blocker. Registering another one would
  // disable protection for unsaved page text or a notebook rename.
  const warning = uncertain || (busy && request.current)
    ? 'The draft may already exist. Leave without confirming the save?'
    : edited.current ? 'Discard your card edits?' : '';
  useLayoutEffect(() => {
    leaveWarning.current = warning;
    if (!warning) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => { leaveWarning.current = ''; window.removeEventListener('beforeunload', warn); };
  }, [leaveWarning, warning]);
  useEffect(() => {
    if (!error) return;
    if (stale && excerpt.current) excerpt.current.open = true;
    alert.current?.focus({ preventScroll: true });
    alert.current?.scrollIntoView({ block: 'nearest' });
  }, [error, stale]);

  useEffect(() => {
    if (notebook && !sourceId) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ kind: placement.kind, id: placement.id });
    if (notebook) params.set('sourceId', sourceId);
    if (chunkId) params.set('chunkId', chunkId);
    setBusy(true);
    setError('');
    api.get<Review>(base + '/card-source?' + params, controller.signal).then(data => {
      if (controller.signal.aborted) return;
      if (data.origin?.chunkId !== chunkId) throw new Error('Passage mismatch');
      setReview(data);
      setStale(false);
      if (!edited.current) {
        setTitle(mode === 'remake' ? data.origin.title.slice(0, 144) + ' · Updated cards' : (data.origin.title + ' · Recall cards').slice(0, 160));
        setCards(data.cards);
      }
    }).catch(reason => {
      if (!controller.signal.aborted) setError(reason instanceof ApiError ? reason.message : 'Couldn’t load the saved text.');
    }).finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [base, placement.kind, placement.id, notebook, sourceId, chunkId, refresh, mode]);

  const valid = !!title.trim() && cards.length > 0 && cards.every(c => c.question.trim() && c.answer.trim());
  const save = async () => {
    if (!review || busy || stale || !valid) return;
    const input = { source: notebook ? { ...placement, sourceId, chunkId } : placement, revision: review.origin.revision, title, cards };
    const body = JSON.stringify(input);
    if (request.current?.body !== body) request.current = { body, id: uuid() };
    setBusy(true);
    setError('');
    try {
      const { activity } = await api.post<{ activity: H5PActivity }>(base + '/from-source', { ...input, requestId: request.current.id });
      if (!form.current?.isConnected) return;
      edited.current = false;
      leaveWarning.current = '';
      setUncertain(false);
      navigate(studioPath(spaceId, activity.id) + '?preview=1');
    } catch (reason) {
      const unknown = !(reason instanceof ApiError) || reason.status >= 500;
      setUncertain(unknown);
      setStale(reason instanceof ApiError && reason.status === 409);
      setError(unknown ? 'SET couldn’t confirm the save.' : reason.message);
    } finally { setBusy(false); }
  };

  const options = choices?.map((choice, i) => ({
    id: String(i), name: (choice.kind === 'page' ? 'Page' : choice.chunkId ? 'Matched passage' : 'Original source') + ' · ' + choice.title, status: 'ready',
  })) ?? sources;
  return <form ref={form} aria-label="Make recall cards" className="mb-5 space-y-4 text-sm min-w-0" onSubmit={e => { e.preventDefault(); void save(); }}>
    {!mode && (notebook || choices) && <label className="block min-w-0 font-medium">{choices ? 'Source' : 'Notebook source'}
      <select className="set-input mt-1 min-h-11 w-full max-w-full !text-base font-normal" disabled={busy || uncertain}
        value={choices ? selected || '0' : sourceId} onChange={e => {
        if (edited.current && !confirm('Discard your edits and start from this source?')) return;
        edited.current = false;
        setStale(false);
        request.current = undefined;
        setReview(undefined);
        setSelected(e.target.value);
      }}>
        {!choices && !sourceId && <option value="">Add a text source or wait for indexing</option>}
        {options.map(source => <option key={source.id} value={source.id} disabled={source.status !== 'ready'}>
          {source.name}{source.status !== 'ready' ? ' · ' + source.status : ''}
        </option>)}
      </select>
    </label>}
    {busy && <p role="status">{review && !stale ? 'Saving draft…' : 'Reading saved text…'}</p>}
    {error && <div ref={alert} tabIndex={-1} role="alert"
      className="flex flex-wrap items-center gap-3 rounded-xl border border-set-warn/50 p-3 text-set-warn">
      <p className="min-w-0 flex-1 basis-52 break-words">{error} {uncertain && 'Retry this save to avoid a duplicate.'}</p>
      {uncertain && <button type="submit" className="set-btn-primary min-h-11" disabled={busy}>Retry save</button>}
      {(!review || stale) && <button type="button" className="set-btn min-h-11" onClick={() => setRefresh(n => n + 1)}>Refresh excerpt</button>}
    </div>}
    {review && <>
      <details ref={excerpt} className="border-l-2 border-set-accent pl-3">
        <summary className="cursor-pointer py-2 text-set-accent">
          {review.origin.releaseId ? 'View approved lesson' : chunkId ? 'View indexed passage' : notebook ? 'View original text' : 'View saved text'}{review.truncated && ' · First 20,000 characters'}
        </summary>
        <blockquote tabIndex={0} className="mt-1 max-h-44 overflow-auto whitespace-pre-wrap break-words leading-relaxed">{review.excerpt}</blockquote>
      </details>
      <fieldset className="min-w-0 space-y-4" disabled={busy || uncertain}>
        <label className="block font-medium">Activity title
          <input className="set-input mt-1 min-h-11 w-full !text-base font-normal" value={title} maxLength={160} required
            onChange={e => { edited.current = true; setTitle(e.target.value); }}/>
        </label>
        <RecallDeck key={chunkId || sourceId || placement.id} cards={cards} onChange={next => {
          edited.current = true;
          setCards(next);
        }}/>
      </fieldset>
      <p className="text-set-dim">Check both sides against the source. Only authors can see the draft until you publish it.</p>
    </>}
    <div className="flex flex-wrap gap-2">
      {review && !uncertain && <button className="set-btn-primary min-h-11" disabled={busy || stale || !valid}>
        Save and preview cards
      </button>}
      <button type="button" className="set-btn-ghost min-h-11" disabled={busy} onClick={() => {
        if (warning && !confirm(warning)) return;
        leaveWarning.current = '';
        onCancel();
      }}>Cancel</button>
    </div>
  </form>;
}
