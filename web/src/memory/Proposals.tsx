import { useState } from 'react';
import { ArrowUpRight, ChevronRight } from 'lucide-react';
import { Sheet } from '../components/WorkspaceSheet';
import { useMutation, useOperation, useRefresh } from '../lib/operation';
import { date, kinds, type Receipt, type Statement } from './model';

type Suggestion = {
  proposalId: string;
  observationId: string;
  agentId: string;
  agentName: string;
  version: number;
  createdAt: string;
  status: 'ready' | 'changed' | 'expired' | 'unavailable';
  url: string | null;
  title: string | null;
  previous: Statement | null;
  suggested: Statement | null;
  reason: string | null;
};
type Queue = { proposals: Suggestion[]; nextOffset: number | null };
type Props = { space: string; done: (observationId?: string) => void };
const warnings = {
  unavailable: 'The source is unavailable. This suggestion can’t be applied.',
  changed: 'The source changed after this suggestion. Review the latest page before correcting the memory.',
  expired: 'This memory expired. Check the dates before correcting it in Memory.',
};

function Review({ space, item, close, done }: Props & { item: Suggestion; close: () => void }) {
  const { previous, suggested, proposalId, version, observationId } = item;
  const [wording, setWording] = useState(suggested?.statement ?? '');
  const mutation = useMutation<Receipt | { decision: 'rejected' }>(space);
  const statement = wording.trim();
  const revised = statement !== suggested?.statement;
  const kind = previous && statement === suggested?.evidence ? previous.kind : 'insight';
  const ready = item.status === 'ready' && previous && suggested;
  const exact = previous?.kind === 'instruction';
  async function decide(accept: boolean) {
    if (accept && (!ready || !statement)) return;
    const result = accept
      ? await mutation.send('correct_observation', {
          ...suggested,
          proposalId,
          observationId,
          version,
          sourceKind: 'page',
          statement,
          kind,
        })
      : await mutation.send('reject_observation_proposal', { proposalId });
    if (result) done(accept ? observationId : undefined);
  }
  return (
    <Sheet title="Review suggestion" close={close} busy={mutation.busy}>
      <div className="set-sheet-form memory-form">
        <div>
          {previous && <h3 className="font-semibold text-base">{previous.topic}</h3>}
          <p className="text-set-dim text-sm">
            {item.agentName} · {item.agentId.slice(0, 8)} · {date(item.createdAt)}
          </p>
        </div>
        {item.status !== 'ready' && (
          <p className="memory-warning" role="status">
            {warnings[item.status]}
          </p>
        )}
        {previous && suggested && (
          <>
            <div className="space-y-1">
              <span className="text-set-dim text-sm">Previous wording · v{version}</span>
              <p className="whitespace-pre-wrap">{previous.statement}</p>
            </div>
            <div className="memory-evidence">
              {item.url && (
                <a className="underline text-sm" href={item.url} target="_blank" rel="noreferrer">
                  {item.title} <ArrowUpRight className="inline" size={15} aria-label="Opens in another tab" />
                </a>
              )}
              <blockquote>{suggested.evidence}</blockquote>
              <span className="text-sm text-set-dim">
                {suggested.releaseId ? 'Approved edition' : 'Page revision'} ·{' '}
                {(suggested.releaseId ?? suggested.revision).slice(0, 8)}
              </span>
            </div>
            <p>
              <strong>Agent’s reason</strong> {item.reason}
            </p>
            {ready && !exact && (
              <label>
                Proposed wording
                <textarea
                  className="set-input"
                  rows={3}
                  maxLength={2000}
                  value={wording}
                  disabled={mutation.busy}
                  onChange={(e) => setWording(e.target.value)}
                />
              </label>
            )}
            {ready && (
              <p className="text-sm text-set-dim" aria-live="polite">
                Workspace · {kinds[kind]}
                {suggested.expiresAt && ' · Expires ' + date(suggested.expiresAt)}
              </p>
            )}
          </>
        )}
        {mutation.error && <p role="alert">{mutation.error}</p>}
        <footer>
          <button className="set-btn" disabled={mutation.busy} onClick={() => decide(false)}>
            Reject
          </button>
          {ready && (
            <button
              className="set-btn-primary"
              disabled={mutation.busy || !statement}
              onClick={() => decide(true)}
            >
              {revised ? 'Apply edited wording' : 'Apply correction'}
            </button>
          )}
        </footer>
      </div>
    </Sheet>
  );
}

export default function Proposals({ space, done }: Props) {
  const [offset, page] = useState(0);
  const [selected, select] = useState('');
  const queue = useOperation<Queue>(space, 'list_observation_proposals', { offset });
  useRefresh(['set:remote-page-update', 'set:training-changed', 'set:memory-updated'], queue.reload);
  const list = queue.data?.proposals ?? [];
  const current = list.find((s) => s.proposalId === selected);
  if (queue.error && !queue.data)
    return (
      <p role="alert">
        Couldn’t check suggestions.{' '}
        <button className="set-btn-ghost" onClick={queue.reload}>
          Retry
        </button>
      </p>
    );
  if (!list.length && !offset && !selected) return null;
  return (
    <div className="memory-proposals">
      {list.map((item) => (
        <button className="memory-choice" key={item.proposalId} onClick={() => select(item.proposalId)}>
          <span>
            {item.previous?.topic ?? 'Unavailable memory'} <small>· {item.agentName}</small>
          </span>
          Review suggestion <ChevronRight size={16} aria-hidden />
        </button>
      ))}
      {!!offset && (
        <button className="set-btn-ghost" onClick={() => page(0)}>
          First suggestions
        </button>
      )}
      {queue.data?.nextOffset != null && (
        <button className="set-btn-ghost" onClick={() => page(queue.data!.nextOffset!)}>
          More suggestions
        </button>
      )}
      {current ? (
        <Review
          key={selected}
          space={space}
          item={current}
          close={() => select('')}
          done={(id) => {
            select('');
            page(0);
            queue.reload();
            done(id);
          }}
        />
      ) : (
        selected && (
          <Sheet title="Suggestion closed" close={() => select('')}>
            <p>Check the latest version in Memory before making another change.</p>
          </Sheet>
        )
      )}
    </div>
  );
}
