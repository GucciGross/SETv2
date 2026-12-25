import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Cpu } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';
import { useApp } from '../stores/app';
import { confirmDialog } from './Confirm';
import Intelligence from './Intelligence';

type PickModel = { provider: string; model: string };
type Role = 'chat' | 'embedding' | 'reranking';
type Config = {
  embedding: PickModel;
  reranking: PickModel | null;
  chat: PickModel | null;
  localOnly: boolean;
  pricePerMillion: number | null;
};
type Provider = { id: string; name: string; chat_model?: string; embed_model?: string; is_default: boolean };
type Catalog = {
  providers: Provider[];
  local: null | {
    cpu: number;
    memoryMiB: number;
    recommendation: string;
    models: { embedding: string; reranking: string };
  };
  choices: Config | null;
  estimatedTokens: number;
  managedEmbeddingModel: string | null;
};
type State = {
  status: string;
  model?: string;
  indexingPercentage: number;
  total: number;
  indexed: number;
  remaining: number;
  estimatedSecondsRemaining: number | null;
  localOnly: boolean;
  embeddingModel: string | null;
  rerankingModel: string | null;
  chatModel: string | null;
};
type Info = { state: State; owner: boolean; manageModels?: boolean; enabled: boolean };
type Server = { kind: string; baseUrl: string; models: string[] };
const labels = { chat: 'Answer generation', embedding: 'Embedding', reranking: 'Reranking' };
const empty: Config = {
  embedding: { provider: '', model: '' },
  reranking: null,
  chat: null,
  localOnly: false,
  pricePerMillion: null,
};

function bundled(local: NonNullable<Catalog['local']>): Config {
  return {
    ...empty,
    localOnly: true,
    embedding: { provider: 'local', model: local.models.embedding },
    reranking: local.recommendation === 'both' ? { provider: 'local', model: local.models.reranking } : null,
  };
}

function initial(catalog?: Catalog): Config {
  if (catalog?.choices) return catalog.choices;
  if (catalog?.local) return bundled(catalog.local);
  const provider = catalog?.providers.find(p => p.embed_model);
  return provider?.embed_model
    ? { ...empty, embedding: { provider: provider.id, model: provider.embed_model } }
    : empty;
}

const pending = {
  enable: 'Enabling SET Local…', test: 'Testing models…', save: 'Saving models…',
  discover: 'Looking for models…', add: 'Connecting provider…', clear: 'Clearing the index…',
};
type Action = keyof typeof pending;
type Feedback = { action: Action; text: string; error?: boolean };

export default function ModelSettings({ spaceId, onboarding = false }: { spaceId: string; onboarding?: boolean }) {
  const base = '/spaces/' + spaceId;
  const path = base + '/intelligence';
  const space = useApp(s => s.spaces.find(item => item.id === spaceId));
  const canAdd = space?.role === 'owner' || space?.role === 'editor' || space?.permissions?.includes('providers');
  const status = useApiResource<Info>(path);
  const info = status.data;
  const canManage = info?.owner || info?.manageModels;
  const models = useApiResource<Catalog>(canManage ? path + '/models' : null);
  const [draft, setDraft] = useState<Config>();
  const [saving, lock] = useState<Action>();
  const [message, notify] = useState<Feedback>();
  const [servers, discovered] = useState<Server[]>([]);
  const denied = [status.error, models.error].some(e => e instanceof ApiError && e.status === 403);
  const catalog = canManage && !denied ? models.data : undefined;
  // A status refresh can update recommendations, but must never discard edits.
  const cfg = draft ?? initial(catalog);
  const s = info?.state;
  const failed = status.error || models.error;
  const loading = status.loading || models.loading;
  const busy = !!saving || !!failed || models.loading;

  function refresh() {
    status.reload();
    models.reload();
  }

  useEffect(() => {
    if (denied || !canManage) {
      setDraft(undefined);
      discovered([]);
      notify(undefined);
    }
  }, [denied, canManage]);

  useEffect(() => {
    if (!info?.enabled || status.error || saving) return;
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') status.reload();
    }, s?.remaining ? 5000 : 30000);
    return () => clearInterval(id);
  }, [info?.enabled, s?.remaining, status.error, status.reload, saving]);

  function set(next: Config) {
    notify(undefined);
    setDraft(next);
  }

  async function run(action: Action, fn: () => Promise<string>) {
    lock(action);
    notify(undefined);
    try {
      notify({ action, text: await fn() });
    } catch (e) {
      const text = e instanceof ApiError && e.status === 403
        ? 'Your access changed. Refresh to check your permissions.'
        : e instanceof ApiError && [400, 422].includes(e.status) ? e.message
        : action === 'enable' && e instanceof ApiError && e.status === 503
          ? 'SET Local is starting or unavailable. Check the intelligence-local service and try again.'
        : action === 'test' ? 'Couldn’t test the models. Check the connection and try again.'
        : action === 'discover' ? 'Couldn’t find model servers. Try again.'
        : 'Couldn’t confirm the change. Refresh status before trying again.';
      notify({ action, text, error: true });
      if (e instanceof ApiError && e.status === 403) refresh();
    } finally {
      lock(undefined);
    }
  }

  function feedback(...actions: Action[]) {
    if (saving && actions.includes(saving)) return <p role="status">{pending[saving]}</p>;
    if (!message || !actions.includes(message.action)) return null;
    return <p role={message.error ? 'alert' : 'status'} className={message.error ? 'text-set-err' : 'text-set-text'}>
      {message.text}
    </p>;
  }

  function activate(action: 'enable' | 'test' | 'save') {
    if (action !== 'enable') {
      const issue = !cfg.embedding.provider ? 'Choose an embedding provider.'
        : [cfg.embedding, cfg.reranking, cfg.chat].some(p => p && !p.model.trim()) ? 'Enter a model for each selected provider.'
        : cfg.pricePerMillion != null && (cfg.pricePerMillion < 0 || cfg.pricePerMillion > 100000) ? 'Enter a price between $0 and $100,000.'
        : '';
      if (issue) {
        notify({ action, text: issue, error: true });
        return;
      }
    }
    const test = action === 'test';
    void run(action, async () => {
      const data = await api.post(path + (test ? '/test' : '/configure'), action === 'enable' ? { preset: 'local' } : cfg);
      if (test) return 'Models verified · ' + data.dimensions + ' dimensions' + (data.reranker ? ' · Reranker ready' : '');
      setDraft(undefined);
      refresh();
      return action === 'enable' ? 'SET Local enabled.' : 'Models saved.';
    });
  }

  function select(role: Role, provider: string) {
    const p = catalog?.providers.find((p) => p.id === provider);
    const model =
      provider === 'local' && role !== 'chat'
        ? catalog?.local?.models[role]
        : role === 'embedding'
          ? p?.embed_model || (p?.name === 'SET Cloud (managed)' ? catalog?.managedEmbeddingModel : '')
          : role === 'chat'
            ? p?.chat_model
            : '';
    set({
      ...cfg,
      [role]: provider || role === 'embedding' ? { provider, model: model || '' } : null,
      ...(role === 'embedding' ? { pricePerMillion: null } : {}),
    });
  }
  async function add(server: Server, id: string) {
    const { provider } = await api.post(base + '/providers', {
      name: server.kind + ' · ' + id,
      baseUrl: server.baseUrl + '/v1',
      embedModel: id,
      chatModel: null,
      isDefault: false,
    });
    models.update(c => ({ ...c, providers: [...c.providers, provider] }));
    set({ ...cfg, localOnly: false, embedding: { provider: provider.id, model: id }, pricePerMillion: null });
    discovered([]);
    return 'Provider added. Save to use it for search.';
  }
  if (onboarding && !catalog?.local && !failed && !message) return null;
  const local = catalog?.local;
  const quick = !!local && !s?.localOnly && !draft;
  return (
    <section className="set-card min-w-0 space-y-4 p-4 text-sm [overflow-wrap:anywhere] sm:p-5" aria-label="Intelligence models">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <Cpu size={19} aria-hidden />
          {onboarding ? 'Search your knowledge locally' : 'Workspace search'}
        </h2>
        {s?.status && !denied && <strong className="text-xs font-medium text-set-dim">
          {s.status === 'disabled' ? 'Indexing off' : s.status === 'empty' ? 'Nothing to index'
            : s.status === 'needs_configuration' ? 'Check models'
            : s.status.charAt(0).toUpperCase() + s.status.slice(1)}
        </strong>}
      </div>
      {failed ? <div role="alert" className="space-y-2">
        <p>{denied ? 'You no longer have access to these settings.'
          : status.error ? 'Couldn’t refresh the search status.' : 'Couldn’t load the model list.'}
          {draft && !denied && ' Your edits are still here.'}</p>
        <button type="button" className="set-btn min-h-11" disabled={loading} onClick={refresh}>Try again</button>
      </div> : loading && !catalog && <p role="status">Checking models…</p>}
      {s && info?.enabled && !denied && (
        <div className="space-y-2">
          {s.total > 0 && <>
            <p>{s.indexed} of {s.total} indexed · {s.indexingPercentage}%
              {s.remaining > 0 && s.estimatedSecondsRemaining != null &&
                ' · About ' + Math.ceil(s.estimatedSecondsRemaining / 60) + ' min left'}
            </p>
            <progress className="block h-2 w-full accent-set-accent" aria-label="Indexing progress"
              max="100" value={s.indexingPercentage} />
          </>}
          {s.embeddingModel && <p className="text-set-dim">
            {s.embeddingModel} · {s.rerankingModel || 'Standard ranking'} · {s.chatModel || 'Quoted answers'}
          </p>}
        </div>
      )}
      {quick && (
        <div className="space-y-3">
          <p>SET Local searches and ranks shared content on your server. Answers quote your sources.
            Chat and integrations keep their own settings.</p>
          {s?.status !== 'disabled' && <p>Switching replaces the workspace’s current search models.</p>}
          <button type="button" className="set-btn-primary min-h-11" disabled={busy} onClick={() => activate('enable')}>
            {s?.status === 'disabled' ? 'Enable SET Local' : 'Switch to SET Local'}
          </button>
        </div>
      )}
      {feedback('enable')}
      {!onboarding && !failed && info && <>
        {!canManage && <p>Ask a workspace owner for permission to configure search.</p>}
        <div className="flex flex-wrap items-center gap-y-2">
          {info.enabled && <Intelligence spaceId={spaceId} fromSettings />}
          <button type="button" className="set-btn min-h-11" disabled={!!saving || loading} onClick={refresh}>
            Refresh status
          </button>
        </div>
      </>}
      {!onboarding && catalog && (
        <details className="min-w-0 border-t border-set-border" open={!local || (!!catalog.choices && !catalog.choices.localOnly)}>
          <summary className="cursor-pointer py-3 font-semibold">Search models{draft ? ' · Unsaved changes' : ''}</summary>
          <fieldset disabled={busy} className="grid min-w-0 gap-4">
            <legend className="sr-only">Choose models</legend>
            {local && <p className="text-set-dim">
              {local.cpu} logical {local.cpu === 1 ? 'CPU' : 'CPUs'}{local.memoryMiB ? ' · ' + local.memoryMiB + ' MiB limit' : ''}
              {' · Recommended '}{local.recommendation === 'both' ? 'embedding and reranking' : 'embedding only'}
            </p>}
            {(local || cfg.localOnly) && (
              <label className="flex min-h-11 items-center gap-2">
                <input type="checkbox" checked={cfg.localOnly}
                  onChange={e => set(e.target.checked && local ? bundled(local) : { ...cfg, localOnly: false })} />
                Use only SET Local models
              </label>
            )}
            {(['embedding', 'reranking', 'chat'] as Role[]).map((role) => (
              <div key={role} className="grid min-w-0 gap-2 sm:grid-cols-2">
                <label className="min-w-0">
                  {labels[role]} provider
                  <select
                    className="set-input mt-1 min-h-11 w-full min-w-0 max-md:text-base"
                    value={cfg[role]?.provider || ''}
                    onChange={(e) => select(role, e.target.value)}
                  >
                    <option value="">
                      {role === 'embedding'
                        ? 'Select provider'
                        : role === 'chat'
                          ? 'Quote passages'
                          : 'Standard ranking'}
                    </option>
                    {catalog.local && role !== 'chat' && <option value="local">SET Local</option>}
                    {!cfg.localOnly &&
                      catalog.providers.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                  </select>
                </label>
                {cfg[role]?.provider && (
                  <label className="min-w-0">
                    {labels[role]} model
                    <input
                      className="set-input mt-1 min-h-11 w-full min-w-0 max-md:text-base"
                      maxLength={160}
                      readOnly={cfg[role]?.provider === 'local'}
                      value={cfg[role]?.model || ''}
                      onChange={(e) => set({ ...cfg, [role]: { ...cfg[role]!, model: e.target.value } })}
                    />
                  </label>
                )}
              </div>
            ))}
            {!cfg.localOnly && <>
              {canAdd ? <Link className="w-fit py-2 text-set-accent underline" to={'/app/space/' + spaceId + '/settings?tab=providers'}>
                Manage AI providers
              </Link> : !catalog.providers.length && <p>Ask a workspace owner to connect an AI provider.</p>}
              {canAdd && !space?.cloud && <>
                <button type="button" className="set-btn min-h-11" onClick={() => run('discover', async () => {
                  discovered([]);
                  const result = await api.get<{ servers: Server[] }>(base + '/ai/detect-local');
                  const found = result.servers.filter(server => server.models.length);
                  discovered(found);
                  return found.length ? 'Adding a model saves a workspace provider.' : 'No models found. Start Ollama or LM Studio and try again.';
                })}>
                  Find Ollama or LM Studio models
                </button>
                {feedback('discover', 'add')}
                {servers.map(server => <div key={server.baseUrl}>
                  <p>{server.baseUrl}</p>
                  {server.models.map(id => <button
                    className="set-btn mr-2 mt-2 min-h-11 max-w-full"
                    type="button" key={id} onClick={() => run('add', () => add(server, id))}
                  >
                    Add {id} for embeddings
                  </button>)}
                </div>)}
              </>}
              <p>Providers receive your query and the shared text they need. Restricted notes stay out of the shared index.
                Chat and reranking may cost extra.</p>
            </>}
            {cfg.embedding.provider !== 'local' && (
              <label>
                Embedding price in USD per million tokens
                <input
                  className="set-input mt-1 min-h-11 w-full min-w-0 max-md:text-base"
                  type="number"
                  min="0" max="100000"
                  step="any"
                  value={cfg.pricePerMillion ?? ''}
                  onChange={(e) =>
                    set({ ...cfg, pricePerMillion: e.target.value === '' ? null : Number(e.target.value) })
                  }
                />
              </label>
            )}
            <p>
              Full index estimate · {catalog.estimatedTokens.toLocaleString()} tokens ·{' '}
              {cfg.embedding.provider === 'local'
                ? 'No provider charge'
                : cfg.pricePerMillion == null
                  ? 'Enter pricing for an estimate'
                  : '$' + ((cfg.pricePerMillion * catalog.estimatedTokens) / 1e6).toFixed(4)}
            </p>
            {feedback('test', 'save', 'clear')}
            <div className="flex flex-wrap gap-2">
              <button type="button" className="set-btn min-h-11" onClick={() => activate('test')}>Test models</button>
              <button type="button" className="set-btn-primary min-h-11" onClick={() => activate('save')}>Save and index</button>
              {draft && <button type="button" className="set-btn-ghost min-h-11" onClick={() => {
                setDraft(undefined);
                notify(undefined);
              }}>Discard edits</button>}
            </div>
            {s?.status !== 'disabled' && (
              <button
                type="button"
                className="set-btn min-h-11 w-fit text-set-err"
                onClick={async () => {
                  if (await confirmDialog({
                    title: 'Turn off indexing?',
                    body: 'This clears shared embeddings for the whole workspace. Source documents stay in SET.',
                    danger: true, confirmLabel: 'Turn off and clear',
                  })) void run('clear', async () => {
                    await api.post(path + '/settings', { enabled: false });
                    setDraft(undefined);
                    refresh();
                    return 'Indexing off. Shared embeddings cleared.';
                  });
                }}
              >
                Turn off indexing
              </button>
            )}
          </fieldset>
        </details>
      )}
    </section>
  );
}
