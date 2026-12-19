import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '../lib/api';
import { useApp } from '../stores/app';
import { Plus } from 'lucide-react';

export default function ModelsView() {
  const { spaceId } = useParams();
  const navigate = useNavigate();
  const [models, setModels] = useState<any[]>([]);

  const granted = useApp(s => s.spaces.find(item => item.id === spaceId)?.permissions?.includes('models3d'));
  const role = useApp(s => s.spaces.find(space => space.id === spaceId)?.role);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const load = async () => {
    if (!spaceId) return;
    setReady(false);
    setError('');
    try {
      setModels((await api.get(`/spaces/${spaceId}/models`)).models);
      setReady(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load models.');
    }
  };
  useEffect(() => {
    load();
  }, [spaceId]);

  return (
    <div className="set-view !max-w-[64rem]">
      <h1 className="set-display text-4xl sm:text-[2.625rem] mb-3">3D Models</h1>
      <p className="text-set-dim text-sm mb-5">
        Interactive 3D learning environments — upload GLB/GLTF or URDF (robotics). Explode assemblies, click parts to see linked notes, animate joints, and ask the AI about any component.
      </p>
      {error && <div role="status" className="border-y border-set-border py-4"><p>{error}</p><button className="set-btn mt-3" onClick={load}>Try again</button></div>}
      {ready && (role === 'owner' || role === 'editor' || !!granted) && <label className="set-btn cursor-pointer inline-flex items-center gap-1.5 mb-5">
        <Plus size={14} /> Upload model (.glb / .gltf / .urdf / .stl / .obj / .step)
        <input
          type="file"
          accept=".glb,.gltf,.urdf,.xml,.stl,.obj,.step,.stp"
          hidden
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f || !spaceId) return;
            try {
              await api.upload(`/spaces/${spaceId}/models`, [f]);
              await load();
            } catch (e) {
              setError(e instanceof Error ? e.message : 'Upload failed.');
            }
          }}
        />
      </label>}
      {ready && <div className="grid sm:grid-cols-2 gap-3">
        {models.map((m) => (
          <button key={m.id} className="set-card p-4 text-left hover:border-set-accent/40" onClick={() => navigate(`/app/space/${spaceId}/model/${m.id}`)}>
            <div className="font-semibold text-set-text">{m.name}</div>
            <div className="text-xs text-set-dim mt-0.5">
              {m.kind} · {(m.file_size / 1024).toFixed(0)} KB · {(m.parts?.links?.length ?? m.parts?.length ?? 0)} parts
            </div>
          </button>
        ))}
        {models.length === 0 && <p className="text-sm text-set-dim">No models yet. Try a URDF robot arm or any GLB from your library.</p>}
      </div>}
    </div>
  );
}
