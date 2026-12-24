import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Plus } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { alignmentApi, type CurrentProcedure } from '../lib/alignment';
import { pathUrl } from '../lib/learningPaths';
import { useScheduleRefresh } from '../lib/procedureSchedule';
import { useApiResource } from '../lib/useApiResource';
import { uuid } from '../lib/utils';
import { confirmDialog } from './Confirm';

type Member = { userId: string; version: string; name: string; role: string };
type Entry = { userId: string; learner: boolean; report: boolean; assign: boolean };
type Group = { id: string; name: string; revision?: string; members: Entry[] };
type Directory = { groups: Group[]; members: Member[] };
type Overview = { canReport: boolean; canAssign: boolean; procedures: CurrentProcedure[] };

const back = 'inline-flex min-h-11 items-center gap-2 underline underline-offset-4';
const columns = 'grid grid-cols-[minmax(0,1fr)_repeat(3,minmax(3rem,15%))] items-center gap-x-1';

export function GroupFollowUp({ spaceId }: { spaceId: string }) {
  const { data, error, loading, reload } = useApiResource<Overview>(alignmentApi(spaceId));
  useScheduleRefresh(reload);
  return <div className="set-view text-sm [overflow-wrap:anywhere]">
    <Link className={back} to={pathUrl(spaceId)}><ArrowLeft size={16} />Learning Paths</Link>
    <h1 className="set-display my-4 text-4xl">Team follow-up</h1>
    {error ? <p role="alert">Couldn’t load your groups. <button className={back} onClick={reload}>Retry</button></p>
      : loading || !data ? <p role="status">Checking group access…</p> : <>
        <p className="mb-5 text-set-dim">{data.canReport
          ? 'Counts include active learners in your reporting groups. Each person counts once per release.'
          : 'Choose a release to assign learners in your groups.'}</p>
        {!data.procedures.length && <p>No approved procedures yet.</p>}
        <ul className="divide-y divide-set-border border-y border-set-border">
          {data.procedures.map(p => <li key={p.releaseId} className="flex flex-wrap items-center justify-between gap-3 py-4">
            <div>
              <h2 className="text-base font-semibold">{p.title}</h2>
              <p className="text-set-dim">Approved {new Date(p.approvedAt).toLocaleDateString()}</p>
              {data.canReport && <p className="mt-1 tabular-nums">{p.acknowledged} of {p.assigned} acknowledged
                {!!(p.immediate.missed + p.delayed.missed) && <> · {p.immediate.missed + p.delayed.missed} missed checks</>}</p>}
            </div>
            <Link className="set-btn inline-flex min-h-11 items-center gap-2"
              to={pathUrl(spaceId) + '?alignment&learners=' + p.releaseId}>
              {data.canReport ? 'Follow up' : 'Assign learners'} <ArrowRight size={16} aria-hidden />
            </Link>
          </li>)}
        </ul>
      </>}
  </div>;
}

export function ProcedureGroups({ spaceId }: { spaceId: string }) {
  const endpoint = alignmentApi(spaceId) + '/groups';
  const { data, error, loading, reload } = useApiResource<Directory>(endpoint);
  const [edit, setEdit] = useState<Group | null>(null);
  const [message, setMessage] = useState('');
  function open(group: Group) {
    setMessage('');
    setEdit(group);
  }
  return <div className="set-view max-w-4xl text-sm leading-relaxed [overflow-wrap:anywhere]">
    <Link className={back} to={pathUrl(spaceId) + '?alignment'}><ArrowLeft size={16} />Alignment overview</Link>
    <div className="my-4 flex flex-wrap items-center justify-between gap-3">
      <h1 className="set-display text-4xl">Procedure groups</h1>
      {data && !edit && <button type="button" className="set-btn-primary inline-flex min-h-11 items-center gap-2"
        onClick={() => open({ id: uuid(), name: '', members: [] })}><Plus size={16} aria-hidden />New group</button>}
    </div>
    {message && <p className="mb-4 text-set-ok" role="status">{message}</p>}
    {error ? <p role="alert">Couldn’t load groups. <button className={back} onClick={reload}>Retry</button></p>
      : !data || loading ? <p role="status">Loading groups…</p> : edit ?
        <GroupForm key={edit.id} group={edit} members={data.members} endpoint={endpoint}
          done={note => { setMessage(note); setEdit(null); reload(); }} /> : <>
        <p className="mb-6 max-w-prose text-set-dim">Group learners by team or shift. A viewer can report on progress,
          assign approved releases, or do both. These permissions apply only to the groups you choose.</p>
        {!data.groups.length && <p>No groups yet. Create a group to delegate follow-up.</p>}
        <ul className="divide-y divide-set-border border-y border-set-border">
          {data.groups.map(group => <li key={group.id} className="flex flex-wrap items-center justify-between gap-2 py-4">
            <div><h2 className="text-base font-semibold">{group.name}</h2>
              <p className="text-set-dim">{group.members.filter(m => m.learner).length} learners · {group.members.filter(m => m.report || m.assign).length} managers</p>
            </div>
            <button className="set-btn min-h-11" aria-label={'Edit ' + group.name} onClick={() => open(group)}>Edit</button>
          </li>)}
        </ul>
      </>}
  </div>;
}

function GroupForm({ group, members, endpoint, done }: {
  group: Group; members: Member[]; endpoint: string; done: (note: string) => void;
}) {
  const [name, setName] = useState(group.name);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(new Map(group.members.map(m => [m.userId, m])));
  const [issue, setIssue] = useState('');
  const [busy, setBusy] = useState(false);
  const filtered = members.filter(m => m.name.toLowerCase().includes(query.trim().toLowerCase()));
  const chosen = members.flatMap(m => {
    const rights = selected.get(m.userId);
    return rights?.learner || rights?.report || rights?.assign ? [{ ...rights, version: m.version }] : [];
  });
  const count = (key: 'learner' | 'report' | 'assign') => chosen.filter(m => m[key]).length;

  async function save(remove = false) {
    if (busy) return;
    if (remove && !await confirmDialog({
      title: 'Remove ' + group.name + '?', body: 'This ends the group grants. Assignments and results stay in place.',
      confirmLabel: 'Remove group', danger: true,
    })) return;
    setBusy(true);
    setIssue('');
    try {
      const { id, revision } = group;
      await api.post(endpoint, remove ? { id, revision, remove } : { id, revision, name: name.trim(), members: chosen });
      done(remove ? 'Group removed.' : 'Group saved.');
    } catch (error) {
      setIssue(error instanceof ApiError && error.status < 500 ? error.message :
        'Couldn’t confirm the save. Cancel and reopen the group list to check the latest membership.');
      setBusy(false);
    }
  }

  return <form onSubmit={e => { e.preventDefault(); void save(); }}>
    <label className="block max-w-md font-medium">Group name
      <input className="set-input mt-1 min-h-11 w-full" required maxLength={80} autoFocus
        placeholder="Morning shift" value={name} onChange={e => setName(e.target.value)} />
    </label>
    <p className="mt-4 max-w-prose text-set-dim">Select learners first. Give viewers <strong>Report</strong> to see assigned
      learners’ progress, or <strong>Assign</strong> to choose unassigned learners. Clear a permission and save to revoke it.</p>
    <div className="my-4 flex flex-wrap items-center justify-between gap-3">
      <input className="set-input min-h-11 max-w-xs" type="search" aria-label="Search members" placeholder="Search by name"
        value={query} onChange={e => setQuery(e.target.value)} />
      <p className="text-set-dim tabular-nums" aria-live="polite">{count('learner')} learners · {count('report')} reporting · {count('assign')} assigning</p>
    </div>
    <div className="max-h-[49vh] overflow-y-auto border-y border-set-border">
      <div className={columns + ' sticky top-0 bg-set-panel px-1 py-3 text-center text-xs font-medium'}>
        <span className="text-left">Member</span><span>Learner</span><span>Report</span><span>Assign</span>
      </div>
      {!filtered.length && <p className="p-3 text-set-dim">No members match your search.</p>}
      {filtered.map(({ userId, name, role }) => {
        const entry = selected.get(userId) ?? { userId, learner: false, report: false, assign: false };
        return <div key={userId} className={columns + ' border-t border-set-border px-1 py-1'}>
          <div className="min-w-0"><span className="font-medium">{name}</span><span className="block text-xs text-set-dim">{role}</span></div>
          {(['learner', 'report', 'assign'] as const).map(key =>
            role !== 'viewer' && key !== 'learner' ? <span key={key} className="text-center text-set-dim">—</span> :
              <label key={key} className="flex min-h-11 cursor-pointer items-center justify-center">
                <input type="checkbox" className="size-5 accent-set-accent" checked={entry[key]}
                  aria-label={key + ' · ' + name} onChange={e =>
                    setSelected(new Map(selected).set(userId, { ...entry, [key]: e.target.checked }))} />
              </label>)}
        </div>;
      })}
    </div>
    {issue && <p className="mt-4 text-set-err" role="alert">{issue}</p>}
    <div className="mt-5 flex flex-wrap items-center justify-end gap-3">
      {group.revision && <button type="button" className="mr-auto min-h-11 text-set-err underline" onClick={() => void save(true)}
        disabled={busy}>Remove group</button>}
      <button type="button" className="set-btn min-h-11" disabled={busy} onClick={() => done('')}>Cancel</button>
      <button type="submit" className="set-btn-primary min-h-11" disabled={busy || !name.trim()}>
        {busy ? 'Saving…' : 'Save group'}
      </button>
    </div>
  </form>;
}
