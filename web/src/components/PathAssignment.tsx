import { useLayoutEffect, useRef, useState } from 'react';
import TeamProgress from './TeamProgress';
import AssignmentRoster from './AssignmentRoster';
import { api, ApiError } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';
import type { LearningPath } from '../lib/learningPaths';

interface Member { id: string; name: string; role: string; email?: string }
interface Progress { userId: string; name: string; done: number; total: number }
interface Props {
  path: LearningPath;
  onCancel: () => void;
  onReload: () => void;
  onSaved: (assignees: string[], due: string | null) => void;
}

/** Mount only when a manager opens Assign. Team progress is for the saved
 * roster, independent of unsaved changes to the selection. */
export default function PathAssignment({ path, onCancel, onReload, onSaved }: Props) {
  const panel = useRef<HTMLFormElement>(null);
  useLayoutEffect(() => {
    panel.current?.focus({ preventScroll: true });
    panel.current?.scrollIntoView({ block: 'nearest' });
  }, []);
  const people = useApiResource<{ members: Member[] }>(`/spaces/${path.space_id}/members`);
  const team = useApiResource<{ members: Progress[] }>(path.assignees.length ? `/paths/${path.id}/progress/all` : null);
  const [assignees, setAssignees] = useState(path.assignees);
  const [due, setDue] = useState(path.due_date ?? '');
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const [conflict, setConflict] = useState(false);
  const [matching, setMatching] = useState(false);
  const rosterButton = useRef<HTMLButtonElement>(null);
  const members = people.data?.members ?? [];
  const term = query.trim().toLowerCase();
  const matches = members.filter(m => m.name.toLowerCase().includes(term) || m.email?.toLowerCase().includes(term));
  const departed = assignees.filter(id => !members.some(m => id === m.id));
  const save = async () => {
    if (saving || matching || conflict || !people.data || departed.length || assignees.length > 100) return;
    setSaving(true);
    setError('');
    try {
      await api.patch(`/paths/${path.id}/assign`, {
        assignees, dueDate: due || null,
        expected: { assignees: path.assignees, dueDate: path.due_date ?? null },
      });
      onSaved(assignees, due || null);
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 409) setConflict(true);
      else setError('Could not confirm the assignment. Check the selection and try saving again.');
    } finally { setSaving(false); }
  };

  return (
    <form ref={panel} tabIndex={-1} className="mt-4 scroll-mb-4 border-t border-set-border pt-4 text-sm focus:outline-none" aria-label={`Assign ${path.title}`}
      onSubmit={e => { e.preventDefault(); void save(); }}>
      <fieldset className="min-w-0 space-y-3" disabled={saving}>
        <legend className="font-semibold max-w-full break-words">Assign to members<span className="font-normal text-set-dim"> · {path.title}</span></legend>
        {matching ? <AssignmentRoster members={members} selected={assignees} onClose={added => {
          if (added.length) {
            setAssignees(current => [...current, ...added]);
            setQuery('');
            setError('');
          }
          setMatching(false);
          requestAnimationFrame(() => rosterButton.current?.focus());
        }} /> : <>
          {people.loading && <p role="status" className="text-set-dim">Loading members…</p>}
          {people.error && <p role="alert">Could not load members. <button type="button" className="underline" onClick={people.reload}>Retry</button></p>}
          {people.data && <>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <input type="search" aria-label="Find a member" placeholder="Find by name or email" className="set-input min-w-0 flex-[1_1_14rem]"
                value={query} onChange={e => setQuery(e.target.value)} />
              <span className="mr-auto text-xs tabular-nums text-set-dim" role="status">{assignees.length} selected</span>
              <button type="button" ref={rosterButton} className="min-h-11 font-medium underline underline-offset-4"
                disabled={conflict} onClick={() => setMatching(true)}>Add by email</button>
            </div>
            <div className="max-h-56 overflow-y-auto overscroll-contain grid gap-x-3 sm:grid-cols-2">
              {matches.map(m => (
                <label key={m.id} className="min-w-0 min-h-11 px-1.5 flex items-center gap-2 rounded-md hover:bg-set-panel2 cursor-pointer">
                  <input type="checkbox" className="size-4 shrink-0 accent-set-accent" checked={assignees.includes(m.id)}
                    onChange={e => setAssignees(e.target.checked ? [...assignees, m.id] : assignees.filter(id => id !== m.id))} />
                  <span className="min-w-0 break-words">{m.name}
                    {m.email && <span className="block text-xs text-set-dim">{m.email}</span>}
                  </span>
                  <span className="ml-auto text-xs text-set-dim">{m.role}</span>
                </label>
              ))}
              {!matches.length && <p className="text-set-dim py-2">No matching members.</p>}
            </div>
            {departed.length > 0 && <p role="alert">
              {departed.length} no longer in this workspace.{' '}
              <button type="button" className="underline" onClick={() => setAssignees(assignees.filter(id => !departed.includes(id)))}>
                Remove from selection
              </button>
            </p>}
            {assignees.length > 100 && <p role="alert">Select up to 100 members.</p>}
            <label className="flex flex-wrap items-center gap-2">Due date
              <input className="set-input w-44" type="date" value={due} onChange={e => setDue(e.target.value)} />
            </label>
          </>}
          {team.loading && <p role="status" className="text-set-dim">Loading team progress…</p>}
          {team.error && <p role="alert">Could not load team progress. <button type="button" className="underline" onClick={team.reload}>Retry</button></p>}
          {!!team.data?.members.length && <TeamProgress members={team.data.members} />}
          {conflict && <p role="alert">
            This assignment changed. Your edits haven’t been saved. Reload to discard these edits and see the current roster.{' '}
            <button type="button" className="min-h-11 underline" onClick={onReload}>Discard and reload</button>
          </p>}
          {error && <p role="alert" className="text-set-err">{error}</p>}
          <div className="flex items-center flex-wrap justify-end gap-2">
            <button type="button" className="set-btn-ghost min-h-10" onClick={onCancel}>Cancel</button>
            <button type="submit" className="set-btn-primary min-h-10" disabled={conflict || !people.data || !!departed.length || assignees.length > 100 || saving}>
              {saving ? 'Saving…' : 'Save assignment'}
            </button>
          </div>
        </>}
      </fieldset>
    </form>
  );
}
