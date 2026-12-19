import { useEffect, useState } from 'react';
import { useBlocker } from 'react-router-dom';
import { ArrowDown, ArrowUp, Check, Copy, Plus, Trash2 } from 'lucide-react';
import { uuid } from '../lib/utils';
import { api, ApiError } from '../lib/api';
import { useApp } from '../stores/app';
import Collections from './Collections';
import { confirmDialog } from './Confirm';

type Rules = Record<string, boolean | undefined>;
type Role = { id: string; name: string; color: string; rules: Rules };
type Member = { id: string; name: string; email: string; role: string; suspended_at?: string; roles: string[]; overrides: Rules };
type Access = {
  version: string;
  policy: { defaults: Rules; roles: Role[] };
  members: Member[];
  catalog: Record<string, [string, string, string]>;
  editorPermissions: string[];
  defaultPermissions: string[];
};

function decision(data: Access, member: Member, key: string) {
  if (member.role === 'owner' || (member.role === 'editor' && data.editorPermissions.includes(key)))
    return { allowed: true, source: member.role, fixed: true };
  if (member.overrides[key] !== undefined) return { allowed: member.overrides[key], source: 'Personal override' };
  const role = data.policy.roles.find(r => member.roles.includes(r.id) && r.rules[key] !== undefined);
  return role ? { allowed: role.rules[key], source: role.name } :
    { allowed: data.policy.defaults[key] ?? data.defaultPermissions.includes(key), source: 'Everyone' };
}

function RulePicker({ label, value, onChange }: {
  label: string; value?: boolean; onChange: (v?: boolean) => void;
}) {
  return <div role="group" aria-label={label} className="flex shrink-0 rounded-lg bg-set-panel2 p-1 text-xs font-medium">
    {(['Deny', 'Inherit', 'Allow'] as const).map((text, i) => {
      const v = [false, undefined, true][i];
      return <button key={text} type="button" aria-pressed={value === v} onClick={() => onChange(v)}
        className={'min-h-9 rounded-md px-2.5 ' + (value !== v ? 'text-set-dim hover:text-set-text' :
          'bg-set-bg shadow-sm ' + (i === 0 ? 'text-set-err' : i === 2 ? 'text-set-ok' : 'text-set-text'))}>
        {text}
      </button>;
    })}
  </div>;
}

export default function RoleStudio({ spaceId, initialMember }: { spaceId: string; initialMember?: string }) {
  const space = useApp(s => s.spaces.find(item => item.id === spaceId));
  const catalog = useApp(s => s.permissionCatalog);
  const owner = space?.role === 'owner';
  const url = '/spaces/' + spaceId + '/access';
  const [saved, setSaved] = useState<Access>();
  const [draft, setDraft] = useState<Access>();
  const [selected, select] = useState('');
  const [person, choose] = useState(initialMember ?? '');
  const [people, showPeople] = useState(!!initialMember);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [term, search] = useState('');
  const [error, fail] = useState('');
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [message, report] = useState('');
  const [refresh, reload] = useState(0);
  const dirty = owner && draft !== saved;
  const blocker = useBlocker(dirty);
  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    if (busy) { blocker.reset(); return; }
    void confirmDialog({ title: 'Discard unsaved access changes?', confirmLabel: 'Discard changes',
      cancelLabel: 'Keep editing', danger: true }).then(leave => leave ? blocker.proceed() : blocker.reset());
  }, [blocker, busy]);
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => report(''), 3500);
    return () => window.clearTimeout(timer);
  }, [message]);
  useEffect(() => {
    if (!owner) return;
    const controller = new AbortController();
    setBusy(true);
    api.get<Access>(url, controller.signal).then(data => {
      setDraft(data); setSaved(data); fail(''); setConflict(false); report('');
    }).catch(err => { if (!controller.signal.aborted) fail(err.message); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [url, owner, refresh]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const entries = Object.entries((owner ? draft?.catalog : catalog) ?? {})
    .sort((a, b) => a[1][0].localeCompare(b[1][0]));
  const visible = entries.filter(([, details]) => (!category || details[0] === category) &&
    details.join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const filters = <div className="mt-4 flex flex-wrap items-center gap-2">
    <input className="set-input min-h-11 min-w-0 flex-[1_1_11rem]" aria-label="Search permissions"
      type="search" placeholder="Search permissions" value={query} onChange={e => setQuery(e.target.value)} />
    <select aria-label="Feature group" className="set-input min-h-11 !w-auto max-w-full" value={category} onChange={e => setCategory(e.target.value)}>
      <option value="">All features ({entries.length})</option>
      {[...new Set(entries.map(([, d]) => d[0]))].map(name => <option key={name}>{name}</option>)}
    </select>
    {!visible.length && <p role="status" className="w-full py-3 text-set-dim">No matching permissions.</p>}
  </div>;
  if (!owner) return <div className="space-y-4 text-sm">
    <p>Your base role is <strong>{space?.role}</strong>. Only owners can change workspace roles.</p>
    {!!space?.roleNames?.length && <p>Assigned roles · {space.roleNames.map(r => r.name).join(', ')}</p>}
    {filters}
    {catalog && <div className="divide-y divide-set-border">
      {visible.map(([key, [, label, hint]]) => {
        const allowed = space?.permissions?.includes(key);
        return <div key={key} className="flex items-start gap-3 py-3">
          <div className="flex-1"><strong>{label}</strong><p className="mt-1 leading-relaxed text-set-dim">{hint}</p></div>
          <span className={allowed ? 'text-set-ok' : 'text-set-dim'}>{allowed ? 'Allowed' : 'Denied'}</span>
        </div>;
      })}
    </div>}
    <Collections spaceId={spaceId} owner={false} />
  </div>;
  if (!draft) return error ? <p role="alert">{error} <button className="set-btn" onClick={() => reload(refresh + 1)}>Retry</button></p>
    : <p role="status">Loading access…</p>;

  const data = draft;
  const { policy, members } = data;
  const { roles } = policy;
  const role = roles.find(r => r.id === selected);
  const member = people ? members.find(m => m.id === person) ?? members[0] : undefined;
  const rules = member?.overrides ?? role?.rules ?? policy.defaults;
  const index = role ? roles.indexOf(role) : -1;
  const matches = members.filter(m => (m.name + ' ' + m.email).toLowerCase().includes(term.trim().toLowerCase()));
  const count = (id: string) => members.filter(m => m.roles.includes(id)).length;
  function update(changes: Partial<Access>) {
    report(''); if (!conflict) fail('');
    setDraft({ ...data, ...changes });
  }
  const editRoles = (next: Role[]) => update({ policy: { ...policy, roles: next } });
  const editRole = (patch: Partial<Role>) => editRoles(roles.map(r => r === role ? { ...r, ...patch } : r));
  function add(copy?: Role) {
    const id = uuid();
    const prefix = copy ? copy.name.slice(0, 36) + ' copy' : 'New role';
    let name = prefix;
    for (let n = 2; roles.some(r => r.name.toLowerCase() === name.toLowerCase()); n++) name = prefix + ' ' + n;
    editRoles([...roles, { id, name, color: copy?.color ?? '#679bd7', rules: copy?.rules ?? {} }]);
    select(id); search('');
  }
  function move(delta: number) {
    const next = [...roles];
    next.splice(index + delta, 0, ...next.splice(index, 1));
    editRoles(next);
  }
  async function remove(r: Role) {
    if (!await confirmDialog({ title: 'Delete ' + r.name + '?', danger: true, confirmLabel: 'Delete role',
      body: 'Saving will remove this role from ' + count(r.id) + ' members. Lower priority permissions may take effect.' })) return;
    update({ policy: { ...policy, roles: roles.filter(item => item !== r) },
      members: members.map(m => ({ ...m, roles: m.roles.filter(id => id !== r.id) })) });
    select('');
  }
  function assign(m: Member, r: Role) {
    const next = m.roles.includes(r.id) ? m.roles.filter(id => id !== r.id) : [...m.roles, r.id];
    update({ members: members.map(item => item === m ? { ...m, roles: next } : item) });
  }
  function changeRule(key: string, value?: boolean) {
    const next = { ...rules, [key]: value };
    if (value === undefined) delete next[key];
    if (member) update({ members: members.map(m => m === member ? { ...m, overrides: next } : m) });
    else if (role) editRole({ rules: next });
    else update({ policy: { ...policy, defaults: next } });
  }
  async function save() {
    setBusy(true); fail('');
    try {
      const next = await api.put<Access>(url, {
        version: data.version, policy,
        assignments: members.filter(m => m.role !== 'owner').map(({ id, roles, overrides }) => ({ id, roles, overrides })),
      });
      setSaved(next); setDraft(next); report('Workspace access saved.');
    } catch (err) {
      setConflict(err instanceof ApiError && err.status === 409);
      fail(err instanceof Error ? err.message : 'Could not save. Try again.');
    } finally { setBusy(false); }
  }

  const filter = <input type="search" className="set-input min-h-11" aria-label="Find a member"
    placeholder="Name or email" value={term} onChange={e => search(e.target.value)} />;
  const itemClass = (active: boolean) => 'flex w-full items-center gap-2 rounded-lg px-3 py-2 min-h-11 text-left ' +
    (active ? 'bg-set-panel2 font-semibold' : 'hover:bg-set-panel text-set-dim hover:text-set-text');
  return <div className="text-sm">
    <p className="max-w-prose leading-relaxed text-set-dim">Start with Viewer for fine control. Everyone sets the defaults. The first assigned role with a rule wins. Personal overrides come last. Owners and editors keep their built-in permissions.</p>
    <fieldset disabled={busy} className="min-w-0">
      <div className="my-5 flex gap-5 border-b border-set-border">
        {['Roles', 'Member access'].map((name, i) => <button key={name} aria-pressed={people === !!i}
          className="min-h-11 border-b-2 border-transparent font-medium text-set-dim aria-pressed:border-set-accent aria-pressed:text-set-text"
          onClick={() => { showPeople(!!i); search(''); }}>{name}</button>)}
      </div>
      <div className="grid items-start gap-5 md:grid-cols-[minmax(10rem,1fr)_minmax(0,2.6fr)]">
        <div className="min-w-0 space-y-2 md:sticky md:top-4">
          {people ? filter : <button className="set-btn flex min-h-11 w-full items-center justify-center gap-2" disabled={roles.length >= 50}
            onClick={() => add()}><Plus size={16}/>New role</button>}
          <div className="max-h-48 space-y-1 overflow-y-auto md:max-h-[60vh]">
            {people ? matches.map(m => <button key={m.id} aria-pressed={m === member} className={itemClass(m === member)}
              onClick={() => choose(m.id)}><span className="min-w-0">{m.name}<span className="block truncate text-xs text-set-dim">{m.email}</span></span></button>)
              : <>
                {roles.map(r => <button key={r.id} aria-pressed={r === role} className={itemClass(r === role)} onClick={() => { select(r.id); search(''); }}>
                  <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ background: r.color }} />
                  <span className="min-w-0 flex-1">{r.name || 'Untitled'}</span><span className="text-xs tabular-nums text-set-dim">{count(r.id)}</span>
                </button>)}
                <button className={itemClass(!role)} aria-pressed={!role} onClick={() => select('')}>Everyone</button>
              </>}
            {people && !matches.length && <p className="p-2">No matches</p>}
          </div>
        </div>
        <div className="min-w-0">
          {member ? <>
            <h3 className="text-lg font-semibold">{member.name}</h3>
            <p className="text-set-dim">{member.email} · {member.role}</p>
            {member.suspended_at && <p className="mt-2 text-set-err">Suspended. These rules take effect when access is restored.</p>}
            {member.role !== 'owner' && <div className="mt-3 flex flex-wrap gap-2">
              {roles.map(r => <label key={r.id} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-set-border px-3">
                <input type="checkbox" className="size-4 accent-set-accent" checked={member.roles.includes(r.id)} onChange={() => assign(member, r)} />
                {r.name}
              </label>)}
            </div>}
          </> : role ? <>
            <div className="flex flex-wrap items-center gap-2">
              <input type="color" className="size-11 cursor-pointer bg-transparent" aria-label="Role color" value={role.color}
                onChange={e => editRole({ color: e.target.value })} />
              <input aria-label="Role name" className="set-input min-h-11 min-w-0 flex-1 font-semibold" maxLength={48}
                value={role.name} onChange={e => editRole({ name: e.target.value })} />
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-1">
              <button className="set-btn-ghost size-11" aria-label="Move up" disabled={!index} onClick={() => move(-1)}><ArrowUp size={17}/></button>
              <button className="set-btn-ghost size-11" aria-label="Move down" disabled={index === roles.length - 1} onClick={() => move(1)}><ArrowDown size={17}/></button>
              <button className="set-btn-ghost flex min-h-11 items-center gap-2" disabled={roles.length >= 50} onClick={() => add(role)}><Copy size={15}/>Duplicate</button>
              <button className="set-btn-ghost ml-auto flex min-h-11 items-center gap-2 text-set-err" onClick={() => remove(role)}><Trash2 size={15}/>Delete</button>
            </div>
            <details className="my-2 border-y border-set-border">
              <summary className="cursor-pointer py-3 font-medium">Assign members ({count(role.id)})</summary>
              {filter}
              <div className="max-h-56 overflow-y-auto">
                {matches.filter(m => m.role !== 'owner').map(m => <label key={m.id} className="flex min-h-11 cursor-pointer items-center gap-3 py-2">
                  <input type="checkbox" className="size-4 shrink-0 accent-set-accent" checked={m.roles.includes(role.id)} onChange={() => assign(m, role)} />
                  <span>{m.name} <span className="text-set-dim">{m.email}</span></span>
                </label>)}
                {!matches.some(m => m.role !== 'owner') && <p className="py-3">No matching non-owners.</p>}
              </div>
            </details>
          </> : <>
            <h3 className="text-lg font-semibold">Everyone</h3>
            <p className="mt-1 leading-relaxed text-set-dim">Applies to current and future members. Inherit keeps the built-in role unchanged.</p>
          </>}
          {filters}
          {visible.map(([key, [group, label, hint]], i, all) => {
            const result = member && decision(data, member, key);
            return <div key={key}>
              {group !== all[i - 1]?.[1][0] && <h4 className="mt-6 border-b border-set-border pb-2 font-semibold">{group}</h4>}
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
                <div className="min-w-0 flex-[1_1_13rem]">
                  <span className="font-medium">{label}</span>
                  <p className="mt-1 text-[.8125rem] leading-relaxed text-set-dim">{hint}</p>
                  {!member && <p className="mt-1 text-xs text-set-dim">
                    {data.defaultPermissions.includes(key) ? 'On by default' : data.editorPermissions.includes(key) ? 'Built into Editor' : 'Owners by default'}
                  </p>}
                  {result && <p className={'mt-1 text-xs font-medium ' + (result.allowed ? 'text-set-ok' : 'text-set-dim')}>
                    {result.allowed ? 'Allowed' : 'Denied'} · {result.source}
                  </p>}
                </div>
                {!result?.fixed && <RulePicker label={label} value={rules[key]} onChange={v => changeRule(key, v)} />}
              </div>
            </div>;
          })}
        </div>
      </div>
    </fieldset>
    {(dirty || error || message) && <div className="sticky bottom-0 z-10 my-4 flex flex-wrap items-center gap-2 border-y border-set-border bg-set-panel p-3 shadow-lg">
      {error ? <span className="flex-auto text-set-err" role="alert">{error}</span> :
        <span className="mr-auto flex items-center gap-2" role="status">{message ? <><Check size={16}/>{message}</> : 'Unsaved changes'}</span>}
      {conflict ? <button className="set-btn" onClick={() => reload(refresh + 1)}>Discard and reload</button> : dirty && <>
        <button className="set-btn-ghost min-h-11" disabled={busy} onClick={() => { setDraft(saved); fail(''); }}>Discard</button>
        <button className="set-btn-primary min-h-11" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save changes'}</button>
      </>}
    </div>}
    <div className="mt-8"><Collections spaceId={spaceId} owner /></div>
  </div>;
}
