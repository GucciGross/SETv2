import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, ApiError } from '../../lib/api';
import { uuid } from '../../lib/utils';
import { studioPath, type H5PActivity, type Placement } from './api';

export interface NotebookSource { id: string; name: string; status: string }
type Card = { question: string; answer: string };
type Review = { origin: NonNullable<H5PActivity['cardSource']>; excerpt: string; truncated: boolean; cards: Card[] };

export function SourceCards({ spaceId, placement, sources = [], onCancel }: {
  spaceId: string; placement: Placement; sources?: NotebookSource[]; onCancel: () => void;
}) {
  const navigate = useNavigate();
  const base = '/spaces/' + spaceId + '/h5p';
  const notebook = placement.kind === 'notebook';
  const [selected, setSelected] = useState('');
  const sourceId = selected || sources.find(source => source.status === 'ready')?.id || '';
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

  useEffect(() => {
    if (notebook && !sourceId) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ kind: placement.kind, id: placement.id });
    if (notebook) params.set('sourceId', sourceId);
    setBusy(true);
    setError('');
    api.get<Review>(base + '/card-source?' + params, controller.signal).then(data => {
      if (controller.signal.aborted) return;
      setReview(data);
      setStale(false);
      if (!edited.current) {
        setTitle((data.origin.title + ' · Recall cards').slice(0, 160));
        setCards(data.cards);
      }
    }).catch(reason => {
      if (!controller.signal.aborted) setError(reason.message);
    }).finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [base, placement.kind, placement.id, notebook, sourceId, refresh]);

  const save = async () => {
    if (!review || busy || stale) return;
    const input = { source: notebook ? { ...placement, sourceId } : placement, revision: review.origin.revision, title, cards };
    const body = JSON.stringify(input);
    if (request.current?.body !== body) request.current = { body, id: uuid() };
    setBusy(true);
    setError('');
    try {
      const { activity } = await api.post<{ activity: H5PActivity }>(base + '/from-source', { ...input, requestId: request.current.id });
      navigate(studioPath(spaceId, activity.id) + '?preview=1');
    } catch (reason) {
      setUncertain(!(reason instanceof ApiError) || reason.status >= 500);
      setStale(reason instanceof ApiError && reason.status === 409);
      setError(reason instanceof Error ? reason.message : 'Could not save the draft.');
    } finally { setBusy(false); }
  };

  return <form aria-label="Make recall cards" className="mb-5 space-y-4 text-sm min-w-0" onSubmit={e => { e.preventDefault(); void save(); }}>
    {notebook && <label className="block font-medium">Notebook source
      <select className="set-input w-full min-h-11 mt-1" disabled={busy || uncertain} value={sourceId} onChange={e => {
        if (edited.current && !confirm('Discard your edits and start from this source?')) return;
        edited.current = false;
        setReview(undefined);
        setSelected(e.target.value);
      }}>
        {!sourceId && <option value="">Add a text source or wait for indexing</option>}
        {sources.map(source => <option key={source.id} value={source.id} disabled={source.status !== 'ready'}>
          {source.name}{source.status !== 'ready' ? ' · ' + source.status : ''}
        </option>)}
      </select>
    </label>}
    {busy && <p role="status">{review && !stale ? 'Saving draft…' : 'Reading saved text…'}</p>}
    {error && <div role="alert" className="text-set-warn">
      {error} {uncertain && 'Your edits are here. Retry this save to avoid a duplicate.'}
      {(!review || stale) && <button type="button" className="set-btn ml-2" onClick={() => setRefresh(n => n + 1)}>Refresh excerpt</button>}
    </div>}
    {review && <>
      <div className="border-l-2 border-set-accent pl-3">
        <p className="text-xs text-set-dim">{review.origin.releaseId ? 'Approved lesson' : 'Saved text'}{review.truncated && ' · First 20,000 characters'}</p>
        <blockquote tabIndex={0} className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap break-words leading-relaxed">{review.excerpt}</blockquote>
      </div>
      <fieldset className="space-y-3 min-w-0" disabled={busy || uncertain} onChange={() => { edited.current = true; }}>
        <label className="block font-medium">Activity title<input className="set-input w-full min-h-11 mt-1" value={title} maxLength={160} required onChange={e => setTitle(e.target.value)} /></label>
        {cards.map((card, i) => <div className="grid gap-3 sm:grid-cols-2" key={i}>
          {(['question', 'answer'] as const).map(field => <label className="min-w-0" key={field}>
            {field === 'question' ? 'Question' : 'Answer'} {i + 1}
            <textarea className="set-input w-full mt-1 max-md:text-base" rows={3} maxLength={field === 'question' ? 500 : 1000} required
              value={card[field]} onChange={e => setCards(cards.map((item, j) => i === j ? { ...item, [field]: e.target.value } : item))} />
          </label>)}
          {cards.length > 1 && <button type="button" className="set-btn-ghost text-xs justify-self-start" onClick={() => {
            edited.current = true;
            setCards(cards.filter((_, j) => i !== j));
          }}>Remove card {i + 1}</button>}
        </div>)}
        {cards.length < 12 && <button type="button" className="set-btn" onClick={() => {
          edited.current = true;
          setCards([...cards, { question: '', answer: '' }]);
        }}>Add card</button>}
      </fieldset>
      <p className="text-set-dim">Check both sides against the source. Only authors can see the draft until you publish it.</p>
    </>}
    <div className="flex flex-wrap gap-2">
      {review && <button className="set-btn-primary min-h-11" disabled={busy || stale || !title.trim() || cards.some(c => !c.question.trim() || !c.answer.trim())}>
        {uncertain ? 'Retry save' : 'Save and preview cards'}
      </button>}
      <button type="button" className="set-btn-ghost min-h-11" disabled={busy} onClick={onCancel}>Cancel</button>
    </div>
  </form>;
}
