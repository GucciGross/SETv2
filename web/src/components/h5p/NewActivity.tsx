import { useEffect, useRef, useState } from 'react';
import { Plus, Upload } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { api, ApiError } from '../../lib/api';
import { uuid } from '../../lib/utils';
import { studioPath, type H5PActivity, type Placement } from './api';

type Request = { requestId: string; file?: File };

export function NewActivity({ spaceId, placement, disabled, maxPackageMB, ready = true }: {
  spaceId: string; placement?: Placement; disabled?: boolean; maxPackageMB?: number; ready?: boolean;
}) {
  const navigate = useNavigate();
  const file = useRef<HTMLInputElement>(null);
  const current = useRef<Request>();
  const [busy, setBusy] = useState('');
  const [failure, setFailure] = useState<{ message: string; retry?: Request; chooseFile?: boolean }>();
  const locked = disabled || !!busy || !!failure?.retry;
  const path = '/spaces/' + spaceId + '/h5p';

  useEffect(() => () => { current.current = undefined; }, []);

  async function send(request: Request) {
    if (current.current || disabled) return;
    const { requestId, file: selected } = request;
    if (selected && (!/\.h5p$/i.test(selected.name) || !selected.size || selected.size > (maxPackageMB ?? 100) * 1024 * 1024)) {
      setFailure({ message: `Choose a nonempty .h5p file up to ${maxPackageMB ?? 100} MB.`, chooseFile: true });
      return;
    }
    current.current = request;
    setBusy(selected ? 'Importing activity…' : 'Creating draft…');
    setFailure(undefined);
    try {
      const result = selected
        ? await api.upload<{ activity: H5PActivity }>(path + '/import', [selected], { requestId })
        : await api.post<{ activity: H5PActivity }>(path + '/activities', { requestId, placement });
      if (current.current === request) navigate(studioPath(spaceId, result.activity.id));
    } catch (e) {
      if (current.current !== request) return;
      if (e instanceof ApiError && e.status < 500 && ![408, 429].includes(e.status)) {
        setFailure({ message: e.message, chooseFile: !!selected && [400, 413, 415, 422].includes(e.status) });
      } else {
        // Keep this File in memory only. A fresh request could create a second draft.
        setFailure({ message: selected ? 'Couldn’t confirm the import.' : 'Couldn’t confirm the new activity.', retry: request });
      }
    } finally {
      if (current.current === request) {
        current.current = undefined;
        setBusy('');
      }
    }
  }

  return <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
    {maxPackageMB !== undefined && <>
      <input ref={file} hidden type="file" accept=".h5p" aria-label="Import H5P package" disabled={locked}
        onChange={e => {
          const selected = e.target.files?.[0];
          e.target.value = '';
          if (selected) void send({ requestId: uuid(), file: selected });
        }} />
      <button type="button" className="set-btn flex min-h-11 items-center gap-2 max-sm:px-2" disabled={locked} onClick={() => file.current?.click()}>
        <Upload size={15} aria-hidden />Import .h5p
      </button>
    </>}
    <button type="button" className={`${placement ? 'set-btn text-sm' : 'set-btn-primary'} inline-flex min-h-11 items-center gap-2 max-sm:px-2`}
      disabled={locked || !ready} onClick={() => void send({ requestId: uuid() })}>
      <Plus size={15} aria-hidden />Create activity
    </button>
    {busy && <p role="status" className="w-full text-sm text-set-dim">{busy}</p>}
    {failure && <div role="alert" className="basis-full rounded-lg border border-set-warn/50 p-3 text-sm [overflow-wrap:anywhere]">
      <p>{failure.message} {failure.retry && 'Retry here to avoid a duplicate.'}</p>
      <div className="mt-1 flex flex-wrap gap-x-4">
        {failure.retry && <button type="button" disabled={disabled} className="min-h-11 font-semibold text-set-accent"
          onClick={() => void send(failure.retry!)}>{failure.retry.file ? 'Retry import' : 'Retry creation'}</button>}
        {failure.chooseFile && <button type="button" disabled={disabled} className="min-h-11 font-semibold text-set-accent"
          onClick={() => file.current?.click()}>Choose another file</button>}
        <button type="button" className="min-h-11 text-set-dim hover:underline" onClick={() => setFailure(undefined)}>Dismiss</button>
      </div>
    </div>}
  </div>;
}
