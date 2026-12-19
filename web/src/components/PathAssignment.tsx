import { useLayoutEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import TeamProgress, { type TeamProgressData } from './TeamProgress';
import AssignmentRoster from './AssignmentRoster';
import { api, ApiError } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';
import type { LearningPath } from '../lib/learningPaths';

interface Member { id: string; name: string; role: string; email?: string }
interface Props {
  path: LearningPath;
  canAssign: boolean;
  canReport: boolean;
  onCancel: () => void;
  onReload: () => void;
  onSaved: (assignees: string[], due: string | null) => void;
}

/** Mount only when a manager opens Assign. Team progress is for the saved
 * roster, independent of unsaved changes to the selection. */
export default function PathAssignment({ path, canAssign, canReport, onCancel, onReload, onSaved }: Props) {
  const panel = useRef<HTMLFormElement>(null);
  useLayoutEffect(() => {
    panel.current?.focus({ preventScroll: true });
    panel.current?.scrollIntoView({ block: 'nearest' });
  }, []);
  const people = useApiResource<{ members: Member[] }>(canAssign ? `/spaces/${path.space_id}/members` : null);
  const team = useApiResource<TeamProgressData>(canReport && path.assignees.length ? `/paths/${path.id}/progress/all` : null);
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
    if (!canAssign || saving || matching || conflict || !people.data || departed.length || assignees.length > 100) return;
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

  if (!canAssign) return <div className="mt-3 text-sm">
    {team.loading && <p role="status">Loading progress…</p>}
    {team.error && <button className="set-btn" onClick={team.reload}>Retry loading progress</button>}
    {!path.assignees.length && <p>No members assigned.</p>}
    {team.data && <TeamProgress path={path} {...team.data} />}
    <button className="set-btn-ghost min-h-11" onClick={onCancel}>Close</button>
  </div>;

  return (
    <form ref={panel} tabIndex={-1} className="mt-4 scroll-mb-4 border-t border-set-border pt-5 text-sm focus:outline-none" aria-label={`Assign ${path.title}`}
      onSubmit={e => { e.preventDefault(); void save(); }}>
      <fieldset className="min-w-0 space-y-4" disabled={saving}>
        <legend className="max-w-full break-words text-base font-semibold">Assign to members<span className="font-normal text-set-dim"> · {path.title}</span></legend>
        <p className="max-w-prose leading-relaxed text-set-dim">This assigns live pages. Learners will see future edits.
          To keep the wording fixed, open <strong>Text editions</strong> and assign a published edition.</p>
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
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <div className="relative min-w-0 flex-[1_1_14rem]">
                <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-set-dim" aria-hidden />
                <input type="search" aria-label="Find a member" placeholder="Find by name or email"
                  className="set-input min-h-11 !pl-10 max-md:text-base" value={query} onChange={e => setQuery(e.target.value)} />
              </div>
              <span className="set-kicker mr-auto tabular-nums" role="status">{assignees.length} selected</span>
              <button type="button" ref={rosterButton} className="min-h-11 font-medium underline underline-offset-4"
                disabled={conflict} onClick={() => setMatching(true)}>Add by email</button>
            </div>
            <div className="grid max-h-56 grid-cols-[repeat(auto-fit,minmax(min(100%,17rem),1fr))] gap-x-4 gap-y-1 overflow-y-auto overscroll-contain">
              {matches.map(m => (
                <label key={m.id} className="flex min-h-12 min-w-0 cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-set-panel2 has-[:checked]:bg-set-accent/[.07]">
                  <input type="checkbox" className="size-4 shrink-0 accent-set-accent" checked={assignees.includes(m.id)}
                    onChange={e => setAssignees(e.target.checked ? [...assignees, m.id] : assignees.filter(id => id !== m.id))} />
                  <span className="min-w-0 break-words font-medium">{m.name}
                    {m.email && <span className="mt-0.5 block text-xs font-normal text-set-dim">{m.email}</span>}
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
            <label className="flex flex-wrap items-center gap-x-4 gap-y-2 font-medium">Due date
              <input className="set-input min-h-11 max-w-48 font-normal max-md:text-base" type="date" value={due} onChange={e => setDue(e.target.value)} />
            </label>
          </>}
          {team.loading && <p role="status" className="text-set-dim">Loading team progress…</p>}
          {team.error && <p role="alert">Could not load team progress. <button type="button" className="underline" onClick={team.reload}>Retry</button></p>}
          {!!team.data?.members.length && <TeamProgress path={path} members={team.data.members}
            lessonCompletions={conflict ? undefined : team.data.lessonCompletions} />}
          {conflict && <p role="alert">
            This assignment changed. Your edits haven’t been saved. Reload to discard these edits and see the current roster.{' '}
            <button type="button" className="min-h-11 underline" onClick={onReload}>Discard and reload</button>
          </p>}
          {error && <p role="alert" className="text-set-err">{error}</p>}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button type="button" className="set-btn-ghost min-h-11" onClick={onCancel}>Cancel</button>
            <button type="submit" className="set-btn-primary min-h-11" disabled={conflict || !people.data || !!departed.length || assignees.length > 100 || saving}>
              {saving ? 'Saving…' : 'Save assignment'}
            </button>
          </div>
        </>}
      </fieldset>
    </form>
  );
}
