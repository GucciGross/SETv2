import { useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { activityApi, type H5PActivity } from './api';
import { mountNativeEditor, type EditorModel, type NativeEditor } from './native-editor';
import './native-editor.css';

/** Authoring lives in SET's document, with no outer or inner editor iframe. */
export default function H5PNativeEditor({ activity, onDirty, onSaved }: {
  activity: H5PActivity; onDirty?: (dirty: boolean) => void; onSaved?: (activity: H5PActivity) => void;
}) {
  const container = useRef<HTMLDivElement>(null), editor = useRef<NativeEditor>();
  const callbacks = useRef({ onDirty, onSaved }); callbacks.current = { onDirty, onSaved };
  const [error, setError] = useState(''), [ready, setReady] = useState(false), [saving, setSaving] = useState(false), [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState(false);
  const [setupError, setSetupError] = useState(false);
  const sending = useRef(false), dirty = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    setReady(false); setSelected(false); setSetupError(false); setError(''); dirty.current = false;
    const setup = async () => {
      const launch = await api.post<{ url: string }>(activityApi(activity.id, '/launch'), { mode: 'edit' });
      if (controller.signal.aborted) return;
      const url = new URL(launch.url, location.href);
      if (url.origin !== location.origin || !/^\/api\/h5p\/runtime\/[^/]+\/editor$/.test(url.pathname)) throw new Error('Unexpected editor launch URL.');
      const response = await fetch(launch.url.replace(/\/editor$/, '/editor-model'), { signal: controller.signal, credentials: 'same-origin' });
      const model = await response.json();
      if (!response.ok) throw new Error(model.error ?? 'H5P editor could not load.');
      if (controller.signal.aborted || !container.current) return;
      const native = await mountNativeEditor(container.current, model as EditorModel, controller.signal, () => {
        dirty.current = true;
        callbacks.current.onDirty?.(true);
      }, message => { setSetupError(true); setError(message); }, setSelected);
      if (controller.signal.aborted) native.destroy(); else { editor.current = native; setReady(true); }
    };
    void setup().catch(error => { if (!controller.signal.aborted) setError(error.message); });
    return () => { controller.abort(); editor.current?.destroy(); editor.current = undefined; };
  }, [activity.id, activity.draftRevision, attempt]);
  const save = async () => {
    if (sending.current || !editor.current) return;
    setSetupError(false);
    try {
      const content = editor.current.read();
      sending.current = true; setSaving(true); setError('');
      if (container.current) container.current.inert = true;
      // Normal authenticated SET API + explicit revision; long-lived drafts never silently
      // adopt a newer revision or mistake a media capability expiration for session logout.
      const result = await api.post<{ activity: H5PActivity }>(activityApi(activity.id, '/draft'), { ...content, expectedRevision: activity.draftRevision });
      dirty.current = false; callbacks.current.onDirty?.(false); callbacks.current.onSaved?.(result.activity);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Couldn’t confirm this draft. Check your connection and try again.');
    }
    finally { sending.current = false; setSaving(false); if (container.current) container.current.inert = false; }
  };
  return <section aria-label="Native H5P editor" className="min-w-0">
    <div className="sticky top-0 z-10 mb-2 bg-set-bg">
      <div className="flex items-center justify-between gap-3 py-2">
        <p role="status" className="text-sm text-set-dim">
          {!ready ? error ? null : 'Loading authoring tools…' : 'Workspace editors can see drafts. Learners see the published version.'}
        </p>
        {ready && selected && <button type="button" className="set-btn-primary min-h-11 shrink-0" disabled={saving} onClick={save}>
          {saving ? 'Saving draft…' : 'Save draft'}
        </button>}
      </div>
      {error && <div className="flex flex-wrap items-center gap-x-3 pb-2 text-sm" role="alert">
        <p className="min-w-40 flex-1 text-set-err [overflow-wrap:anywhere]">{error}</p>
        {(!ready || setupError) && <button type="button" className="min-h-11 underline" onClick={() => {
          if (dirty.current && !confirm('Reload the editor and discard unsaved changes?')) return;
          callbacks.current.onDirty?.(false);
          setAttempt(n => n + 1);
        }}>Reload editor</button>}
      </div>}
    </div>
    <div className="set-h5p-native" hidden={!ready}><div ref={container} /></div>
  </section>;
}
