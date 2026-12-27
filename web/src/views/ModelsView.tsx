import { useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Box, Upload } from 'lucide-react';
import ListFilter from '../components/ListFilter';
import { api } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';
import { canEditModels, type Model } from '../lib/models3d';
import { useApp } from '../stores/app';

const extensions = ['.glb', '.gltf', '.urdf', '.xml', '.stl', '.obj', '.step', '.stp'];

export default function ModelsView() {
  const { spaceId } = useParams();
  return spaceId ? <Models key={spaceId} spaceId={spaceId} /> : null;
}

function Models({ spaceId }: { spaceId: string }) {
  const navigate = useNavigate();
  const space = useApp(s => s.currentSpaceId === spaceId ? s.spaces.find(item => item.id === spaceId) : undefined);
  const [filter, setFilter] = useState('');
  const [uploading, setUploading] = useState(false);
  const [problem, setProblem] = useState('');
  const picker = useRef<HTMLInputElement>(null);
  const url = '/spaces/' + spaceId + '/models';
  const { data, error, loading, reload } = useApiResource<{ models: Model[] }>(space ? url : null);
  const models = data?.models ?? [];
  const query = filter.trim().toLowerCase();
  const visible = models.filter(m => (m.name + ' ' + m.kind).toLowerCase().includes(query));

  async function upload(file: File) {
    if (uploading || !canEditModels(space)) return;
    if (!file.size || !extensions.some(ext => file.name.toLowerCase().endsWith(ext))) {
      setProblem('Choose a non-empty GLB, glTF, URDF, XML, STL, OBJ or STEP file.');
      return;
    }
    setProblem('');
    setUploading(true);
    try {
      const result = await api.upload<{ models: Model[] }>(url, [file]);
      if (!result.models[0]) throw Error();
      if (picker.current) navigate('/app/space/' + spaceId + '/model/' + result.models[0].id);
    } catch {
      setProblem('Couldn’t confirm the upload. Check the list before choosing the file again.');
      reload();
    } finally { setUploading(false); }
  }

  return <div className="set-view !max-w-[64rem]">
    <header className="mb-5 flex flex-wrap items-center gap-3">
      <h1 className="set-display mr-auto text-[2rem] min-[360px]:text-4xl sm:text-[2.625rem]">3D Models</h1>
      {canEditModels(space) && data && <>
        <button className="set-btn-primary inline-flex min-h-11 items-center gap-1.5 text-sm"
          onClick={() => picker.current?.click()} disabled={uploading} aria-label="Upload model">
          <Upload size={16} aria-hidden />
          {uploading ? 'Uploading…' : <span>Upload<span className="max-sm:sr-only"> model</span></span>}
        </button>
        <input type="file" ref={picker} hidden accept={extensions.join(',')} onChange={e => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void upload(file);
        }} />
      </>}
    </header>
    {models.length > 0 && <div className="mb-4 flex"><ListFilter label="Filter models" value={filter} change={setFilter} /></div>}
    {error && <p role="alert" className="text-sm text-set-err">Couldn’t load the models.{' '}
      <button className="min-h-11 underline" onClick={reload}>Retry</button></p>}
    {problem && <p role="alert" className="mb-3 text-sm text-set-err">{problem}</p>}
    <div role="status" className="text-sm text-set-dim">
      {uploading && <p>Uploading model…</p>}
      {loading && !data && <p>Loading models…</p>}
      {data && !visible.length && !error && !problem && <p className="border-t border-set-border py-6">
        {models.length ? 'No matching models.' : canEditModels(space) ? 'Upload a GLB, glTF, URDF, XML, STL, OBJ or STEP file.' : 'No models yet.'}
      </p>}
    </div>
    <ul className="divide-y divide-set-border border-y border-set-border empty:hidden">
      {visible.map(model => {
        const count = Array.isArray(model.parts) ? model.parts.length : model.parts.links.length;
        return <li key={model.id}>
          <Link className="flex min-h-16 items-center gap-3 rounded-lg px-2 py-3 hover:bg-set-panel2"
            to={'/app/space/' + spaceId + '/model/' + model.id}>
            <Box size={18} className="shrink-0 text-set-dim" aria-hidden />
            <div className="min-w-0">
              <span className="break-words font-medium">{model.name}</span>
              <p className="mt-1 text-xs tabular-nums text-set-dim">
                {model.kind === 'gltf' ? 'glTF' : model.kind.toUpperCase()} · {model.file_size < 1024 ? model.file_size + ' B' : Math.round(model.file_size / 1024) + ' KB'}
                {count > 0 && (' · ' + count + (count === 1 ? ' part' : ' parts'))}
              </p>
            </div>
          </Link>
        </li>;
      })}
    </ul>
  </div>;
}
