import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { api } from '../lib/api';
import { applySuggestedWording, type Procedure, type UpdatePlan } from '../lib/procedureUpdate';
import ProcedureEvidence from './ProcedureEvidence';

export default function SopSuggestions({ data, plan, endpoint, spaceId, change }: {
  data: Procedure; plan: UpdatePlan; endpoint: string; spaceId: string; change: (next: UpdatePlan) => void;
}) {
  const { hash } = useLocation();
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const link = (id: string) => 'suggestion-' + id;
  const rows = data.suggestions?.filter(s => !dismissed.includes(s.id)) ?? [];
  const target = rows.find(row => hash === '#' + link(row.id));
  async function dismiss(suggestionId: string) {
    setError('');
    setBusy(true);
    try {
      await api.post(endpoint + '/dismiss', { suggestionId });
      setDismissed(old => [...old, suggestionId]);
    } catch {
      setError('Couldn’t dismiss this suggestion. Check for a pending review or try again.');
    } finally { setBusy(false); }
  }
  if (data.pending || plan.restoreEditionId) return null;
  if (!rows.length) return hash.startsWith('#suggestion-') && !dismissed.length
    ? <p role="status">This suggestion is no longer available. Check the approved edition.</p> : null;
  return <section aria-label="Suggested wording" className="space-y-2">
    <h2 className="text-base font-semibold">Suggested wording</h2>
    {rows.map(item => {
      const selected = plan.suggestionId === item.id;
      const next = applySuggestedWording(plan, data, item);
      return <details key={item.id} id={link(item.id)} className="rounded-xl border border-set-border px-4"
        open={target ? target.id === item.id : rows.length === 1}>
        <summary className="min-h-11 cursor-pointer py-3 font-medium">{item.reason}</summary>
        <div className="space-y-3 pb-4">
          <p className="text-set-dim">{item.title} · {item.fromAgent ? 'Agent for ' : ''}{item.author} · {new Date(item.createdAt).toLocaleDateString()}</p>
          {item.evidence && <ProcedureEvidence evidence={item.evidence} space={spaceId} suggestion/>}
          {item.sourceId && item.notebookId && <Link className="inline-flex min-h-11 items-center underline underline-offset-4"
            to={`/app/space/${spaceId}/notebook/${item.notebookId}?source=${item.sourceId}`} target="_blank" rel="noreferrer">Read source in a new tab</Link>}
          <div className="max-h-60 overflow-auto whitespace-pre-wrap rounded-lg bg-set-panel2 p-3" tabIndex={0}>{item.markdown}</div>
          {selected ? <p role="status">Added to this draft. Review the changes before submitting.</p> : <>
            {!next && (!item.evidence || item.evidence.status === 'current') && <p className="text-set-dim">{item.stale ? 'The source changed after this suggestion. Check the current lesson.'
              : 'Review your current edits before using another suggestion.'}</p>}
            <div className="flex flex-wrap items-center gap-2">
              {next && <button type="button" disabled={busy} className="set-btn min-h-11" onClick={() => change(next)}>Use wording in draft</button>}
              <button type="button" disabled={busy} className="set-btn-ghost min-h-11" onClick={() => dismiss(item.id)}>Dismiss suggestion</button>
            </div>
          </>}
        </div>
      </details>;
    })}
    {error && <p role="alert" className="text-set-err">{error}</p>}
  </section>;
}
