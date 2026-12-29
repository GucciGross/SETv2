import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Pencil, Trash2 } from 'lucide-react';
import { useMutation, useOperation, useRefresh } from '../lib/operation';
import { Sheet } from '../components/WorkspaceSheet';
import ProcedureUses from '../components/ProcedureUses';
import SuggestProcedure from './SuggestProcedure';
import { useApp } from '../stores/app';
import {
  audience,
  date,
  keyOf,
  kinds,
  states,
  type Memory,
  type MemoryKey,
  type History,
  type Receipt,
} from './model';

function Facts({ item }: { item: Memory }) {
  const { data } = item;
  if (!data) return <p>The source is no longer available. This memory is withheld.</p>;
  const current = item.status === 'current';
  const author = item.recordedBy ? 'Agent' : 'Member';
  return (
    <>
      {(!current || item.duplicates > 0) && (
        <div className="memory-warning">
          {!current && <strong>{states[item.status]} · Withheld from recall</strong>}
          {item.status === 'changed' && <p>Check the new source before keeping this memory.</p>}
          {item.status === 'disputed' && <p>Review other statements about this topic before using it.</p>}
          {item.duplicates > 0 && (
            <p>{item.duplicates === 1 ? 'One other record has' : 'Other records have'} the same statement.</p>
          )}
        </div>
      )}
      <h3 className="font-semibold">{data.topic}</h3>
      {data.statement !== data.evidence && (
        <div className="space-y-2">
          <strong className="text-sm">
            {data.kind === 'insight' ? 'Inferred insight' : author + ' statement'}
          </strong>
          <p className="whitespace-pre-wrap">{data.statement}</p>
        </div>
      )}
      <div className="memory-evidence">
        <strong>{current ? 'Source passage' : 'Earlier source passage'}</strong>
        <blockquote>{data.evidence}</blockquote>
        {item.url && (
          <Link className="text-set-accent inline-flex items-center gap-1 underline" to={item.url}>
            {current ? item.sourceTitle : 'Open current source'} <ArrowUpRight size={16} />
          </Link>
        )}
      </div>
      <dl className="memory-key">
        <dt>Type</dt>
        <dd>
          {kinds[data.kind]} · {author}
        </dd>
        <dt>Access</dt>
        <dd>{audience(item)}</dd>
        <dt>Observed</dt>
        <dd>{date(data.observedAt)}</dd>
        {data.expiresAt && (
          <>
            <dt>Expires</dt>
            <dd>{new Date(data.expiresAt).toLocaleString()}</dd>
          </>
        )}
        {data.project && (
          <>
            <dt>Project</dt>
            <dd>{data.project}</dd>
          </>
        )}
      </dl>
      <details>
        <summary>Source details</summary>
        <dl className="memory-key">
          {data.releaseId && (
            <>
              <dt>Release</dt>
              <dd>{data.releaseId}</dd>
            </>
          )}
          <dt>Revision</dt>
          <dd>{data.revision}</dd>
          <dt>Source ID</dt>
          <dd>{item.sourceId}</dd>
          <dt>Author ID</dt>
          <dd>{item.userId}</dd>
          {item.recordedBy && (
            <>
              <dt>Agent ID</dt>
              <dd>{item.recordedBy}</dd>
            </>
          )}
        </dl>
      </details>
    </>
  );
}
export default function Details({
  space,
  selected,
  close,
  correct,
  removed,
  compare,
}: {
  space: string;
  selected: MemoryKey;
  close: () => void;
  correct: (item: Memory) => void;
  removed: () => void;
  compare: (topic: string) => void;
}) {
  const [offset, page] = useState(0);
  const [suggestion, suggest] = useState<Memory>();
  const paths = useApp(s => s.surfaces.paths);
  const role = useApp(s => s.spaces.find(w => w.id === space)?.role);
  const [confirm, ask] = useState<number>();
  const inspection = useOperation<History>(space, 'inspect_observation', { ...keyOf(selected), offset });
  useRefresh(
    ['set:remote-page-update', 'set:training-changed', 'set:memory-updated', 'set:private-notes-changed'],
    inspection.reload,
  );
  const mutation = useMutation<Receipt>(space);
  const data = inspection.data;
  const item = data?.observation;
  if (suggestion && !inspection.error && item?.observationId === suggestion.observationId && item.data && paths)
    return <SuggestProcedure space={space} item={suggestion} close={() => suggest(undefined)}/>;
  return (
    <Sheet title={confirm ? 'Remove memory?' : 'Memory details'} close={close} busy={mutation.busy}>
      {inspection.error ? (
        <p role="alert">
          Couldn’t open this memory.{' '}
          <button className="set-btn" onClick={inspection.reload}>
            Retry
          </button>
        </p>
      ) : !item || !data ? (
        <p role="status">Checking source…</p>
      ) : confirm && item.version !== confirm ? (
        <div className="set-sheet-form">
          <p role="alert">This memory changed. Review the new version before removing it.</p>
          <button className="set-btn" onClick={() => ask(undefined)}>
            Review changes
          </button>
        </div>
      ) : confirm ? (
        <div className="set-sheet-form">
          <p>
            This removes the statement and its earlier versions from{' '}
            {item.scope === 'workspace' ? 'the workspace' : 'your memory'}. The original source and change
            receipts stay in SET.
          </p>
          {mutation.error && <p role="alert">{mutation.error}</p>}
          <footer>
            <button className="set-btn" disabled={mutation.busy} onClick={() => ask(undefined)}>
              Cancel
            </button>
            <button
              className="set-btn-primary"
              disabled={mutation.busy}
              onClick={async () => {
                if (await mutation.send('forget_observation', { ...keyOf(item), version: confirm })) removed();
              }}
            >
              Remove memory
            </button>
          </footer>
        </div>
      ) : (
        <div className="set-sheet-form memory-details">
          <Facts item={item} />
          <ProcedureUses space={space} uses={data.uses}/>
          {paths && (role === 'owner' || role === 'editor') && item.scope === 'workspace' &&
            item.status === 'current' && item.data && item.data.kind !== 'insight' && (
              <button className="set-btn" onClick={() => suggest(item)}>Suggest a procedure change</button>
          )}
          {item.data && selected.why && item.version === selected.version && (
            <p className="text-sm text-set-dim">{selected.why.join(' · ')}</p>
          )}
          {item.data && (item.conflicts > 0 || item.duplicates > 0) && (
            <button className="set-btn" onClick={() => compare(item.data!.topic)}>
              Compare statements
            </button>
          )}
          {data.history.length > 0 && (
            <details>
              <summary>History · v{item.version}</summary>
              {data.history.map((v) => (
                <article key={v.version} className="border-t border-set-border py-3 space-y-2">
                  <h4 className="font-medium text-sm">
                    v{v.version}
                    {v.supersededBy ? ' · Superseded by v' + v.supersededBy : ' · Latest'}
                  </h4>
                  <p>{v.data.statement}</p>
                  {v.suggestion && (
                    <p className="text-sm">
                      {v.suggestion.decision === 'edited' ? 'Edited suggestion' : 'Accepted suggestion'} from agent{' '}
                      {v.suggestion.agentId.slice(0,8)} · {v.suggestion.proposalId.slice(0,8)}
                    </p>
                  )}
                  <p className="text-sm text-set-dim">
                    {new Date(v.createdAt).toLocaleString()} · {v.recordedBy ? 'Agent' : 'Member'}
                  </p>
                  <p className="text-xs text-set-dim">Source revision {v.data.revision}</p>
                </article>
              ))}
              {data.nextOffset != null && (
                <button className="set-btn" onClick={() => page(data.nextOffset!)}>
                  Older versions
                </button>
              )}
              {offset > 0 && (
                <button className="set-btn" onClick={() => page(0)}>
                  Latest versions
                </button>
              )}
            </details>
          )}
          {item.canEdit && (
            <footer>
              <button
                className="set-btn-ghost text-set-err flex items-center gap-1 mr-auto"
                onClick={() => ask(item.version)}
              >
                <Trash2 size={15} />
                Remove
              </button>
              {item.data && (
                <button className="set-btn" onClick={() => correct(item)}>
                  <Pencil size={15} />
                  Correct memory
                </button>
              )}
            </footer>
          )}
        </div>
      )}
    </Sheet>
  );
}
