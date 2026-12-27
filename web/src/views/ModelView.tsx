import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Link2, Pencil } from 'lucide-react';
import { api } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';
import { canEditModels, matchParts, modelParts, type Model, type Part } from '../lib/models3d';
import { useApp } from '../stores/app';
import Viewer3D from '../components/Viewer3D';
import WorkspaceDialog from '../components/WorkspaceDialog';
import { toast } from '../components/Toast';

export default function ModelView() {
  const { spaceId, modelId } = useParams();
  return spaceId && modelId ? <ModelDetails key={spaceId + '/' + modelId} spaceId={spaceId} modelId={modelId} /> : null;
}

function ModelDetails({ spaceId, modelId }: { spaceId: string; modelId: string }) {
  const navigate = useNavigate();
  const space = useApp(s => s.currentSpaceId === spaceId ? s.spaces.find(item => item.id === spaceId) : undefined);
  const pages = useApp(s => s.pages);
  const url = '/models/' + modelId;
  const { data, error, reload, update } = useApiResource<{ model: Model }>(space ? url : null);
  const model = data?.model?.space_id === spaceId ? data.model : undefined;
  const [names, setNames] = useState<string[]>([]);
  const parts = useMemo<Part[]>(() => {
    const stored = model ? modelParts(model.parts) : [];
    const ids = new Set(stored.map(part => part.node));
    return [...stored, ...names.filter(name => !ids.has(name)).map(node => ({ node, name: node }))];
  }, [model, names]);
  const [edited, setEdited] = useState<Part[]>();
  const [name, setName] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState('');
  const [matched, setMatched] = useState<number>();
  const editable = canEditModels(space);
  const back = <Link to={'/app/space/' + spaceId + '/models'} aria-label="All models" title="All models"
    className="set-btn-ghost grid size-11 shrink-0 place-items-center p-0"><ArrowLeft size={17} aria-hidden /></Link>;

  if (!model) return error || data ? <div role="alert" className="flex flex-wrap items-center gap-2 p-4 text-sm">
    {back} Couldn’t open this model in this workspace. <button className="min-h-11 underline" onClick={reload}>Retry</button>
  </div> : <p role="status" className="p-4 text-sm text-set-dim">Loading model…</p>;

  function close() {
    setName(undefined);
    setEdited(undefined);
    setProblem('');
    setMatched(undefined);
  }

  async function save() {
    if (!editable || saving || !model) return;
    setSaving(true);
    setProblem('');
    try {
      if (edited) {
        const changes = edited.filter((part, i) => part.linkedPageId !== parts[i]?.linkedPageId);
        const robot = !Array.isArray(model.parts);
        await api.patch(url, { parts: robot ? changes : edited });
        const byNode = new Map(edited.map(part => [part.node, part.linkedPageId]));
        update(({ model: m }) => ({ model: { ...m, parts: Array.isArray(m.parts) ? edited : {
          ...m.parts, links: m.parts.links.map(link => ({ ...link, linkedPageId: byNode.get(link.name) })),
        } } }));
        toast('Part links saved', 'ok');
      } else if (name?.trim()) {
        await api.patch(url, { name: name.trim() });
        update(({ model: m }) => ({ model: { ...m, name: name.trim() } }));
        toast('Model renamed', 'ok');
      }
      close();
    } catch {
      setProblem('Couldn’t save these changes. Your edits are still here.');
    } finally { setSaving(false); }
  }

  return <div className="flex h-full min-h-0 flex-col">
    <header className="flex shrink-0 flex-wrap items-center gap-x-2 border-b border-set-border bg-set-panel px-2 py-1.5">
      {back}
      <h1 className="min-w-0 flex-1 basis-32 truncate text-lg font-semibold" title={model.name}>{model.name}</h1>
      {editable && <>
        <button className="set-btn-ghost grid size-11 place-items-center p-0" aria-label="Rename model" title="Rename model"
          aria-haspopup="dialog" onClick={() => setName(model.name)}><Pencil size={16} aria-hidden /></button>
        {!!parts.length && <button className="set-btn inline-flex min-h-11 items-center gap-1.5 text-sm"
          aria-haspopup="dialog" onClick={() => setEdited(parts)}><Link2 size={16} aria-hidden /> Edit links</button>}
      </>}
    </header>
    <div className="min-h-0 flex-1">
      <Viewer3D model={model} parts={parts} onNames={setNames}
        onPartLink={pageId => navigate('/app/space/' + spaceId + '/page/' + pageId)} />
    </div>
    {editable && (name !== undefined || edited) && <WorkspaceDialog title={edited ? 'Link parts to pages' : 'Rename model'}
      busy={saving} close={close}>
      <form className="space-y-3 text-sm" onSubmit={e => { e.preventDefault(); void save(); }}>
        {edited ? <>
          <button type="button" className="set-btn min-h-11" disabled={saving || !pages.length}
            onClick={() => {
              const proposed = matchParts(edited, pages);
              setMatched(proposed.filter((part, i) => part !== edited[i]).length);
              setEdited(proposed);
            }}>Auto-link parts</button>
          {matched !== undefined && <p role="status" className="text-set-dim">
            {matched ? (matched === 1 ? '1 new match.' : matched + ' new matches.') + ' Review before saving.' : 'No more exact matches.'}
          </p>}
          {edited.map((part, index) => <label key={part.node} className="block break-words font-medium">{part.name || part.node}
            <select className="set-input mt-1 min-h-11" value={part.linkedPageId ?? ''} disabled={saving}
              onChange={e => {
                setMatched(undefined);
                setEdited(edited.map((p, i) => i === index ? { ...p, linkedPageId: e.target.value || null } : p));
              }}>
              <option value="">No linked page</option>
              {part.linkedPageId && !pages.some(page => page.id === part.linkedPageId) &&
                <option value={part.linkedPageId} disabled>Page unavailable</option>}
              {pages.map(page => <option key={page.id} value={page.id}>{page.title}</option>)}
            </select>
          </label>)}
        </> : <label className="block font-medium">Model name
          <input className="set-input mt-1 min-h-11" required data-initial-focus disabled={saving} value={name} onChange={e => setName(e.target.value)} />
        </label>}
        {problem && <p role="alert" className="text-set-err">{problem}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="set-btn-ghost min-h-11" disabled={saving} onClick={close}>Cancel</button>
          <button className="set-btn-primary min-h-11"
            disabled={saving || (edited ? !edited.some((p, i) => p.linkedPageId !== parts[i]?.linkedPageId) : !name?.trim() || name.trim() === model.name)}>
            {saving ? 'Saving…' : edited ? 'Save links' : 'Save name'}
          </button>
        </div>
      </form>
    </WorkspaceDialog>}
  </div>;
}
