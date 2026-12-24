import { useState } from 'react';
import type { PracticeSummary } from '../lib/trainingImport';

type Props = {
  summary:PracticeSummary;
  busy:boolean;
  exporting?:boolean;
  onConfirm:()=>void;
  onCancel:()=>void;
};

export default function PracticeTransfer({summary,busy,exporting,onConfirm,onCancel}:Props) {
  const [checked,setChecked]=useState(false);
  const blocked=summary.issues.length>0;
  return <section aria-label="Practice transfer" className="my-4 rounded-xl border border-set-border bg-set-panel p-4 text-sm">
    <h2 className="font-semibold text-base">Practice drafts</h2>
    <p className="mt-1 text-set-dim">{exporting
      ? 'This author ZIP pairs the selected edition with the latest saved exercises attached to the path and its lessons.'
      : 'Each exercise becomes a new, unpublished draft in H5P Studio. Lessons are visible to the workspace.'}
      {' '}Assignments, results and approvals stay with the original course.</p>
    <ul className="my-3 divide-y divide-set-border">
      {summary.activities.map((a,i)=><li key={i} className="flex flex-wrap items-center justify-between gap-2 py-2">
        <div className="min-w-0 break-words"><strong>{a.title}</strong>
          <p className="text-xs text-set-dim">{[a.course?'Whole path':'',...a.lessons.map(n=>'Lesson '+(n+1))].filter(Boolean).join(' · ')}</p>
        </div>
        <span className="text-xs text-set-dim">{a.library}{a.media>0?' · '+a.media+' media':''}</span>
      </li>)}
    </ul>
    <details>
      <summary className="cursor-pointer font-medium">Required libraries ({summary.dependencies.length})</summary>
      <p className="mt-2 text-set-dim">The destination must have these versions installed. The package carries no library code.</p>
      <ul className="mt-2 grid gap-1 text-xs sm:grid-cols-2">{summary.dependencies.map(name=><li className="break-words" key={name}>{name}</li>)}</ul>
    </details>
    {blocked ? <div role="alert" className="mt-4 space-y-1 text-set-err">
      {summary.issues.map(issue=><p className="break-words" key={issue}>{issue}</p>)}
      <p>Check Studio content types with the workspace owner, or export just the lessons.</p>
    </div> : <label className="mt-4 flex cursor-pointer items-start gap-2">
      <input type="checkbox" className="mt-1" checked={checked} onChange={e=>setChecked(e.target.checked)} disabled={busy}/>
      <span>I understand that editable exercises can contain answers. I’ll share this package only with authorized authors.</span>
    </label>}
    <div className="mt-4 flex flex-wrap gap-2">
      <button type="button" className="set-btn-primary min-h-11" disabled={busy||blocked||!checked} onClick={onConfirm}>
        {busy?'Preparing…':exporting?'Download author ZIP':'Import path and drafts'}
      </button>
      <button type="button" className="set-btn min-h-11" disabled={busy} onClick={onCancel}>Cancel</button>
    </div>
  </section>;
}
