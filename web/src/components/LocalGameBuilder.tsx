import { useEffect, useId, useState } from 'react';
import { Check, ChevronDown, Download, LoaderCircle } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';

interface Builder {
  access: 'disabled' | 'offline' | 'ready';
  models: { id: string; name: string; size: string; installed: boolean }[];
  active: string | null;
  job: {
    model: string;
    status: 'downloading' | 'testing' | 'failed';
    percent: number | null;
    error?: string;
  } | null;
}

const action = 'set-btn inline-flex min-h-11 items-center justify-center gap-1.5';
const row = 'flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2.5';
type Change = { model: string | null } | 'stop';

export default function LocalGameBuilder({ spaceId, onboarding = false }: { spaceId: string; onboarding?: boolean }) {
  const title = useId();
  const url = '/spaces/' + spaceId + '/ai/game-builder';
  const { data, loading, error, reload } = useApiResource<Builder>(url);
  const [sending, setSending] = useState(false);
  const [failedChange, setFailedChange] = useState<Change>();
  const job = data?.job;
  const running = job?.status === 'downloading' || job?.status === 'testing';
  const unavailable = error instanceof ApiError && [403, 404].includes(error.status);

  // Never overlap a poll with another read. The server owns the installation,
  // so leaving the tab stops only the polling, never the job.
  useEffect(() => {
    if (unavailable || !running || sending || loading) return;
    const timer = window.setTimeout(reload, error ? 5000 : 1200);
    return () => window.clearTimeout(timer);
  }, [unavailable, running, job, sending, loading, error, reload]);

  async function change(request: Change) {
    if (sending) return;
    setSending(true);
    setFailedChange(undefined);
    try {
      if (request === 'stop') await api.post(url + '/cancel', {});
      else await api.post(url, request);
    } catch {
      setFailedChange(request);
    } finally {
      // A lost response may still have started the download. Reconcile first.
      reload();
      setSending(false);
    }
  }

  if (unavailable || (data && !data.access)) return null;
  const locked = sending || (loading && !running);
  const unconfirmed = failedChange === 'stop' ? running : failedChange && (failedChange.model === null
    ? !!data?.active || running : failedChange.model !== data?.active && failedChange.model !== job?.model);
  const check = <button type="button" className={action} disabled={loading || sending}
    onClick={() => { setFailedChange(undefined); reload(); }}>{loading ? 'Checking…' : 'Check again'}</button>;
  const selected = data?.models.find(model => model.id === data.active);
  return <section className={`min-w-0 text-sm text-set-text ${onboarding ? '' : 'mt-7'}`} aria-labelledby={title}>
    <h3 id={title} className="text-lg font-semibold tracking-tight">Local game builder</h3>
    {error ? <div className={row}>
      <p role="alert">Could not check the game builder. Check the connection and try again.</p>{check}
    </div> : !data ? <p role="status" className="mt-2 text-set-dim">Checking game builder…</p> :
      data.access === 'disabled' ? <div className="mt-1 border-b border-set-border pb-2">
        <p className="text-set-dim">The built-in builder creates practice games without a model.</p>
        <details className="group">
          <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1.5 font-medium">
            Set up local models <ChevronDown size={15} aria-hidden className="group-open:rotate-180" />
          </summary>
          <p className="text-set-dim">For self-hosted SET, ask your server operator to add this workspace ID to <code>.env</code>.
            Separate multiple IDs with commas. Then start Ollama on the server.</p>
          <pre className="my-3 whitespace-pre-wrap rounded-lg bg-set-panel p-3 text-xs leading-relaxed [overflow-wrap:anywhere]">
            <code>{'SET_LOCAL_GAME_SPACES=' + spaceId + '\ndocker compose --profile ollama up -d'}</code>
          </pre>
          {check}
        </details>
      </div> : <>
        <p className="mt-1 max-w-prose leading-relaxed text-set-dim">
          {onboarding
            ? 'Choose a model for new game drafts in this workspace. Chat settings stay the same.'
            : 'Use a model on this server for new practice game drafts. Chat settings stay the same. Editors still choose when to publish.'}
        </p>
        {onboarding && running && <p className="mt-1 text-set-dim">You can continue to SET while setup runs.</p>}
        <div className="mt-4 divide-y divide-set-border border-y border-set-border">
          <div className={row}>
            <p role="status" className="flex min-h-11 min-w-0 items-center gap-2 font-semibold">
              <Check size={16} aria-hidden className="shrink-0 text-set-ok" />
              <span>{selected?.name ?? data.active ?? 'Built-in'} <span className="font-normal text-set-dim">
                {data.active && (data.access === 'offline' || !selected?.installed) ? 'selected' : 'active'}
              </span></span>
            </p>
            {data.active && <button type="button" className={action} disabled={locked}
              onClick={() => void change({ model: null })}>Use built-in</button>}
            {running && data.active && <p className="w-full text-xs text-set-dim">
              Stop keeps your current model. Switching to built-in also stops setup.
            </p>}
          </div>
          {data.access === 'offline' && <div className={row}>
            <p role="status" className="flex-1 basis-56 leading-relaxed">Ollama is offline. Check the local service on the server.</p>{check}
          </div>}
          {data.models.map(model => {
            const current = job?.model === model.id ? job : null;
            const failed = current?.status === 'failed';
            const installing = current && !failed;
            if (data.access === 'offline' && !installing) return null;
            const active = data.active === model.id;
            const label = failed ? 'Retry' : model.installed ? 'Use model' : 'Install & use';
            return <div key={model.id} className={row}>
              <div className="min-w-0 flex-1 basis-28">
                <p className="font-medium">{model.name}</p>
                {installing ? <Progress job={current} name={model.name} /> :
                  <p className="mt-0.5 text-xs tabular-nums text-set-dim">{model.size}{model.installed && ' · Installed'}</p>}
              </div>
              {installing ? <button type="button" className={action} disabled={sending}
                aria-label={'Stop installing ' + model.name} onClick={() => void change('stop')}>Stop</button>
                : active && model.installed && !failed ? <span className="text-set-dim">In use</span>
                : <button type="button" className={action} disabled={locked || running} aria-label={label + ' ' + model.name}
                  onClick={() => void change({ model: model.id })}>
                  {!model.installed && !failed && <Download size={15} aria-hidden />}{label}
                </button>}
              {failed && <p role="alert" className="w-full py-1 text-set-err">
                {current.error || 'The model could not be verified. Try again.'}
              </p>}
            </div>;
          })}
        </div>
        {unconfirmed && !loading && <div className={row}>
          <p role="alert" className="flex-1 basis-52">Could not confirm that change. Check the current status before trying again.</p>{check}
        </div>}
      </>}
  </section>;
}

function Progress({ job, name }: { job: NonNullable<Builder['job']>; name: string }) {
  const percent = job.status === 'downloading' && job.percent != null
    ? Math.min(100, Math.max(0, Math.floor(job.percent))) : null;
  return <div className="mt-1 text-xs tabular-nums text-set-dim">
    <div className="flex flex-wrap items-center gap-x-1.5">
      {percent === null && <LoaderCircle size={13} aria-hidden className="motion-safe:animate-spin" />}
      <span role="status">{job.status === 'testing' ? 'Verifying model…' : 'Downloading…'}</span>
      {percent !== null && <span>{percent}% of current layer</span>}
    </div>
    {job.status === 'testing' && <p className="mt-1">The first startup can take a few minutes. You can leave this page.</p>}
    {percent !== null && <div role="progressbar" aria-label={name + ' current layer'} aria-valuenow={percent}
      className="mt-1.5 h-1 max-w-sm overflow-hidden rounded-full bg-set-border">
      <span className="block h-full bg-set-accent motion-safe:transition-[clip-path] duration-200 ease-linear"
        style={{ clipPath: `inset(0 ${100 - percent}% 0 0)` }} />
    </div>}
  </div>;
}
