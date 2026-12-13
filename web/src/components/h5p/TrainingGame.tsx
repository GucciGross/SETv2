import { useId, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Gamepad2 } from 'lucide-react';
import { api, ApiError } from '../../lib/api';
import { uuid } from '../../lib/utils';
import { useApiResource } from '../../lib/useApiResource';
import { studioPath, type H5PActivity } from './api';

const formats = {
  auto: ['Choose from the lessons', 'SET picks a game from the steps, questions or text.'],
  sequence: ['Rebuild the steps', 'Put 3–8 numbered steps back in order.'],
  branching: ['Decision trail', 'Choose the next step or answer a series of recall questions. A missed decision gives a clue.'],
  roleplay: ['Role-play a handover', 'Coach a new teammate through a shift change. Use 3–8 numbered steps or at least two recall questions.'],
  mistake: ['Find the mistake', 'Spot the wrong entry in a practice handover and check the correction. Use 3–8 numbered steps or at least two recall questions.'],
  quiz: ['Quick quiz', 'Pick the right answer from at least two recall questions or a numbered procedure.'],
  blanks: ['Missing words', 'Recall the hidden words in short sentences from the lessons.'],
  cards: ['Recall cards', 'Try to remember the answer before turning each card.'],
  none: ['Skip the game', 'You can make a game from the path later.'],
};
export type GameChoice = keyof typeof formats;
interface Game {
  activity: H5PActivity;
  builder?: H5PActivity['builder'];
  type: Exclude<GameChoice, 'auto' | 'none'>;
}
export interface GameResult { game?: Game; gameError?: string }

export function GamePicker({ spaceId, choice, onChange, optional = false }: {
  spaceId: string; choice: GameChoice; onChange: (value: GameChoice) => void; optional?: boolean;
}) {
  const hint = useId();
  const { data } = useApiResource<{ name: string | null }>('/spaces/' + spaceId + '/ai/game-builder/selection');
  return <div className="min-w-0 text-sm">
    <label className="block font-medium">
      <span className="flex items-center gap-2"><Gamepad2 aria-hidden size={17} />Practice game</span>
      <select className="set-input mt-2 min-h-11 w-full font-normal max-md:text-base" value={choice}
        aria-describedby={hint} onChange={e => onChange(e.target.value as GameChoice)}>
        {Object.entries(formats).map(([value, [label]]) => (optional || value !== 'none') &&
          <option key={value} value={value}>{label}</option>)}
      </select>
    </label>
    <p id={hint} className="mt-2 text-[0.8125rem] leading-relaxed text-set-dim">
      {formats[choice][1]} {choice !== 'none' && <>
        {data?.name && <>Local model {data.name} helps write questions or hints from lesson excerpts. SET checks the answers against the source. </>}
        Only editors see the H5P draft until you publish it.
      </>}
    </p>
  </div>;
}

export function GameReceipt({ spaceId, game, gameError }: GameResult & { spaceId: string }) {
  if (gameError) return <p role="alert" className="mb-3 text-sm text-set-warn">
    Your lessons are ready. The game draft couldn’t be confirmed. {gameError} Check Interactive activities below.
  </p>;
  if (!game) return null;
  return <div role="status" className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-set-border py-2 text-sm">
    <span className="inline-flex items-center gap-2"><Gamepad2 size={17} aria-hidden />
      {formats[game.type][0]} · {game.activity.publishedRevision ? 'Published' : 'Editor draft'}
    </span>
    <Link to={studioPath(spaceId, game.activity.id) + '?preview=1'}
      className="group inline-flex min-h-11 items-center gap-1.5 font-medium underline-offset-4 hover:underline">
      Review game <ArrowRight size={15} aria-hidden className="motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5" />
    </Link>
    {game.builder && <p className="w-full text-set-dim">
      {game.builder.assisted ? 'Drafted with ' + game.builder.name + '. Check the wording against the lessons.'
        : 'SET used the built-in builder. No model wording was added.'}
    </p>}
  </div>;
}

export function GameBuilder({ spaceId, pathId, onCancel }: { spaceId: string; pathId: string; onCancel: () => void }) {
  const navigate = useNavigate();
  const [choice, setChoice] = useState<GameChoice>('auto');
  const [requestId, setRequestId] = useState(uuid);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function generate() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const { activity } = await api.post<Game>('/spaces/' + spaceId + '/h5p/from-training', { pathId, requestId, type: choice });
      navigate(studioPath(spaceId, activity.id) + '?preview=1');
    } catch (reason) {
      setError(reason instanceof ApiError && reason.status < 500 ? reason.message : 'Could not confirm the draft. Retry here to avoid a duplicate.');
      setBusy(false);
    }
  }
  return <fieldset className="mb-4 max-w-md space-y-3" disabled={busy}>
    <GamePicker spaceId={spaceId} choice={choice} onChange={type => { setChoice(type); setRequestId(uuid()); setError(''); }} />
    {error && <p role="alert" className="text-sm text-set-err">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <button type="button" className="set-btn-primary min-h-11 text-sm" aria-live="polite" onClick={generate}>
        {busy ? 'Preparing game…' : error ? 'Retry game' : 'Create and preview'}
      </button>
      <button type="button" className="set-btn-ghost min-h-11 text-sm" onClick={onCancel}>Cancel</button>
    </div>
  </fieldset>;
}
