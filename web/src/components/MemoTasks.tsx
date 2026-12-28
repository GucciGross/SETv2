import { Plus } from 'lucide-react';
import { memoChoices, type MemoTask } from '../lib/voiceMemo';

export default function MemoTasks({ tasks, change, skipped, transcript, correctionLine, recheck }: {
  tasks: MemoTask[]; change: (tasks: MemoTask[]) => void; skipped: number; transcript: string;
  correctionLine?: number; recheck: () => void;
}) {
  const lines = transcript.trim().split(/\r?\n/);
  const all = tasks.every(row => row.selected);
  function patch(index: number, update: Partial<MemoTask>) {
    change(tasks.map((task, i) => i === index ? { ...task, ...update } : task));
  }
  return <section aria-labelledby="memo-tasks">
    <div className="flex min-h-11 items-center justify-between gap-2">
      <h3 id="memo-tasks" className="font-semibold">Follow-up tasks</h3>
      {!!tasks.length && <button type="button" className="min-h-11 text-set-accent hover:underline"
        onClick={() => change(tasks.map(t => ({ ...t, selected: !all })))}>{all ? 'Clear selection' : 'Select all'}</button>}
    </div>
    {!tasks.length && <p className="text-set-dim">No requests found. You can add a task below.</p>}
    {!!correctionLine && !!tasks.length && <div className="mb-2 border-l-2 border-set-warn pl-3" role="status">
      Possible correction on line {correctionLine}. Select only the requests that still apply.
      <blockquote className="mt-1 max-h-24 overflow-y-auto break-words text-set-dim">{lines[correctionLine - 1]}</blockquote>
    </div>}
    {skipped > 0 && <p role="status" className="mb-2 text-set-warn">Check the transcript for {skipped} more {skipped === 1 ? 'item' : 'items'}. Each memo can add 40 tasks of up to 320 characters.</p>}
    <ul className="divide-y divide-set-border">
      {tasks.map((row, i) => <li key={i} className="flex items-start gap-1 py-1.5">
        <label className="grid min-h-11 w-9 shrink-0 cursor-pointer place-items-center">
          <input type="checkbox" checked={row.selected} onChange={e => patch(i, { selected: e.target.checked })}
            className="size-[1.125rem] cursor-pointer accent-set-accent" aria-label={'Include task ' + (i + 1)} />
        </label>
        <div className="min-w-0 flex-1">
          <textarea className="set-input block min-h-11 resize-y py-2.5 leading-snug [field-sizing:content] max-md:text-base" rows={row.text.length > 56 ? 3 : row.text.length > 30 ? 2 : 1}
            maxLength={320} aria-label={'Task ' + (i + 1)} value={row.text} disabled={!row.selected}
            autoFocus={!row.line} onChange={e => patch(i, { text: e.target.value.replace(/[\r\n]+/g, ' '), action: undefined, run: false, edited: true })} />
          {row.action && row.selected && (row.action.available ? <>
            <select className="set-input mt-2 min-h-11 w-full max-md:text-base" aria-label={'When saving task ' + (i + 1)}
              value={row.run ? 'run' : 'task'} onChange={e => patch(i, { run: e.target.value === 'run' })}>
              <option value="task">Task only</option>
              <option value="run">{memoChoices[row.action.kind]}</option>
            </select>
            {row.action.reviewOnly && !correctionLine && !row.run && <p className="mt-1.5 text-set-dim">
              The next sentence could be a change to “{row.action.title}”. Check it before suggesting an update.
            </p>}
            {row.run && <p className="mt-1.5 break-words text-set-dim">
              {row.action.kind === 'update_sop' ? 'Propose adding to ' : ''}“{row.action.title}”
              {row.action.kind === 'update_sop' && row.action.wording && <span className="mt-1 block border-l-2 border-set-border pl-3">{row.action.wording}</span>}
              {!row.action.wording && (row.action.kind === 'sop' || row.action.kind === 'course') && ' · Title only. Add lesson text in the draft.'}
            </p>}
          </> : <p className="mt-1.5 text-set-dim">Task only. Learning Paths is off in this workspace.</p>)}
          {row.line && <details className="mt-1 text-xs text-set-dim">
            <summary className="w-fit cursor-pointer py-1.5 hover:text-set-text">Transcript line {row.line}</summary>
            <blockquote className="my-1 border-l-2 border-set-border pl-3 leading-relaxed [overflow-wrap:anywhere]">
              {lines[row.line - 1]}
            </blockquote>
          </details>}
        </div>
      </li>)}
    </ul>
    <div className="flex flex-wrap items-center justify-between gap-x-2">
      {tasks.length < 40 && <button type="button" className="inline-flex min-h-11 items-center gap-2 text-set-accent hover:underline"
        onClick={() => change([...tasks, { text: '', selected: true }])}><Plus aria-hidden size={16} />Add task</button>}
      {tasks.some(t => t.edited && t.selected && t.text.trim()) &&
        <button type="button" onClick={recheck} className="min-h-11 text-set-accent hover:underline">Check edited tasks</button>}
    </div>
  </section>;
}
