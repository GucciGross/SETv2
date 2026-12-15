import { useId, useRef, useState } from 'react';
import { Users } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';

type Member = { id: string; name: string; email?: string };
type Roster = { assignments: { userId: string; assignedAt: string }[] };
type Props = { spaceId: string; url: string; number: number; onAssigned: () => void };

// Mount the roster only when a manager explicitly opens the panel. The key
// at the call site keeps member selections scoped to one published edition.
export default function EditionAssignment({ number, ...props }: Props) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  return <div className="mt-2">
    <button type="button" className="set-btn inline-flex min-h-11 items-center gap-2" ref={trigger}
      aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
      <Users size={15} aria-hidden /> Assign edition {number}
    </button>
    <div id={id} hidden={!open}>
      {open && <RosterForm {...props} number={number} close={() => { setOpen(false); trigger.current?.focus(); }} />}
    </div>
  </div>;
}

function RosterForm({ spaceId, url, number, close, onAssigned }: Props & { close: () => void }) {
  const people = useApiResource<{ members: Member[] }>(`/spaces/${spaceId}/members`);
  const roster = useApiResource<Roster>(url);
  const [selected, setSelected] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [problem, setProblem] = useState('');
  const loading = people.loading || roster.loading;
  const failed = people.error || roster.error;
  const members = people.data?.members ?? [];
  const assigned = new Set(roster.data?.assignments.map(a => a.userId));
  const term = query.trim().toLowerCase();
  const matches = members.filter(m => m.name.toLowerCase().includes(term) || m.email?.toLowerCase().includes(term));
  const assignees = selected.filter(id => !assigned.has(id) && members.some(m => m.id === id));
  const ready = !loading && !failed && !saving && assignees.length > 0 && assignees.length <= 100;
  const reload = () => {
    setProblem(''); setConfirmed(false); setSelected([]);
    people.reload(); roster.reload();
  };

  async function save() {
    if (!ready) return;
    setProblem(''); setSaving(true);
    try {
      const result = await api.put<Roster>(url, { assignees });
      roster.update(current => {
        const byId = new Map(current.assignments.map(a => [a.userId, a]));
        for (const assignment of result.assignments) byId.set(assignment.userId, assignment);
        return { assignments: [...byId.values()] };
      });
      setConfirmed(true); setSelected([]); setQuery(''); onAssigned();
    } catch (e) {
      setProblem(e instanceof ApiError && e.status < 500 ? e.message : 'Could not confirm the assignment. Try saving again.');
    } finally { setSaving(false); }
  }

  return <form aria-label={`Assign edition ${number}`} className="mt-3 space-y-3 border-y border-set-border py-4"
    onSubmit={e => { e.preventDefault(); void save(); }}>
    <p className="max-w-prose leading-relaxed">This adds edition {number} to My Tasks. Earlier acknowledgements for this edition count.
      The path’s Assign button manages live pages separately.</p>
    {loading && <p role="status">Loading members…</p>}
    {failed && <p role="alert">Could not load edition assignments. <button type="button" className="min-h-11 underline" onClick={reload}>Retry</button></p>}
    {!failed && !loading && <>
      <fieldset className="min-w-0 space-y-2" disabled={saving}>
        <legend className="font-semibold">Add members</legend>
        <div className="flex flex-wrap items-center gap-3">
          <input type="search" aria-label="Find an edition member" placeholder="Find by name or email"
            className="set-input min-h-11 max-w-sm max-md:text-base" value={query}
            onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); }} />
          <span className="tabular-nums text-set-dim">{assignees.length} of 100 selected</span>
        </div>
        <div className="grid max-h-56 grid-cols-[repeat(auto-fit,minmax(min(100%,17rem),1fr))] gap-x-4 gap-y-1 overflow-y-auto overscroll-contain">
          {matches.map(m => {
            const existing = assigned.has(m.id);
            return <label key={m.id} className="flex min-h-12 min-w-0 items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-set-panel2">
              <input type="checkbox" className="size-4 shrink-0" checked={existing || selected.includes(m.id)}
                disabled={existing || (assignees.length >= 100 && !selected.includes(m.id))}
                onChange={e => {
                  setProblem(''); setConfirmed(false);
                  setSelected(e.target.checked ? [...selected, m.id] : selected.filter(id => id !== m.id));
                }} />
              <span className="min-w-0 break-words font-medium">{m.name}
                {m.email && <span className="mt-0.5 block text-xs font-normal text-set-dim">{m.email}</span>}
              </span>
              {existing && <span className="ml-auto text-xs text-set-dim">Assigned</span>}
            </label>;
          })}
          {!matches.length && <p className="text-set-dim py-2">No matching members.</p>}
        </div>
      </fieldset>
      {confirmed && <p role="status" className="text-set-ok">Edition {number} assigned.</p>}
      {problem && <p role="alert">{problem} <button type="button" className="underline min-h-11" onClick={reload}>Clear selection and reload</button></p>}
    </>}
    <div className="flex flex-wrap justify-end gap-2">
      <button type="button" className="set-btn-ghost min-h-11" disabled={saving} onClick={close}>Close</button>
      <button type="submit" className="set-btn-primary min-h-11" disabled={!ready}>{saving ? 'Saving…' : 'Save edition assignment'}</button>
    </div>
  </form>;
}
