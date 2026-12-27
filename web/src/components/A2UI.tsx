import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { marked } from 'marked';
import { api, ApiError, getToken } from '../lib/api';
import { useCurrentDeck } from '../lib/useCurrentDeck';
import { ReviewedLesson } from './TrainingPreview';
import type { ProcedureLesson } from '../lib/procedureUpdate';
import AudioPlayer from './AudioPlayer';
import { workspaceItemPath } from '../lib/workspaceSearch';

/** A2UI-style declarative generative UI — agents emit component descriptors, this registry renders them. */

export interface A2UIComponent {
  type: 'card' | 'kv' | 'table' | 'quiz' | 'flashcards' | 'viewer3d' | 'form' | 'list' | 'image';
  props: Record<string, any>;
}

const md = (s: string) => ({ __html: marked.parse(s ?? '', { async: false }) as string });

export function A2UIRenderer({ component, onFormSubmit }: { component: A2UIComponent; onFormSubmit?: (values: Record<string, any>) => void }) {
  const { spaceId } = useParams();
  const navigate = useNavigate();
  const p = component.props ?? {};
  // An earlier conversation can contain an obsolete answer. Resolve linked
  // material under today's release and the reader's current permissions.
  if (typeof p.deckId === 'string' && (component.type === 'flashcards' || component.type === 'quiz' ||
    (component.type === 'card' && (p.kind === 'studyguide' || p.kind === 'audio'))))
    return <SavedStudy key={p.deckId} id={p.deckId} spaceId={spaceId} />;

  switch (component.type) {
    case 'card':
      return (
        <div className="set-card p-4 fadein">
          <div className="flex items-center gap-2 mb-1.5">
            <span className="text-xl">{p.icon ?? ''}</span>
            <h4 className="font-semibold text-white">{p.title}</h4>
          </div>
          {p.body && <div className="prose-set text-sm max-w-none" dangerouslySetInnerHTML={md(p.body)} />}
          {p.pageId && (
            <button className="set-btn mt-2 text-xs" onClick={() => navigate(`/app/space/${spaceId}/page/${p.pageId}`)}>
              Open page 
            </button>
          )}
        </div>
      );
    case 'kv':
      return (
        <div className="set-card p-3 fadein text-sm">
          {p.title && <h4 className="font-semibold text-white mb-2">{p.title}</h4>}
          <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
            {Object.entries(p.entries ?? {}).map(([k, v]) => (
              <React.Fragment key={k}>
                <span className="text-set-dim">{k}</span>
                <span>{String(v)}</span>
              </React.Fragment>
            ))}
          </div>
        </div>
      );
    case 'table':
      return (
        <div className="set-card p-3 fadein overflow-x-auto">
          {p.title && <h4 className="font-semibold text-white mb-2 text-sm">{p.title}</h4>}
          <table className="w-full text-xs">
            <thead>
              <tr>{(p.columns ?? []).map((c: string) => <th key={c} className="text-left border-b border-set-border py-1 pr-3 text-set-dim">{c}</th>)}</tr>
            </thead>
            <tbody>
              {(p.rows ?? []).map((row: any[], i: number) => (
                <tr key={i}>{row.map((cell, j) => <td key={j} className="border-b border-set-border/40 py-1 pr-3">{String(cell ?? '')}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'list':
      return (
        <div className="set-card p-3 fadein">
          {p.title && <h4 className="font-semibold text-white mb-2 text-sm">{p.title}</h4>}
          <div className="space-y-1">
            {(p.items ?? []).map((item: any, i: number) => (
              <button key={i}
                className="flex w-full items-center gap-2 px-2 py-1.5 rounded-md hover:bg-set-panel2 text-sm text-left"
                onClick={() => {
                  if (spaceId && ['page', 'notebook', 'database', 'model'].includes(item.kind)) {
                    navigate(workspaceItemPath(spaceId, item.kind, item.id));
                  }
                }}>
                <span>{item.icon}</span> <span className="flex-1 truncate">{item.title}</span>
                <span className="text-set-dim text-xs">{item.kind}</span>
              </button>
            ))}
          </div>
        </div>
      );
    case 'image': {
      // capture screenshots sit behind auth; <img> can't send headers, so
      // append the session token as a query param
      const src = typeof p.src === 'string' && p.src.startsWith('/api/')
        ? `${p.src}${p.src.includes('?') ? '&' : '?'}token=${encodeURIComponent(getToken())}`
        : p.src;
      return (
        <figure className="set-card p-3 fadein">
          {p.title && <h4 className="font-semibold text-white text-sm mb-2">{p.title}</h4>}
          <img src={src} alt={p.alt ?? 'capture'} className="rounded-lg border border-set-border max-h-96 w-auto" />
          {p.caption && <figcaption className="text-xs text-set-dim mt-1.5">{p.caption}</figcaption>}
        </figure>
      );
    }
    case 'form':
      return <A2Form props={p} onSubmit={onFormSubmit} />;
    case 'quiz':
      return <InlineQuiz props={p} />;
    case 'flashcards':
      return <InlineFlashcards props={p} />;
    case 'viewer3d':
      return (
        <div className="set-card p-4 fadein flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="text-xl"></span>
            <div>
              <div className="font-semibold text-white text-sm">{p.name ?? '3D Model'}</div>
              <div className="text-xs text-set-dim">Interactive 3D scene</div>
            </div>
          </div>
          <button className="set-btn text-xs" onClick={() => navigate(`/app/space/${spaceId}/model/${p.modelId}`)}>
            Open 3D viewer 
          </button>
        </div>
      );
    default:
      return <div className="text-xs text-set-dim set-card p-2">Unknown component: {component.type}</div>;
  }
}

import React from 'react';

function A2Form({ props, onSubmit }: { props: any; onSubmit?: (v: Record<string, any>) => void }) {
  const [values, setValues] = useState<Record<string, any>>({});
  return (
    <div className="set-card p-4 fadein space-y-2">
      <h4 className="font-semibold text-white text-sm">{props.title ?? 'Form'}</h4>
      {(props.fields ?? []).map((f: any) => (
        <label key={f.name} className="block text-sm">
          <span className="text-set-dim text-xs">{f.label}</span>
          {f.type === 'select' ? (
            <select className="set-input mt-0.5" value={values[f.name] ?? ''} onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}>
              <option value="">—</option>
              {(f.options ?? []).map((o: string) => <option key={o}>{o}</option>)}
            </select>
          ) : (
            <input
              className="set-input mt-0.5"
              type={f.type === 'number' ? 'number' : 'text'}
              value={values[f.name] ?? ''}
              onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
            />
          )}
        </label>
      ))}
      <button className="set-btn-primary" onClick={() => onSubmit?.(values)}>{props.submitLabel ?? 'Submit'}</button>
    </div>
  );
}

export function InlineQuiz({ props, lessons }: { props: any; lessons?:ProcedureLesson[] }) {
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const questions = useRef<HTMLDivElement>(null);
  const items: any[] = props.items ?? [];
  const score = items.reduce((s, it, i) => s + (answers[i] === it.answerIndex ? 1 : 0), 0);
  const answered = Object.keys(answers).length;
  function restart(missedOnly: boolean) {
    const keep: Record<number,number> = {};
    if (missedOnly) items.forEach((item,i)=>{
      if (item.answerIndex===answers[i]) keep[i]=answers[i];
    });
    setAnswers(keep);
    requestAnimationFrame(()=>questions.current?.querySelector<HTMLButtonElement>('[data-choice]:enabled')?.focus());
  }
  return (
    <div ref={questions} className="set-card p-4 fadein space-y-3">
      <h4 className="font-semibold text-set-text text-sm">
        {lessons ? 'Practice' : props.title ?? 'Quiz'}{' '}
        {answered > 0 && <span className="text-set-dim font-normal">
          {lessons ? `· ${answered} of ${items.length} answered` : `— ${score}/${items.length}`}
        </span>}
      </h4>
      {items.map((it, i) => (
        <div key={i}>
          <div className="text-sm mb-1">{i + 1}. {it.question}</div>
          <div className="grid gap-1">
            {it.options.map((opt: string, j: number) => {
              const chosen = answers[i] === j;
              const correct = j === it.answerIndex;
              const revealed = answers[i] !== undefined;
              return (
                <button
                  key={j}
                  data-choice
                  disabled={revealed}
                  className={`min-h-11 text-left text-sm px-2.5 py-1.5 rounded-lg border transition-colors ${
                    revealed && correct ? 'border-green-500/60 bg-green-500/10 text-set-ok'
                    : revealed && chosen ? 'border-red-500/60 bg-red-500/10 text-set-err'
                    : 'border-set-border hover:border-set-accent/50 hover:bg-set-panel2'
                  }`}
                  onClick={() => setAnswers((a) => ({ ...a, [i]: j }))}
                >
                  {opt}
                </button>
              );
            })}
          </div>
          {answers[i] !== undefined && it.explanation && (
            <div className="text-xs text-set-dim mt-1"> {it.explanation}</div>
          )}
          {answers[i] !== undefined && lessons?.[i] && <>
            <p role="status" className="mt-2 text-sm font-medium">
              {answers[i]===it.answerIndex?'Correct':'Review the answer · '+it.options[it.answerIndex]}
            </p>
            <ReviewedLesson lesson={lessons[i]}/>
          </>}
        </div>
      ))}
      {!!lessons && answered>0 && answered===items.length && <div className="border-t border-set-border pt-3">
        <p role="status" className="text-sm font-medium">{score} of {items.length} correct in this tab</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {score<items.length && <button type="button" className="set-btn min-h-11 text-sm" onClick={()=>restart(true)}>
            Retry missed questions
          </button>}
          <button type="button" className="set-btn-ghost min-h-11 text-sm" onClick={()=>restart(false)}>Practice again</button>
        </div>
      </div>}
    </div>
  );
}

export function InlineFlashcards({ props, lessons, standalone }: {
  props: { cards?: { front: string; back: string }[]; title?: string; deckId?: string };
  lessons?: ProcedureLesson[]; standalone?: boolean;
}) {
  const [idx, setIdx] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [closed, setClosed] = useState(false);
  const next = useRef<HTMLButtonElement>(null);
  const focusNext = useRef(false);
  const cards = props.cards ?? [];

  useEffect(() => {
    if (focusNext.current) next.current?.focus();
    focusNext.current = false;
  }, [idx]);

  if (closed) return <p role="alert">This card is no longer available. Check My Tasks for current work.</p>;
  if (!cards.length) return <p className="text-sm text-set-dim">No cards in this deck.</p>;
  const card = cards[idx];
  const grade = async (rating: number) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      if (props.deckId) await api.post('/decks/' + props.deckId + '/review', { itemIndex: idx, grade: rating });
      focusNext.current = true;
      setFlipped(false);
      setIdx(i => i + 1);
    } catch (err) {
      if (err instanceof ApiError && [403, 404, 409].includes(err.status)) setClosed(true);
      else setError('Couldn’t confirm your rating. Check your connection and try again.');
    } finally { setBusy(false); }
  };

  return <section aria-label="Flashcards" className="space-y-3 [overflow-wrap:anywhere]">
    <div className="flex flex-wrap items-baseline justify-between gap-1 text-sm">
      {!standalone && <h4 className="font-semibold">{props.title || 'Flashcards'}</h4>}
      <p role="status" className="tabular-nums text-set-dim">
        {card ? 'Card ' + (idx + 1) + ' of ' + cards.length : cards.length + (cards.length === 1 ? ' card reviewed' : ' cards reviewed')}
        {busy && ' · Saving…'}
      </p>
    </div>
    <div aria-hidden className="h-1 overflow-hidden rounded-full bg-set-panel2">
      <div className="h-full bg-set-accent" style={{ width: 100 * idx / cards.length + '%' }}/>
    </div>
    {card ? <>
      <button type="button" ref={next} disabled={busy} aria-expanded={flipped} onClick={() => setFlipped(f => !f)}
        className="set-card flex min-h-48 w-full flex-col items-start gap-5 p-5 text-left hover:border-set-accent/60 sm:p-6">
        <span className="text-sm text-set-dim">{flipped ? 'Answer' : 'Question'}</span>
        <span className="my-auto whitespace-pre-line text-lg font-medium leading-relaxed">{flipped ? card.back : card.front}</span>
        <span className="text-sm font-medium text-set-accent">{flipped ? 'Show question' : 'Show answer'}</span>
      </button>
      {flipped && <>
        <fieldset disabled={busy} className="grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-4">
          <legend className="sr-only">Rate your recall</legend>
          {['Again', 'Hard', 'Good', 'Easy'].map((label, rating) =>
            <button type="button" className="set-btn min-h-11 text-sm" key={label} onClick={() => grade(rating)}>{label}</button>)}
        </fieldset>
        <ReviewedLesson key={idx} lesson={lessons?.[idx]}/>
      </>}
      {error && <p role="alert" className="text-sm text-set-err">{error}</p>}
    </> : <button type="button" className="set-btn min-h-11" ref={next} onClick={() => {
      focusNext.current = true;
      setIdx(0);
    }}>Review again</button>}
  </section>;
}

function SavedStudy({ id, spaceId }: { id: string; spaceId?: string }) {
  const { deck, error, reload } = useCurrentDeck(id);
  if (error || (deck?.space_id && deck.space_id !== spaceId)) return <p className="text-sm" role="alert">
    Study material unavailable. <button className="set-btn min-h-11" onClick={reload}>Retry</button>
  </p>;
  if (!deck) return <p role="status" className="text-sm">Checking current material…</p>;
  const items = deck.items ?? {};
  if (deck.kind === 'flashcards') return <InlineFlashcards lessons={deck.procedure?.lessons} props={{ deckId: id, title: deck.title, cards: items.cards ?? items }} />;
  const bank = items.items ?? items;
  if (deck.kind === 'quiz' && Array.isArray(bank) && bank.every(q => Array.isArray(q?.options) && Number.isInteger(q.answerIndex)))
    return <InlineQuiz lessons={deck.procedure?.lessons} props={{ title: deck.title, items: bank }} />;
  return <section className="set-card p-4 text-sm">
    <h4 className="font-semibold">{deck.title}</h4>
    {deck.kind === 'studyguide' && <p className="line-clamp-6 whitespace-pre-wrap">{items.markdown?.slice(0,900)}</p>}
    {deck.kind === 'audio' && <AudioPlayer segments={items.segments ?? []} lessons={deck.procedure?.lessons} />}
    <Link className="inline-flex min-h-11 items-center underline" to={'/app/space/' + spaceId + '/notebook/none/deck/' + id}>
      {deck.kind === 'quiz' ? 'Open quiz' : 'Open material'}
    </Link>
  </section>;
}
