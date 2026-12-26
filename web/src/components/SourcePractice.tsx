import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, BookOpenCheck, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useApp } from '../stores/app';
import { api, ApiError } from '../lib/api';
import { canFind, type QuestionSource } from '../lib/sourceQuestion';
import { practiceCards, practicePath, type PracticeCard, type RoundTarget } from '../lib/sourceRound';
import GuideMark from './onboarding/GuideMark';
import PracticeRound from './PracticeRound';

type Props = { spaceId: string; sources: QuestionSource[] } & (
  | { topic?: string; loading?: boolean; passages?: false; cards?: never }
  | { passages: true; cards: unknown; topic?: never; loading?: never; roundKey?: string;
      from: { workId: string; version: number } | { brief: true }; brief?: boolean; onSaved?: () => void }
);

export default function SourcePractice(props: Props) {
  const { spaceId, sources, passages, loading } = props;
  const userId = useApp(s => s.user?.id);
  const current = useApp(s => s.currentSpaceId);
  const topic = props.topic?.trim();
  const invalid = !!topic && !canFind(topic);
  const saved = passages ? practiceCards(spaceId, props.cards, sources) : undefined;
  const [session, show] = useState<{ cards?: PracticeCard[]; target?: RoundTarget; error?: string; userId: string; spaceId: string }>();
  const [paused, pause] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), [spaceId, userId]);
  function finish() {
    pending.current?.abort();
    show(undefined);
  }
  // Start on a member action only. Session remounts and focus reloads
  // must not request more text or silently retry a failed load.
  function start() {
    if (!userId || current !== spaceId || invalid || loading) return;
    const identity = { userId, spaceId };
    pause(false);
    const target = props.passages && props.roundKey
      ? { from: props.from, roundKey: props.roundKey } : undefined;
    show({ ...identity, cards: saved, target });
    if (saved) return;
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    const { signal } = controller;
    const from = { sources: sources.map(({ kind, id }) => ({ kind, id })), topic: topic || undefined };
    api.post<{ cards: unknown; roundKey?: string }>(practicePath(spaceId), from, signal).then(data => {
      if (signal.aborted) return;
      const cards = practiceCards(spaceId, data.cards, sources);
      const target = data.roundKey ? { roundKey: data.roundKey, from } : undefined;
      show(cards ? { ...identity, cards, target } : { ...identity, error: 'Couldn’t verify the sources for this round.' });
    }).catch(e => {
      if (signal.aborted) return;
      const error = e instanceof ApiError && [403, 404, 409].includes(e.status)
        ? 'A source or your access changed. Check the selection and try again.'
        : 'Couldn’t load practice. Try again.';
      show({ ...identity, error });
    });
  }

  if (!userId || current !== spaceId || !sources.length || (passages && !saved?.length)) return null;

  return <>
    {passages ? <button type="button" aria-haspopup="dialog" onClick={start}
      className={props.brief
        ? 'group my-2 flex w-full items-center gap-2 rounded-xl border border-set-border bg-set-panel px-3 py-2 text-left hover:border-set-accent'
        : 'mt-2 inline-flex min-h-11 items-center gap-2 font-medium text-set-accent hover:underline'}>
      {props.brief ? <>
        <GuideMark goal="study"/>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold group-hover:underline">Practice this brief</span>
          <span className="text-[13px] text-set-dim">{saved?.length} {saved?.length === 1 ? 'card' : 'cards'} · Ungraded</span>
        </span>
        <ArrowRight className="shrink-0 text-set-accent" size={17} aria-hidden/>
      </> : <><BookOpenCheck size={16} aria-hidden/>Practice these passages</>}
    </button> : <>
      <div className="my-3 flex flex-wrap items-center justify-between gap-2">
        <span className="text-set-dim">Up to 5 cards · No AI or grades</span>
        <button type="button" aria-haspopup="dialog" className="set-btn-primary inline-flex min-h-11 items-center gap-2"
          disabled={invalid || loading} onClick={start}>
          <BookOpenCheck size={16} aria-hidden/>Start practice
        </button>
      </div>
      {invalid && <p role="status" className="mb-2 text-set-dim">Use 2–120 characters for keywords, or leave the field empty.</p>}
    </>}
    {paused && <span role="status" className="block text-sm">
      Practice saved in <Link className="inline-flex min-h-11 items-center font-semibold underline"
        to={'/app/space/' + spaceId + '/tasks'}>My Tasks</Link>
    </span>}
    {session && session.userId === userId && session.spaceId === spaceId &&
      <PracticeSession cards={session.cards} target={session.target} error={session.error} topic={topic}
        finish={finish} retry={start} saved={() => {
          finish();
          if (props.passages && props.onSaved) props.onSaved();
          else pause(true);
        }}/>}
  </>;
}

export function PracticeSession({ cards, target, error, topic, finish, retry, saved, currentBrief }: {
  cards?: PracticeCard[]; target?: RoundTarget; error?: string; topic?: string;
  finish: () => void; saved: () => void; retry?: () => void; currentBrief?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);

  return <dialog ref={dialog} aria-labelledby={title} className="set-card m-auto max-h-[calc(100dvh-1.5rem)] w-[min(32rem,calc(100%-1.5rem))] max-w-none overflow-y-auto overscroll-contain p-0 text-left text-set-text backdrop:bg-black/60"
    onCancel={event => { event.stopPropagation(); finish(); }}
    onKeyDown={event => event.stopPropagation()} onClick={event => {
      if (event.currentTarget === event.target || event.target instanceof Element && event.target.closest('a[href]')) finish();
    }}>
    <div className="min-w-0 p-4 text-sm leading-relaxed [overflow-wrap:anywhere] sm:p-6">
      <div className="mb-3 flex items-start justify-between gap-3">
        <h2 id={title} className="set-display text-2xl">Quick practice</h2>
        <button type="button" aria-label="End practice" className="set-btn-ghost -mr-2 -mt-2 grid size-11 shrink-0 place-items-center p-0"
          onClick={finish}><X size={18}/></button>
      </div>
      {error ? <div role="alert">{error}
        {currentBrief && <Link to={currentBrief} className="mt-3 flex min-h-11 items-center gap-2 font-semibold text-set-accent hover:underline">
          Open current brief<ArrowRight size={16} aria-hidden/>
        </Link>}
        {retry && <button type="button" className="set-btn ml-2 min-h-11" onClick={retry}>Retry</button>}
      </div> : !cards ? <p role="status">Finding source sentences…</p> :
        cards.length ? <PracticeRound cards={cards} target={target} saved={saved} finish={finish}/> : <>
          <p role="status">{topic ? 'No complete sentences matched. Try fewer keywords or leave the field empty.'
            : 'No practice cards found. Choose a source with complete sentences.'}</p>
          <button type="button" className="set-btn-primary mt-4 min-h-11" onClick={finish}>Go back</button>
        </>}
    </div>
  </dialog>;
}
