import { useEffect, useRef, useState } from 'react';
import { FileText, Plus, Trash2 } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';
import { confirmDialog } from './Confirm';
import WorkspaceDialog from './WorkspaceDialog';

type Fields = { name: string; description: string; content: string; active: boolean };
type Skill = Fields & { id: string; built_in: boolean };
type Summary = Omit<Skill, 'content'>;
const empty: Fields = { name: '', description: '', content: '', active: true };
const denied = 'You need permission to manage skills in this workspace.';

export default function SkillsSettings({ spaceId, canEdit }: { spaceId: string; canEdit: boolean }) {
  const url = '/spaces/' + spaceId + '/skills';
  const list = useApiResource<{ skills: Summary[] }>(url);
  const [open, setOpen] = useState<Summary | 'new'>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  function show(item: Summary | 'new', button: HTMLButtonElement) {
    button.focus({ preventScroll: true });
    setNotice('');
    setError('');
    setOpen(item);
  }

  async function change(item: Summary, remove = false) {
    if (busy || !canEdit) return;
    if (remove && !await confirmDialog({ title: 'Delete “' + item.name + '”?', confirmLabel: 'Delete skill', danger: true })) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (remove) await api.del('/skills/' + item.id);
      else await api.patch('/skills/' + item.id, { active: !item.active });
      setNotice(item.name + (remove ? ' deleted.' : item.active ? ' turned off.' : ' turned on.'));
    } catch (reason) {
      setError(reason instanceof ApiError && reason.status === 403 ? denied : 'Couldn’t confirm the change. Check the list before trying again.');
    } finally {
      list.reload();
      setBusy(false);
    }
  }

  return <div className="max-w-3xl">
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <p className="min-w-52 flex-1 text-sm text-set-dim">Copilot uses active skills in every conversation in this workspace.</p>
      {canEdit && <button type="button" className="set-btn-primary inline-flex min-h-11 items-center gap-2"
        aria-haspopup="dialog" onClick={e => show('new', e.currentTarget)}><Plus size={16} aria-hidden/>New skill</button>}
    </div>
    {list.error && <p role="alert" className="text-sm">Couldn’t load skills.{' '}
      <button type="button" className="min-h-11 underline" onClick={list.reload}>Retry</button></p>}
    {list.loading && !list.data && <p role="status">Loading skills…</p>}
    {error && <p role="alert" className="text-sm text-set-err">{error}</p>}
    {notice && <p role="status" className="mb-3 text-sm text-set-dim">{notice}</p>}
    {list.data?.skills.length === 0 && <p className="border-t border-set-border py-5 text-sm text-set-dim">No workspace skills yet.</p>}
    <ul className="divide-y divide-set-border border-y border-set-border empty:hidden">
      {list.data?.skills.map(item => <li key={item.id} className="flex items-center gap-1 py-2">
        <button type="button" className="group flex min-h-12 min-w-0 flex-1 items-start gap-3 rounded-md py-2 text-left text-sm hover:bg-set-panel2 sm:px-2"
          aria-haspopup="dialog" aria-label={(canEdit ? 'Edit ' : 'Read ') + item.name}
          onClick={e => show(item, e.currentTarget)} disabled={busy}>
          <FileText aria-hidden size={16} className="mt-0.5 shrink-0 text-set-dim group-hover:text-set-accent" />
          <span className="min-w-0">
            <span className="block font-semibold group-hover:underline">{item.name}</span>
            {item.description && <span className="mt-1 block text-set-dim">{item.description}</span>}
            {item.built_in && <span className="text-xs text-set-dim">Built in</span>}
          </span>
        </button>
        {canEdit ? <>
          <button type="button" role="switch" aria-label={'Use ' + item.name} aria-checked={item.active}
            className="inline-flex min-h-11 shrink-0 items-center gap-2 px-2 text-sm" disabled={busy || list.loading}
            onClick={() => change(item)}>
            <span className="max-sm:hidden">{item.active ? 'On' : 'Off'}</span>
            <span className={'flex h-6 w-10 items-center rounded-full p-1 ' + (item.active ? 'justify-end bg-set-accent' : 'bg-set-dim')}>
              <span className="size-4 rounded-full bg-set-panel"/>
            </span>
          </button>
          {!item.built_in && <button type="button" className="set-btn-ghost grid size-11 shrink-0 place-items-center p-0 hover:text-set-err"
            aria-label={'Delete ' + item.name} onClick={() => change(item, true)} disabled={busy || list.loading}><Trash2 size={16} aria-hidden/></button>}
        </> : <span className="text-sm text-set-dim">{item.active ? 'Active' : 'Off'}</span>}
      </li>)}
    </ul>
    {open && (open !== 'new' || canEdit) && <SkillDialog item={open} url={url} canEdit={canEdit}
      close={() => setOpen(undefined)} saved={name => { setOpen(undefined); setNotice(name + ' saved.'); list.reload(); }}/>}
  </div>;
}

function SkillDialog({ item, url, canEdit, close, saved }: {
  item: Summary | 'new'; url: string; canEdit: boolean; close: () => void; saved: (name: string) => void;
}) {
  const existing = item !== 'new';
  const source = useApiResource<{ skill: Skill }>(existing ? '/skills/' + item.id : null);
  const [draft, setDraft] = useState<Fields>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const problem = useRef<HTMLParagraphElement>(null);
  const fields = draft ?? source.data?.skill ?? empty;
  const name = fields.name.trim().toLowerCase().replace(/\s+/g, '-');
  const invalid = !!name && !/^[a-z0-9-]{1,60}$/.test(name);
  function update(values: Partial<Fields>) {
    setError('');
    setDraft({ ...fields, ...values });
  }
  useEffect(() => { if (error) problem.current?.scrollIntoView({ block: 'nearest' }); }, [error]);

  async function cancel() {
    if (!draft || await confirmDialog({ title: 'Discard skill changes?', confirmLabel: 'Discard', danger: true })) close();
  }
  async function submit() {
    if (busy || !canEdit || !name || invalid || !fields.content.trim()) return;
    setBusy(true);
    setError('');
    const { description, content, active } = fields;
    try {
      if (existing) await api.patch('/skills/' + item.id, { name, description, content, active });
      else await api.post(url, { name, description, content, active });
      saved(name);
    } catch (reason) {
      setError(reason instanceof ApiError && reason.status === 409 ? 'That name is in use. Choose another name.'
        : reason instanceof ApiError && reason.status === 403 ? denied
        : 'Couldn’t confirm the save. Check your connection and try again.');
      setBusy(false);
    }
  }
  return <WorkspaceDialog title={existing ? (canEdit ? 'Edit skill' : item.name) : 'New skill'} close={cancel} busy={busy}>
    {source.error ? <p role="alert">Couldn’t load this skill.{' '}
      <button className="min-h-11 underline" onClick={source.reload}>Retry</button></p>
      : source.loading ? <p role="status">Loading skill…</p>
      : !canEdit ? <div className="whitespace-pre-wrap break-words text-sm">{source.data?.skill.content}</div>
      : <form className="space-y-3 text-sm" onSubmit={event => { event.preventDefault(); void submit(); }}>
        <label className="block">Skill name
          <input data-initial-focus className="set-input mt-1 min-h-11" maxLength={60} disabled={busy || (existing && item.built_in)}
            value={fields.name} onChange={e => update({ name: e.target.value })} aria-invalid={invalid} aria-describedby="skill-filename" required/>
        </label>
        <p id="skill-filename" className="break-words text-xs text-set-dim empty:hidden">
          {invalid ? 'Use letters a–z, numbers, spaces or hyphens.' : name && name !== fields.name ? 'Saved as ' + name : ''}
        </p>
        <label className="block">Description (optional)
          <input className="set-input mt-1 min-h-11" maxLength={200} disabled={busy} value={fields.description}
            onChange={e => update({ description: e.target.value })}/>
        </label>
        <label className="block">Instructions
          <textarea className="set-input mt-1 min-h-36 resize-y leading-relaxed" maxLength={20000} disabled={busy}
            value={fields.content} onChange={e => update({ content: e.target.value })} required/>
        </label>
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" className="size-4 shrink-0 accent-set-accent" checked={fields.active}
            onChange={e => update({ active: e.target.checked })} disabled={busy}/>Use in Copilot for this workspace
        </label>
        {error && <p ref={problem} className="text-set-err" role="alert">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="set-btn-ghost min-h-11" onClick={cancel} disabled={busy}>Cancel</button>
          <button className="set-btn-primary min-h-11" disabled={busy || !name || invalid || !fields.content.trim()}>
            {busy ? 'Saving…' : 'Save skill'}
          </button>
        </div>
      </form>}
  </WorkspaceDialog>;
}
