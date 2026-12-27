import { useCallback, useEffect, useRef, useState } from 'react';
import { Timer } from 'lucide-react';
import { useBlocker } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import { answered, quizClock, type Attempt, type Answers, type Session } from '../lib/quiz';
import { confirmDialog } from './Confirm';

export default function QuizRun({ session, review }: { session: Session; review: (attempt: Attempt) => void }) {
  const url = '/attempts/' + session.id;
  const [answers, setAnswers] = useState<Answers>(session.answers ?? {});
  const [save, setSave] = useState<'clean' | 'saving' | 'saved' | 'failed'>('clean');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const latest = useRef(0);
  const writes = useRef(Promise.resolve());
  const submitted = useRef(false);
  const autoSent = useRef(false);
  const [now, setNow] = useState(Date.now);
  const remaining = session.deadline ? Date.parse(session.deadline) - now : null;
  const expired = remaining !== null && remaining <= 0;
  const count = session.items.filter((_, index) => answered(answers, index)).length;
  const missing = session.items.length - count;
  const unconfirmed = !!error || save === 'saving' || save === 'failed';
  const blocker = useBlocker(sending || unconfirmed);
  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    if (sending) { blocker.reset(); return; }
    if (!unconfirmed) { blocker.proceed(); return; }
    if (save === 'saving' && !error) return;
    void confirmDialog({
      title: 'Leave the quiz?',
      body: 'SET hasn’t confirmed your latest answers. You may lose changes if you leave.',
      confirmLabel: 'Leave quiz', cancelLabel: 'Stay', danger: true,
    }).then(leave => leave ? blocker.proceed() : blocker.reset());
  }, [blocker, unconfirmed, sending, save, error]);
  useEffect(() => {
    if (!session.deadline || expired) return;
    const clock = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(clock);
  }, [session.deadline, expired]);

  // Debounce typing, then serialize writes. A slow response must not replace
  // newer text, clear its error or report it saved prematurely.
  useEffect(() => {
    if (save !== 'saving' || sending || expired || error) return;
    const version = ++latest.current;
    const timer = setTimeout(() => {
      writes.current = writes.current.then(async () => {
        if (version !== latest.current) return;
        try {
          await api.patch(url, { answers });
          if (version === latest.current) setSave('saved');
        } catch {
          if (version === latest.current) setSave('failed');
        }
      });
    }, 450);
    return () => { clearTimeout(timer); latest.current++; };
  }, [answers, save, url, sending, expired, error]);
  useEffect(() => {
    if (!unconfirmed && !sending) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unconfirmed, sending]);

  const submit = useCallback(async () => {
    if (submitted.current) return;
    submitted.current = true;
    setSending(true);
    setError('');
    try {
      let result: Attempt;
      try {
        const response = await api.post<{ attempt: Attempt; answers: Answers; items: Attempt['items'] }>(url + '/submit', { answers });
        result = { ...response.attempt, items: response.items, answers: response.answers };
      } catch (reason) {
        // The final response may have been lost after the server accepted it.
        if (!(reason instanceof ApiError) || reason.status !== 409) throw reason;
        result = (await api.get<{ attempt: Attempt }>(url)).attempt;
        if (result.status === 'in_progress') throw reason;
      }
      review(result);
    } catch {
      setError('Couldn’t confirm submission. Check your connection and try again.');
      submitted.current = false;
      setSending(false);
    }
  }, [answers, url, review]);
  useEffect(() => {
    if (expired && !autoSent.current) {
      autoSent.current = true;
      void submit();
    }
  }, [expired, submit]);

  function choose(index: number, value: number | string) {
    if (expired || sending || error) return;
    setAnswers(current => ({ ...current, [index]: value }));
    setSave('saving');
  }

  return <section aria-label="Quiz questions" className="space-y-4">
    <div className="sticky top-0 z-10 border-y border-set-border bg-set-bg py-2">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm">
        <span>{count} of {session.items.length} answered</span>
        <span role="status" className="text-set-dim">{sending ? 'Submitting…' : expired ? 'Time is up'
          : save === 'saving' ? 'Saving…' : save === 'saved' ? 'Answers saved' : ''}</span>
        {remaining !== null && <span role="timer" aria-label="Time left"
          className={'inline-flex items-center gap-1.5 font-semibold tabular-nums ' + (remaining < 60000 ? 'text-set-err' : '')}>
          <Timer size={15} aria-hidden/>{quizClock(remaining)}
        </span>}
      </div>
      {save === 'failed' && !sending && !expired && !error && <p role="alert" className="text-sm text-set-err">
        Couldn’t save your answers. Keep this tab open.{' '}
        <button type="button" className="min-h-11 underline" onClick={() => setSave('saving')}>Retry save</button>
      </p>}
      {error && <p role="alert" className="mt-1 text-sm text-set-err">{error}{' '}
        <button className="min-h-11 underline" onClick={submit}>Retry submission</button>
      </p>}
    </div>
    {session.items.map((item, i) => <fieldset key={i} disabled={sending || expired || !!error} className="min-w-0 scroll-mt-24 pb-2">
      <legend id={'question-' + i} className="mb-2 w-full text-base font-medium">
        {i + 1}. {item.question}{' '}<span className="text-xs font-normal text-set-dim">{item.points} {item.points === 1 ? 'point' : 'points'}</span>
      </legend>
      {item.type === 'open' ?
        <textarea className="set-input min-h-28 resize-y" aria-labelledby={'question-' + i} rows={3}
          value={answers[i] ?? ''} onChange={e => choose(i, e.target.value)}/> :
        <div className="grid gap-1.5">
          {item.options?.map((option, j) => <label key={j} className={'flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 text-sm focus-within:ring-2 focus-within:ring-set-accent ' +
            (answers[i] === j ? 'border-set-accent bg-set-accent/5 font-medium' : 'border-set-border bg-set-panel hover:bg-set-panel2')}>
            <input type="radio" className="size-4 shrink-0 accent-set-accent" name={'choice-' + i} checked={answers[i] === j} onChange={() => choose(i, j)}/>
            <span className="min-w-0">{option}</span>
          </label>)}
        </div>}
    </fieldset>)}
    {!(expired || error) && <div className="flex justify-end border-t border-set-border pt-4">
      <button type="button" className="set-btn-primary min-h-11" disabled={sending || expired} onClick={async () => {
        if (await confirmDialog({ title: 'Submit your answers?', confirmLabel: 'Submit',
          body: missing ? missing + (missing === 1 ? ' question is' : ' questions are') + ' unanswered.' : undefined })) await submit();
      }}>{sending ? 'Submitting…' : 'Submit answers'}</button>
    </div>}
  </section>;
}
