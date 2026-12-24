import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { timecode, type Demonstration } from '../lib/windowRecorder';
import { DemonstrationFrame } from './DemonstrationFrame';

type Step = { title: string; action: string; expected: string; verify: string; evidence: { sourceId: string; quote: string }[] };
export default function DemonstrationReview({ path, steps, editable, busy, save, reviewed, review, editing }: {
  path: string; steps: Step[]; editable: boolean; busy: boolean;
  save: (steps: Step[]) => void; reviewed: string[]; review: (ids: string[]) => void; editing: (pending: boolean) => void;
}) {
  const [data, setData] = useState<Demonstration>();
  const [error, report] = useState('');
  const [proposal, setProposal] = useState(steps);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let active = true;
    api.get<Demonstration>(path + '/demonstration').then(value => {
      if (!active) return;
      if (value.recording.frames.length !== steps.length ||
          value.recording.frames.some((frame, i) => frame.id !== steps[i].evidence[0].sourceId))
        throw Error('The evidence changed. Reopen this draft.');
      setData(value);
    }).catch(e => { if (active) report(e.message); });
    return () => { active = false; };
  }, [path, steps]);
  if (error) return <p role="alert" className="text-set-err">{error}</p>;
  if (!data) return <p role="status">Checking the demonstration…</p>;
  const { recording, summary } = data;
  const changed = proposal.some((step,i) => step.action !== steps[i].action || step.expected !== steps[i].expected || step.verify !== steps[i].verify);
  const complete = proposal.every(step => step.action.trim() && step.expected.trim() && step.verify.trim());
  return <div className="space-y-4">
    <p className="text-set-dim">Human demonstration · {recording.app} {recording.version} · {timecode(recording.durationMs)}</p>
    <p className="text-xs text-set-dim">Saved {new Date(data.recordedAt).toLocaleString()}. The demonstrator supplied these observations. Frames stay in SET.</p>
    {editable && <button className="set-btn" disabled={busy} onClick={() => {
      setOpen(!open); setProposal(steps); review([]); editing(!open);
    }}>{open ? 'Cancel corrections' : 'Suggest a correction'}</button>}
    {recording.frames.map((f, i) => <section key={f.id} aria-label={'Evidence for step ' + (i + 1)} className="space-y-3 border-t border-set-border pt-4">
      <h3 className="font-semibold">{steps[i].title}</h3>
      <p className="text-xs font-semibold text-set-accent">{summary.frames[i].label}</p>
      {open ? <fieldset className="space-y-2" disabled={busy}>
        {(['action','expected','verify'] as const).map(field => <label key={field} className="block">
          {{action:'Proposed action',expected:'Proposed result',verify:'Proposed check'}[field]}
          <textarea className="set-input w-full min-h-16 mt-1" maxLength={field === 'action' ? 2000 : 600}
            value={proposal[i][field]} onChange={e => {
              const value = e.target.value;
              setProposal(list => list.map((step,j) => j === i ? { ...step, [field]: value } : step));
            }}/>
        </label>)}
      </fieldset> : <div className="space-y-1">
        <p className="whitespace-pre-wrap">{steps[i].action}</p>
        <p className="whitespace-pre-wrap"><strong>Expected result</strong> · {steps[i].expected}</p>
        <p className="whitespace-pre-wrap"><strong>Check</strong> · {steps[i].verify}</p>
      </div>}
      <details className="space-y-2 rounded-lg bg-set-panel2 p-3" id={'demonstration-' + f.id}>
        <summary className="cursor-pointer font-medium">Inspect frame at {timecode(f.atMs)}</summary>
        <DemonstrationFrame frame={f} label={'Selected frame ' + (i + 1)}/>
        <p><strong>Observed</strong> · {f.action}</p>
        <p><strong>Visible result</strong> · {f.result}</p>
        {f.transcript && <blockquote className="pl-3 border-l-2 border-set-border">
          <div className="text-xs text-set-dim">Transcript at {timecode(f.atMs)}</div>{f.transcript}
        </blockquote>}
        {editable && !open && <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-1" disabled={busy} checked={reviewed.includes(f.id)} onChange={e =>
            review(e.target.checked ? [...reviewed, f.id] : reviewed.filter(id => id !== f.id))}/>
          I compared step {i + 1} with this frame.
        </label>}
      </details>
    </section>)}
    {open && <div className="space-y-2">
      <p className="text-set-dim">The original observations stay intact. A correction creates a separate draft that needs a fresh review.</p>
      <button className="set-btn-primary" disabled={busy || !changed || !complete} onClick={() => save(proposal)}>Save correction as new draft</button>
    </div>}
  </div>;
}
