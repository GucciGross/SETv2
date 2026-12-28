import { useLayoutEffect, useRef, useState } from 'react';
import { Tag } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';

type Props = {
  spaceId: string; kind: 'page' | 'source'; id: string; tags: string[];
  canEdit: boolean; saved: (tags: string[]) => void; beforeSearch?: () => void;
};

export default function KnowledgeTags(props: Props) {
  const { spaceId, kind, tags, canEdit } = props;
  const [editing, setEditing] = useState(false);
  if (!canEdit && !tags.length) return null;
  function find(tag: string) {
    props.beforeSearch?.();
    window.dispatchEvent(new CustomEvent('set:find-tag', { detail: { spaceId, tag } }));
  }
  return <div className="flex min-w-0 flex-wrap items-center gap-x-2 text-sm">
    {tags.map(tag => <button type="button" key={tag} onClick={() => find(tag)}
      className="min-h-9 min-w-0 text-left text-set-accent hover:underline max-md:min-h-11 [overflow-wrap:anywhere]"
      aria-label={'Find #' + tag}>#{tag}</button>)}
    {canEdit && <button type="button" aria-haspopup="dialog"
      className="inline-flex min-h-9 items-center gap-1.5 text-set-dim hover:text-set-text max-md:min-h-11"
      aria-label={'Edit ' + kind + ' tags'} onClick={() => setEditing(true)}>
      <Tag size={14} aria-hidden/>{tags.length ? 'Edit tags' : 'Add tags'}
    </button>}
    {editing && <TagEditor {...props} close={() => setEditing(false)}/>}
  </div>;
}

function TagEditor({ spaceId, id, kind, tags, saved, close }: Props & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [expected, setExpected] = useState(tags);
  const [value, change] = useState(() => tags.join(', '));
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState('');
  const [busy, working] = useState(false);
  const endpoint = '/v1/spaces/' + spaceId + '/tools/';
  const recent = useApiResource<{ result: { tags: { tag: string }[] } }>(endpoint + 'find_tagged_knowledge', { arguments: {} });
  const current = [...new Set(value.split(',').map(t => t.trim().replace(/^#+/, '').trim().normalize('NFC')
    .replace(/\s+/g, ' ').toLowerCase()).filter(Boolean))];
  const options = recent.data?.result?.tags?.filter(t => !current.includes(t.tag)).slice(0, 8) ?? [];

  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    input.current?.focus();
    return () => modal.close();
  }, []);

  async function save() {
    if (busy || conflict) return;
    if (current.length > 12 || current.some(t => t.length > 48 || /[#,]/.test(t)))
      return setError('Use up to 12 tags of 48 characters each. Separate them with commas.');
    working(true);
    setError('');
    try {
      const response = await api.post<{ result: { tags: string[] } }>(endpoint + 'set_knowledge_tags', {
        arguments: { kind, id, expected, tags: current },
      });
      saved(response.result.tags);
      close();
    } catch (err) {
      const code = err instanceof ApiError ? err.status : 0;
      setConflict(code === 409);
      setError(code === 409 ? 'Someone changed these tags. Load the latest tags before editing again.'
        : code === 403 ? 'You need permission to edit this item.' : 'Couldn’t save the tags. Check your access and try again.');
    } finally { working(false); }
  }

  async function reload() {
    working(true);
    try {
      const data = await api.get<Record<string, { tags: string[] }>>('/' + kind + 's/' + id);
      const latest = data[kind].tags;
      change(latest.join(', '));
      setExpected(latest);
      saved(latest);
      setConflict(false);
      setError('');
      input.current?.focus();
    } catch { setError('Couldn’t load the latest tags. Try again.'); }
    finally { working(false); }
  }

  return <dialog ref={dialog} aria-labelledby="tags-title" className="set-card m-auto w-[min(27rem,calc(100%-2rem))] p-5 text-sm text-set-text backdrop:bg-black/50"
    onKeyDown={e => e.stopPropagation()} onCancel={e => { e.preventDefault(); e.stopPropagation(); if (!busy) close(); }}>
    <form onSubmit={e => { e.preventDefault(); void save(); }}>
      <h2 id="tags-title" className="mb-4 text-lg font-semibold">{kind === 'page' ? 'Page tags' : 'Source tags'}</h2>
      <label className="block font-medium">Tags
        <input ref={input} value={value} className="set-input mt-1.5 block min-h-11 w-full font-normal max-md:text-base"
          readOnly={busy || conflict} maxLength={750} aria-describedby="tags-hint" onChange={e => change(e.target.value)}/>
      </label>
      <p className="mt-1.5 text-set-dim" id="tags-hint">Separate tags with commas. Search with # to find related items.</p>
      {options.length > 0 && !conflict && current.length < 12 && <div className="mt-3 flex flex-wrap gap-x-3 border-t border-set-border pt-2">
        {options.map(({ tag }) => <button key={tag} disabled={busy} type="button"
          className="min-h-11 min-w-0 text-left text-set-accent hover:underline [overflow-wrap:anywhere]"
          onClick={() => { change([...current, tag].join(', ')); input.current?.focus(); }}>+ {tag}</button>)}
      </div>}
      {error && <p role="alert" className="mt-2 text-set-err">{error}</p>}
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <button type="button" disabled={busy} className="set-btn-ghost min-h-11" onClick={close}>Cancel</button>
        {conflict ? <button type="button" disabled={busy} className="set-btn min-h-11" onClick={reload}>Load latest tags</button>
          : <button disabled={busy} className="set-btn-primary min-h-11">{busy ? 'Saving…' : 'Save tags'}</button>}
      </div>
    </form>
  </dialog>;
}
