import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../stores/app';
import { api } from '../lib/api';
import { confirmDialog } from './Confirm';
import { lessonBody } from './TrainingPreview';
import type { TNode } from '../lib/markdown';
import RevisionComparison from './RevisionComparison';
import { AlertTriangle, FileCheck2 } from 'lucide-react';

type Merge = {
  id: string;
  title: string;
  sponsor: string;
  agent_name?: string;
  explanation: string;
  markdown: string;
  sources: { id: string; title: string; history_id?: string }[];
  state: 'pending' | 'approved';
  result_id?: string;
};

type Instruction = { source: string; heading: string; text: string };
type Review = {
  digest: string; blockers: string[]; unsupported: string[]; preserved: number; repeatedImages: number;
  conflicts: { first: Instruction; second: Instruction; kept: string | null }[];
  changes: { source: string; heading: string; before: string; to: number; status: string }[];
  destinations: { heading: string; text: string }[];
  content: TNode;
};

export default function MergeReview({ spaceId, onChange }: { spaceId: string; onChange: () => void }) {
  const owner = useApp((s) => s.spaces.some((w) => w.id === spaceId && (w.role === 'owner' || w.permissions?.includes('merge'))));
  const [items, setItems] = useState<Merge[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const url = '/spaces/' + spaceId + '/merges';
  useEffect(() => {
    if (!owner) return;
    let current = true;
    api
      .get(url)
      .then((r) => {
        if (current) setItems(r.merges);
      })
      .catch(() => {
        if (current) setError('Could not load merge proposals.');
      });
    return () => {
      current = false;
    };
  }, [owner, url]);
  if (!owner) return null;
  async function decide(m: Merge, state: 'approved' | 'rejected' | 'undone', review?: Review) {
    if (
      state !== 'rejected' &&
      !(await confirmDialog({
        title: state === 'approved' ? 'Merge these pages?' : 'Undo merge?',
        body:
          state === 'approved'
            ? 'Create the combined page and move the originals to Trash. Check the draft for missing information first.'
            : 'Restore all original pages and move the merged page to Trash.',
        confirmLabel: state === 'approved' ? 'Merge pages' : 'Undo merge',
      }))
    )
      return;
    setBusy(true);
    setError('');
    try {
      const approval = state === 'approved' && review
        ? { digest: review.digest, choices: review.conflicts.map(c => c.kept) } : {};
      await api.post(url + '/' + m.id, { state, ...approval });
      setItems((await api.get(url)).merges);
      onChange();
    } catch (e: any) {
      setError(e.message || 'Could not confirm the decision. Refresh Activity to check.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="mb-4 space-y-2">
      {!!error && (
        <p role="alert" className="text-set-err">
          {error}
        </p>
      )}
      {items.map(m => <Proposal key={m.id + m.state} merge={m} spaceId={spaceId} busy={busy}
        decide={(state,review) => decide(m,state,review)} />)}
    </section>
  );
}

function Proposal({ merge: m, spaceId, busy, decide }: {
  merge: Merge; spaceId: string; busy: boolean;
  decide: (state: 'approved' | 'rejected' | 'undone', review?: Review) => void;
}) {
  const [review, setReview] = useState<Review | null>();
  const [error, setError] = useState('');
  const [confirmed, setConfirmed] = useState<number[]>([]);
  const [panel, setPanel] = useState<'changes' | 'preview'>('changes');
  const pending = m.state === 'pending';
  const source = (id: string) => {
    const item = m.sources.find(s => s.id === id);
    return pending ? <Link className="underline underline-offset-2" to={`/app/space/${spaceId}/page/${id}`}>
      {item?.title}</Link> : <span>{item?.title}</span>;
  };
  const ready = review && !review.blockers.length && review.conflicts.every((_,i) => confirmed.includes(i));
  return <details className="set-card p-4 text-sm [overflow-wrap:anywhere]" onToggle={async e => {
    if (e.currentTarget !== e.target || !e.currentTarget.open || review !== undefined) return;
    setError('');
    try { setReview((await api.get('/spaces/' + spaceId + '/merges/' + m.id)).review); }
    catch { setError('Could not load the review. Close and reopen this proposal to retry.'); }
  }}>
    <summary className="cursor-pointer font-semibold">
      {pending ? 'Review merge' : 'Merged'} · {m.sources.length} pages → {m.title}
    </summary>
    <div className="my-4 border-l-2 border-set-border pl-3">
      <h3 className="text-xs font-semibold text-set-dim">Proposal from {m.agent_name ? m.agent_name + ' via ' : ''}{m.sponsor || 'former member'}</h3>
      <p className="mt-1 whitespace-pre-wrap">{m.explanation}</p>
    </div>
    {error && <p role="alert">{error}</p>}
    {review === null && <p role="alert">This proposal predates rich document review. Request a fresh proposal before approval.</p>}
    {review && <>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-set-border pt-3">
        <h3 className="flex items-center gap-2 font-semibold"><FileCheck2 size={17}/> Recorded changes</h3>
        <span className="text-xs text-set-dim">{review.changes.length} source sections · {review.preserved} rich blocks kept
          {!!review.repeatedImages && <> · {review.repeatedImages} repeated {review.repeatedImages === 1 ? 'image' : 'images'} combined</>}</span>
      </div>
      {!!review.blockers.length && <div role="alert" className="mt-3 rounded-lg border border-set-err/50 p-3">
        <strong className="text-set-err">Resolve before merging</strong>
        <ul className="ml-5 list-disc">{[...review.blockers,...review.unsupported].map((b,i) => <li key={i}>{b}</li>)}</ul>
      </div>}
      {review.conflicts.map((conflict,i) => <section key={i} className="mt-3 rounded-lg border border-set-warn/60 p-3">
        <h4 className="flex items-center gap-2 font-semibold"><AlertTriangle size={16} className="text-set-warn"/>
          Conflicting instructions{review.conflicts.length > 1 ? ' · ' + (i + 1) : ''}</h4>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          {[conflict.first,conflict.second].map(item => <div key={item.source} className="min-w-0">
            <p className="text-xs text-set-dim">{source(item.source)}{item.heading && <> · {item.heading}</>}</p>
            <p className="my-1 whitespace-pre-wrap">{item.text}</p>
            <span className="font-semibold text-xs">{conflict.kept === item.source ? 'Kept in draft' : conflict.kept ? 'Removed from draft' : 'Needs revision'}</span>
          </div>)}
        </div>
        {pending && conflict.kept && <label className="mt-2 flex min-h-11 cursor-pointer items-center gap-2 border-t border-set-border">
          <input type="checkbox" checked={confirmed.includes(i)} disabled={busy}
            onChange={e => setConfirmed(e.target.checked ? [...confirmed,i] : confirmed.filter(n => n !== i))}/>
          I reviewed the instruction kept in the draft
        </label>}
      </section>)}
      <div role="group" aria-label="Compare merge" className="mt-3 flex flex-wrap gap-2">
        {(['changes','preview'] as const).map(key => <button key={key} type="button" className="set-btn aria-pressed:bg-set-accent/10"
          aria-pressed={panel === key} onClick={() => setPanel(key)}>{key === 'changes' ? 'Compare sections' : 'Preview merged page'}</button>)}
      </div>
      {panel === 'preview' ? <article aria-label="Merged page" className="prose-set my-3 max-h-[55vh] overflow-auto rounded-lg border border-set-border p-4">
        <h2>{m.title}</h2>{lessonBody(m.markdown,review.content)}
      </article> : <div className="my-3 max-h-72 divide-y divide-set-border overflow-auto">
        {review.changes.map((change,i) => {
          const original = m.sources.find(s => s.id === change.source);
          const result = review.destinations[change.to];
          return <details key={i} className="py-2">
            <summary className="cursor-pointer"><span className="float-right pl-3 text-xs capitalize text-set-dim">{change.status}</span>
              {original?.title}{change.heading && <> · {change.heading}</>}</summary>
            <p className="py-2 text-xs text-set-dim">{source(change.source)} · Revision {original?.history_id?.slice(0,8) ?? 'unknown'}
              {result?.heading && <> → {result.heading}</>}</p>
            {change.status === 'kept' ? <pre className="whitespace-pre-wrap">{change.before}</pre>
              : <RevisionComparison before={change.before} after={result?.text ?? ''} />}
          </details>;
        })}
        {review.destinations.map((dst,i) => review.changes.some(c => c.to === i) ? null :
          <details key={'new'+i} className="py-2"><summary className="cursor-pointer">Added · {dst.heading || 'Introduction'}</summary>
            <RevisionComparison before="" after={dst.text}/></details>)}
      </div>}
    </>}
    <div className="mt-3 flex flex-wrap gap-2">
      {pending ? <>
        <button className="set-btn-primary" disabled={busy || !ready} onClick={() => review && decide('approved',review)}>
          Merge and move originals to Trash
        </button>
        <button className="set-btn" disabled={busy} onClick={() => decide('rejected')}>Reject</button>
      </> : <>
        <Link className="set-btn" to={`/app/space/${spaceId}/page/${m.result_id}`}>Open merged page</Link>
        <button className="set-btn" disabled={busy} onClick={() => decide('undone')}>Undo merge</button>
      </>}
    </div>
  </details>;
}
