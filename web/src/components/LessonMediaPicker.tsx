import { useApp } from '../stores/app';
import { lazy, Suspense, useState } from 'react';
import { Shapes, Upload, X } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';

const Illustration=lazy(()=>import('./canvas/Illustration'));

type FileRef = { id: string; mime: string; name: string };
const supported =
  /^(?:image\/(?:png|jpeg|gif|avif|webp)|video\/(?:mp4|webm|ogg)|audio\/(?:mpeg|mp4|ogg|wav|x-wav|webm))$/i;

export default function LessonMediaPicker({
  spaceId,
  insert,
  close,
}: {
  spaceId: string;
  insert: (value: string) => void;
  close: () => void;
}) {
  const [drawing,showDrawing]=useState(false);
  const canvas=useApp(s=>s.surfaces.canvas);
  const space=useApp(s=>s.spaces.find(w=>w.id===spaceId));
  const endpoint = '/spaces/' + spaceId + '/files';
  const { data, loading, error, reload } = useApiResource<{ files: FileRef[] }>(endpoint);
  const [uploaded, setUploaded] = useState<FileRef>();
  const [selected, setSelected] = useState('');
  const [label, setLabel] = useState('');
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState('');
  const files = (data?.files ?? []).filter((f) => supported.test(f.mime) && f.id !== uploaded?.id);
  if (uploaded) files.unshift(uploaded);
  const file = files.find((f) => f.id === selected);
  const kind = file?.mime.split('/')[0].toLowerCase();
  async function upload(source: File) {
    if (!supported.test(source.type))
      return setProblem('Choose a PNG, JPEG, GIF, WebP, AVIF or a supported audio or video file.');
    setSaving(true);
    setProblem('');
    try {
      const result = await api.upload(endpoint, [source]);
      const id = result.files[0].id;
      setUploaded({ id, name: source.name, mime: source.type });
      setSelected(id);
      setLabel('');
      reload();
    } catch (e) {
      setProblem(
        e instanceof ApiError && e.status === 413
          ? 'This file exceeds the upload limit.'
          : 'Upload failed. Check your file permissions or choose a saved file.',
      );
    } finally {
      setSaving(false);
    }
  }
  function add() {
    if (!file || !kind) return;
    const description = label.trim().replace(/[\[\]\r\n]/g, ' ');
    const src = '/api/files/' + file.id;
    insert(
      kind === 'image'
        ? `![${description}](${src})`
        : `@[${kind}](${src})` + (description ? '\n\n' + description : ''),
    );
    close();
  }
  return (
    <section aria-label="Lesson media" className="border-y border-set-border py-2">
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-semibold">Add an image, audio or video</h3>
        <button className="set-btn-ghost min-h-11" type="button" aria-label="Close media" onClick={close}>
          <X size={16} />
        </button>
      </div>
      <p className="mb-3 text-set-dim">
        Uploads are saved to workspace files immediately. Add a description so the lesson also works in text and
        audio.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <select
          className="set-input min-h-11 min-w-0 flex-1 basis-52 truncate max-md:text-base"
          aria-label="Workspace media"
          disabled={saving}
          value={selected}
          onChange={(e) => {
            setSelected(e.target.value);
            setLabel('');
          }}
        >
          <option value="">
            {loading ? 'Loading files…' : files.length ? 'Choose a recent file' : 'No compatible files'}
          </option>
          {files.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
        {canvas&&(space?.role==='owner'||space?.role==='editor'||space?.permissions?.includes('files'))&&
          <button className="set-btn min-h-11 inline-flex gap-2 items-center" type="button" disabled={saving} onClick={()=>showDrawing(true)}>
            <Shapes size={15} aria-hidden/>From Canvas
          </button>}
        <label className="set-btn inline-flex min-h-11 cursor-pointer items-center gap-2 focus-within:ring-2">
          <Upload size={15} aria-hidden />
          {saving ? 'Uploading…' : 'Upload file'}
          <input
            type="file"
            className="sr-only"
            disabled={saving}
            accept="image/png,image/jpeg,image/webp,image/gif,image/avif,audio/*,video/*"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void upload(f);
            }}
          />
        </label>
      </div>
      {drawing&&<Suspense fallback={<p role="status">Loading canvas…</p>}>
        <Illustration space={spaceId} close={()=>showDrawing(false)} insert={({src,alt})=>{
          insert('!['+alt+']('+src+')');
          close();
        }}/>
      </Suspense>}
      {file && (
        <div className="mt-3 space-y-2">
          <label className="block">
            {kind === 'image' ? 'Image description' : 'Caption or transcript'}
            <textarea
              className="set-input mt-1 max-md:text-base"
              rows={kind === 'image' ? 2 : 4}
              maxLength={kind === 'image' ? 1000 : 20000}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
          </label>
          <button className="set-btn min-h-11" type="button" onClick={add} disabled={saving || !label.trim()}>
            Insert {kind}
          </button>
        </div>
      )}
      {error && (
        <p role="alert">
          Couldn’t load workspace files.{' '}
          <button type="button" onClick={reload} className="underline">
            Retry
          </button>
        </p>
      )}
      {problem && (
        <p className="my-2 text-set-err" role="alert">
          {problem}
        </p>
      )}
    </section>
  );
}
