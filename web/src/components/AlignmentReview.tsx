import { useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ExternalLink } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import {
  alignmentApi, materialKey, validateReplacement, type Decision, type HeldMaterial, type MaterialReview,
} from '../lib/alignment';
import { pathUrl } from '../lib/learningPaths';
import { useApiResource } from '../lib/useApiResource';
import { confirmDialog } from './Confirm';
import { studioPath } from './h5p/api';
import { ChoiceQuestion } from './ProcedureScenarios';

const link = 'inline-flex min-h-11 items-center gap-1.5 font-medium underline underline-offset-4';
const button = 'set-btn min-h-11';
const primary = 'set-btn-primary min-h-11';

export function MaterialLink({ spaceId, hold }: { spaceId: string; hold: HeldMaterial }) {
  const target = hold.kind === 'page' ? [`/app/space/${spaceId}/page/${hold.id}`, 'Open page']
    : hold.kind === 'activity' ? [studioPath(spaceId, hold.id), 'Open in H5P Studio']
    : hold.kind === 'path' ? [pathUrl(spaceId, hold.id), 'Open path'] : null;
  return target && <Link className={link} to={target[0]} target="_blank" rel="noopener">
    {target[1]}<ExternalLink size={14} aria-hidden /><span className="sr-only"> in a new tab</span>
  </Link>;
}

export default function AlignmentReview({ spaceId, hold, source }: {
  spaceId: string; hold: HeldMaterial; source: string;
}) {
  const endpoint = alignmentApi(spaceId) + '/' + materialKey(hold);
  const { data, loading, error, reload } = useApiResource<MaterialReview>(endpoint);
  const [result, setResult] = useState<{ action: Decision['action']; replacementId?: string }>();
  const title = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => { title.current?.focus(); }, [result]);
  return <div className="mx-auto max-w-4xl space-y-5 text-sm leading-relaxed [overflow-wrap:anywhere]">
    <Link className={link} to={pathUrl(spaceId) + '?alignment=materials'}>
      <ArrowLeft size={16} aria-hidden /> Back to paused materials
    </Link>
    <header>
      <h1 ref={title} tabIndex={-1} className="set-display text-3xl focus:outline-none">{hold.title}</h1>
      <p className="mt-1 text-set-dim">{source} · {hold.reason}</p>
    </header>
    {result ? <section role="status" className="border-l-2 border-set-ok pl-4">
      <p className="font-medium">{result.replacementId ? 'Replacement quiz created. Previous attempts stay with the original quiz.'
        : result.action === 'restore' ? 'Restoration approved for this procedure. Other holds may still apply.'
          : 'Review closed. The original material stays retired.'}</p>
      {result.replacementId && <Link className={link} to={`/app/space/${spaceId}/notebook/none/deck/${result.replacementId}`}>
        Open replacement quiz
      </Link>}
    </section> : loading ? <p role="status">Checking the saved material…</p>
      : error || !data ? <p role="alert">Could not open this review. Check your access or refresh the materials list.{' '}
        <button type="button" className={link} onClick={reload}>Retry</button>
      </p> : <Compare hold={hold} spaceId={spaceId} review={data} endpoint={endpoint} reload={reload} onDone={setResult} />}
  </div>;
}

function Compare({ hold, spaceId, review, endpoint, reload, onDone }: {
  hold: HeldMaterial; spaceId: string; review: MaterialReview; endpoint: string; reload: () => void;
  onDone: (result: { action: Decision['action']; replacementId?: string }) => void;
}) {
  const { action, digest, instruction } = review;
  const [quiz, setQuiz] = useState(review.quiz);
  const [issue, setIssue] = useState('');
  const [stale, setStale] = useState(false);
  const [retry, setRetry] = useState<Decision>();
  const [busy, setBusy] = useState(false);
  const alert = useRef<HTMLParagraphElement>(null);
  const lead = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => { lead.current?.focus(); }, []);
  useLayoutEffect(() => { if (issue) alert.current?.focus(); }, [issue]);
  const label = action === 'retire' ? 'Close review' : quiz ? 'Create replacement quiz'
    : hold.kind === 'path' ? 'Restore path' : 'Restore page';
  const invalid = quiz && review.quiz ? validateReplacement(review.quiz, quiz) : undefined;

  async function decide() {
    if (busy || stale || !action || invalid) return;
    // Keep the trigger focusable while the dialog is open so Cancel can return to it.
    if (!retry && !await confirmDialog({
      title: label + '?', body: hold.title + ' · ' + instruction, confirmLabel: label,
    })) return;
    const request = retry ?? { digest, action, ...(quiz && { quiz }) };
    setBusy(true);
    setIssue('');
    try {
      const { replacementId } = await api.post<{ ok: true; replacementId?: string }>(endpoint, request);
      onDone({ action, replacementId });
    } catch (error) {
      if (error instanceof ApiError && error.status < 500) {
        setRetry(undefined);
        setStale([403, 404, 409].includes(error.status));
        setIssue(error.message);
      } else {
        setRetry(request);
        setIssue('Could not confirm the decision. Retry the same request or return to the list to check its status.');
      }
    } finally { setBusy(false); }
  }

  return <>
    <p ref={lead} tabIndex={-1} className="max-w-prose border-l-2 border-set-warn pl-3 focus:outline-none">{instruction}</p>
    <div className="grid gap-5 md:grid-cols-2">
      {([['Approved procedure', review.approved], ['Paused material', review.material]] as const).map(([title, text]) =>
        <section key={title} className="min-w-0">
          <h2 className="text-base font-semibold">{title}</h2>
          <p tabIndex={0} className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap border-y border-set-border py-3">
            {text || 'No text available.'}
          </p>
        </section>)}
    </div>
    <div className="flex flex-wrap items-center gap-x-5">
      <MaterialLink spaceId={spaceId} hold={hold} />
      {!retry && !quiz && <button type="button" className={button} disabled={busy} onClick={reload}>Recheck saved changes</button>}
    </div>
    {quiz && <fieldset className="min-w-0 max-w-2xl" disabled={busy || stale || !!retry}>
      <legend className="text-lg font-semibold">Correct the quiz</legend>
      <p className="mt-1 text-set-dim">The new quiz uses the questions, choices and answer keys below.
        Previous explanations are omitted. The original quiz and its attempts remain on record.</p>
      <div className="mt-4 space-y-5">
        {quiz.map((item, index) => <ChoiceQuestion key={index} item={item} label={`Question ${index + 1}`}
          onChange={next => setQuiz(quiz.map((old, i) => i === index ? next : old))} />)}
      </div>
    </fieldset>}
    {issue && <p role="alert" ref={alert} tabIndex={-1} className="text-set-err focus:outline-none">{issue}</p>}
    {stale && quiz && <button type="button" className={button} onClick={reload}>Reload quiz and discard local edits</button>}
    {invalid && <p className="text-set-dim">{invalid}</p>}
    {action && !stale && <button type="button" className={primary} disabled={busy || !!invalid} onClick={() => void decide()}>
      {busy ? 'Saving…' : retry ? 'Retry decision' : label}
    </button>}
  </>;
}
