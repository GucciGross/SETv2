import { useState, type FormEvent } from 'react';
import { ChevronDown, GraduationCap, Settings2 } from 'lucide-react';
import { api } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';
import { scoreLabel, type Attempt, type AttemptSummary, type QuizSettings as Settings } from '../lib/quiz';

export function QuizSettings({ deckId, settings, onChanged }: { deckId: string; settings: Settings; onChanged: () => void }) {
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setState('saving');
    try {
      await api.patch('/decks/' + deckId + '/settings', {
        shuffle: form.has('shuffle'), shuffleOptions: form.has('options'),
        timeLimitSec: Math.round(Number(form.get('minutes')) * 60) || null,
        attemptLimit: Number(form.get('attempts')) || null, drawCount: Number(form.get('count')) || null,
      });
      setState('saved');
      onChanged();
    } catch { setState('error'); }
  }
  return <details className="group border-y border-set-border text-sm">
    <summary className="flex min-h-12 cursor-pointer items-center gap-2 font-semibold">
      <Settings2 size={16} aria-hidden/> Quiz settings <ChevronDown className="ml-auto group-open:rotate-180" size={16} aria-hidden/>
    </summary>
    <form onSubmit={save} onChange={() => setState('idle')} className="pb-4">
      <fieldset className="min-w-0" disabled={state === 'saving'}>
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" name="shuffle" defaultChecked={!!settings.shuffle}/> Shuffle question order
        </label>
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" name="options" defaultChecked={!!settings.shuffleOptions}/> Shuffle answer options
        </label>
        <div className="my-3 grid gap-3 sm:grid-cols-3">
          <label>Time limit (minutes)
            <input className="set-input mt-1" name="minutes" type="number" min={0.5} max={1440} step="any" placeholder="No limit"
              defaultValue={settings.timeLimitSec ? settings.timeLimitSec / 60 : ''}/>
          </label>
          <label>Attempt limit
            <input className="set-input mt-1" name="attempts" type="number" min={1} max={100} placeholder="No limit" defaultValue={settings.attemptLimit ?? ''}/>
          </label>
          <label>Questions per attempt
            <input className="set-input mt-1" name="count" type="number" min={1} max={200} placeholder="All" defaultValue={settings.drawCount ?? ''}/>
          </label>
        </div>
        <p className="mb-4 text-set-dim">Choosing fewer questions gives each learner a random selection.</p>
        <button className="set-btn-primary min-h-11">{state === 'saving' ? 'Saving…' : 'Save settings'}</button>
      </fieldset>
      {state === 'saved' && <p role="status" className="mt-3">Settings saved for new attempts.</p>}
      {state === 'error' && <p role="alert" className="mt-3 text-set-err">Couldn’t confirm the settings. Check your access and try again.</p>}
    </form>
  </details>;
}

export function GradingPanel({ deckId }: { deckId: string }) {
  const { data, error, reload } = useApiResource<{ attempts: AttemptSummary[] }>('/decks/' + deckId + '/attempts');
  const [open, setOpen] = useState('');
  const [message, setMessage] = useState('');
  const pending = data?.attempts.filter(a => a.status === 'submitted').length ?? 0;
  return <section className="text-sm" aria-labelledby="quiz-grading">
    <h2 id="quiz-grading" className="mb-2 flex flex-wrap items-center gap-2 font-semibold">
      <GraduationCap size={17} aria-hidden/> Grading
      {pending > 0 && <span className="font-normal text-set-warn">{pending} awaiting grading</span>}
    </h2>
    {error ? <p role="alert">Couldn’t load attempts. <button className="min-h-11 underline" onClick={reload}>Retry</button></p>
      : !data ? <p role="status">Loading attempts…</p> : !data.attempts.length && <p className="text-set-dim">No attempts yet.</p>}
    {message && <p role="status" className="mb-2 text-set-dim">{message}</p>}
    <ul className="divide-y divide-set-border">
      {data?.attempts.map(a => <li key={a.id}>
        <button type="button" className="flex min-h-12 w-full flex-wrap items-center gap-x-4 gap-y-1 py-2 text-left enabled:hover:bg-set-panel2"
          disabled={a.status === 'in_progress'} aria-expanded={open === a.id}
          onClick={() => { setMessage(''); setOpen(open === a.id ? '' : a.id); }}>
          <span className="min-w-36 flex-1 font-medium">{a.user_name}
            <span className="block text-xs font-normal text-set-dim">{new Date(a.started_at).toLocaleString()}</span>
          </span>
          <span className="inline-flex items-center gap-2">
            {scoreLabel(a)}{a.late && ' · Late'}
            {a.status !== 'in_progress' && <ChevronDown size={15} aria-hidden className={open === a.id ? 'rotate-180' : ''}/>}
          </span>
        </button>
        {open === a.id && <Grader id={a.id} done={() => {
          setOpen('');
          setMessage('Grades saved for ' + a.user_name + '.');
          reload();
        }}/>}
      </li>)}
    </ul>
  </section>;
}

function Grader({ id, done }: { id: string; done: () => void }) {
  const url = '/attempts/' + id;
  const { data, error, reload } = useApiResource<{ attempt: Attempt }>(url);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const attempt = data?.attempt;
  if (error) return <p role="alert">Couldn’t load this attempt. <button className="min-h-11 underline" onClick={reload}>Retry</button></p>;
  if (!attempt) return <p role="status">Loading attempt…</p>;
  const { items, answers, manual } = attempt;
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const grades = items.flatMap((item, index) => item.type === 'open' ? [{
      index, score: Number(form.get('points-' + index)), feedback: form.get('feedback-' + index) || undefined,
    }] : []);
    setBusy(true);
    setFailed(false);
    try { await api.post(url + '/grade', { grades }); done(); }
    catch { setFailed(true); setBusy(false); }
  }
  return <form onSubmit={save} className="set-card mb-3 p-4">
    <fieldset disabled={busy} className="min-w-0 space-y-5">
      {items.map((item, i) => {
        const previous = manual?.find(g => g.index === i);
        const value = answers[i];
        return <div key={i} className="space-y-2">
          <p className="font-semibold">{i + 1}. {item.question}</p>
          {item.type === 'open' ? <>
            <p className="whitespace-pre-wrap rounded-md bg-set-panel2 p-3">{value || 'Unanswered'}</p>
            {item.answerReference && <p className="text-set-dim">Expected · {item.answerReference}</p>}
            <label className="block">Points out of {item.points}
              <input className="set-input mt-1 max-w-32 block" type="number" name={'points-' + i} min={0} max={item.points}
                step="any" required defaultValue={previous?.score ?? ''}/>
            </label>
            <label className="block">Feedback (optional)
              <textarea className="set-input mt-1" name={'feedback-' + i} maxLength={2000} defaultValue={previous?.feedback}/>
            </label>
          </> : <>
            <p className={value === item.answerIndex ? 'text-set-ok' : 'text-set-err'}>
              {typeof value === 'number' ? item.options?.[value] : 'Unanswered'}
            </p>
            {item.answerIndex != null && value !== item.answerIndex && <p>Correct answer · {item.options?.[item.answerIndex]}</p>}
          </>}
        </div>;
      })}
      {items.some(item => item.type === 'open') &&
        <button className="set-btn-primary min-h-11">{busy ? 'Saving…' : 'Save grades'}</button>}
    </fieldset>
    {failed && <p role="alert" className="mt-3 text-set-err">Couldn’t confirm your grades. Check your connection and try again.</p>}
  </form>;
}
