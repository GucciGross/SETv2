import { useId, useRef, useState } from 'react';
import { Upload } from 'lucide-react';
import { matchRoster } from '../lib/assignmentRoster';

interface Props {
  members: { id: string; name: string; email?: string }[];
  selected: string[];
  onClose: (add: string[]) => void;
}

const action = 'set-btn-ghost min-h-11';
const primary = 'set-btn-primary min-h-11 disabled:opacity-50';

export default function AssignmentRoster({ members, selected, onClose }: Props) {
  const [source, setSource] = useState('');
  const [result, setResult] = useState<ReturnType<typeof matchRoster>>();
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const hint = useId();
  const title = useId();

  async function readFile(file: File) {
    setError('');
    if (file.size > 65536) { setError('Choose a file of 64 KiB or less.'); return; }
    setReading(true);
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
      if (!text.trim() || text.includes('\0')) throw new Error();
      setSource(text);
    } catch {
      setError('Could not read this file. Choose a UTF-8 list or paste the addresses.');
    } finally {
      setReading(false);
    }
  }

  function review() {
    setError('');
    try { setResult(matchRoster(source, members, selected)); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not match this list.'); }
  }

  const count = result?.add.length ?? 0;
  const remaining = 100 - selected.length;
  const memberById = new Map(members.map(m => [m.id, m]));
  return <section aria-labelledby={title} className="space-y-3 border-y border-set-border py-3">
    <h3 id={title} className="font-medium">Add by email</h3>
    {!result ? <>
      <p className="text-set-dim" id={hint}>
        Paste one address per line or choose a CSV with an email column. Only existing members can match.
        Your list stays in this tab. No invitations are sent.
      </p>
      <textarea autoFocus className="set-input block resize-y max-md:text-base" rows={5}
        aria-label="Email list" aria-describedby={hint} autoComplete="off" autoCapitalize="off" spellCheck={false}
        disabled={reading} value={source} onChange={e => { setSource(e.target.value); setError(''); }} />
      <input type="file" ref={picker} hidden accept=".csv,.tsv,.txt" aria-label="Roster file"
        onChange={e => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void readFile(file);
        }} />
      {error && <p role="alert" className="text-set-err">{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={action + ' mr-auto inline-flex items-center gap-1.5'} disabled={reading}
          onClick={() => picker.current?.click()}>
          <Upload size={15} aria-hidden /> {reading ? 'Reading…' : source ? 'Replace from file' : 'Choose file'}
        </button>
        <button type="button" className={action} onClick={() => onClose([])}>Cancel</button>
        <button type="button" className={primary} disabled={reading || !source.trim()} onClick={review}>Review matches</button>
      </div>
    </> : <>
      <h4 ref={el => el?.focus()} tabIndex={-1} className="font-medium tabular-nums focus:outline-none">
        {count} to add · {result.already} already selected
      </h4>
      {!!count && <ul className="max-h-44 divide-y divide-set-border overflow-y-auto overscroll-contain">
        {result.add.map(id => <li key={id} className="flex flex-wrap gap-x-3 py-1.5">
          <span className="min-w-0 break-words">{memberById.get(id)?.name}</span>
          <span className="min-w-0 break-words text-set-dim">{memberById.get(id)?.email}</span>
        </li>)}
      </ul>}
      {!!(result.invalid || result.duplicates) && <p className="tabular-nums text-set-dim">
        Skipped {result.duplicates} duplicate and {result.invalid} invalid {result.invalid === 1 ? 'address' : 'addresses'}.
      </p>}
      {!!result.missing.length && <div>
        <p>{result.missing.length} unmatched</p>
        <ul className="max-h-24 overflow-y-auto overscroll-contain text-set-dim">
          {result.missing.map(address => <li className="break-words" key={address}>{address}</li>)}
        </ul>
      </div>}
      {count > remaining
        ? <p role="alert">Up to 100 members per path. Edit the list to add at most {Math.max(0, remaining)} more.</p>
        : !!count && <p className="text-set-dim">Review the selection before you save the assignment.</p>}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <button type="button" className={action + ' mr-auto'} onClick={() => setResult(undefined)}>Edit list</button>
        <button type="button" className={action} onClick={() => onClose([])}>Cancel</button>
        {!!count && <button type="button" className={primary} disabled={count > remaining}
          onClick={() => onClose(result.add)}>Add {count} to selection</button>}
      </div>
    </>}
  </section>;
}
