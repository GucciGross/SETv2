import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Cpu } from 'lucide-react';
import { api } from '../lib/api';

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
export default function ModelSettings({
  spaceId,
  onboarding = false,
}: {
  spaceId: string;
  onboarding?: boolean;
}) {
  const base = '/spaces/' + spaceId,
    path = base + '/intelligence';
  const [info, setInfo] = useState<Info>(),
    [catalog, setCatalog] = useState<Catalog>(),
    [cfg, set] = useState<Config>(empty),
    [busy, lock] = useState(false),
    [message, notify] = useState(''),
    [servers, discovered] = useState<Server[]>([]);
  async function run(fn: () => Promise<void>) {
    lock(true);
    notify('');
    try {
      await fn();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Unable to connect. Check the server.');
    } finally {
      lock(false);
    }
  }
  async function load() {
    const i = await api.get<Info>(path);
    setInfo(i);
    if (!i.owner && !i.manageModels) return;
    const c = await api.get<Catalog>(path + '/models');
    setCatalog(c);
    const provider = c.providers.find((p) => p.embed_model);
    set(
      c.choices ??
        (c.local
          ? {
              ...empty,
              localOnly: true,
              embedding: { provider: 'local', model: c.local.models.embedding },
              reranking:
                c.local.recommendation === 'both'
                  ? { provider: 'local', model: c.local.models.reranking }
                  : null,
            }
          : provider
            ? { ...empty, embedding: { provider: provider.id, model: provider.embed_model! } }
            : empty),
    );
  }
  useEffect(() => {
    void run(load);
  }, [path]);
  useEffect(() => {
    if (!info?.enabled) return;
    const id = setInterval(
      () => {
        if (document.visibilityState === 'visible' && !busy)
          void api
            .get<Info>(path)
            .then(setInfo)
            .catch(() => {});
      },
      info.state?.remaining ? 5000 : 30000,
    );
    return () => clearInterval(id);
  }, [path, info?.enabled, info?.state?.remaining, busy]);
  const s = info?.state;
  if (onboarding && !catalog?.local && !message) return null;
  function activate(preset = false, test = false) {
    void run(async () => {
      const data = await api.post(path + (test ? '/test' : '/configure'), preset ? { preset: 'local' } : cfg);
      if (!test) await load();
      notify(
        (test ? 'Connection verified' : 'Saved') +
          ' · ' +
          data.dimensions +
          ' dimensions' +
          (data.reranker ? ' · Reranker ready' : ''),
      );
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
    setCatalog((c) => c && { ...c, providers: [...c.providers, provider] });
    set({ ...cfg, localOnly: false, embedding: { provider: provider.id, model: id }, pricePerMillion: null });
    notify('Embedding model selected. Test and save to start indexing.');
  }
  return (
    <section className="set-card min-w-0 space-y-4 p-5 text-sm" aria-label="Intelligence models">
      <h2 className="flex items-center gap-2 text-lg font-semibold">
        <Cpu size={19} />
        {onboarding ? 'Search your knowledge locally' : 'Intelligence'}
      </h2>
      {s && (
        <div className="space-y-2">
          <div className="flex flex-wrap justify-between gap-2">
            <strong className="capitalize">{s.status.replaceAll('_', ' ')}</strong>
            <span>
              {s.indexingPercentage}% indexed · {s.indexed} of {s.total}
            </span>
          </div>
          <progress
            className="block h-2 w-full accent-set-accent"
            aria-label="Indexing progress"
            max="100"
            value={s.indexingPercentage}
          />
          {s.remaining > 0 && info.enabled && (
            <p>
              {s.remaining} remaining{' '}
              {s.estimatedSecondsRemaining != null
                ? '· about ' + Math.ceil(s.estimatedSecondsRemaining / 60) + ' min'
                : ''}
            </p>
          )}
          {s.embeddingModel && (
            <p className="break-words text-set-dim">
              {s.embeddingModel} · {s.rerankingModel || 'Standard ranking'} ·{' '}
              {s.chatModel || 'Quoted answers'}
            </p>
          )}
        </div>
      )}
      {catalog?.local && (
        <div className="space-y-2">
          <p>
            SET Local runs on your server. Search and ranking stay local. Answers quote your sources. Separate
            chat and integration settings still apply.
          </p>
          {!onboarding && (
            <p className="text-set-dim">
              {catalog.local.cpu} logical CPUs · {catalog.local.memoryMiB || 'Unreported'} MiB container limit
              · Recommended{' '}
              {catalog.local.recommendation === 'both' ? 'embedding and reranking' : 'embedding only'}
            </p>
          )}
          {!s?.localOnly && (
            <button
              type="button"
              className="set-btn-primary min-h-11"
              disabled={busy}
              onClick={() => activate(true)}
            >
              Enable SET Local
            </button>
          )}
        </div>
      )}
      {message && <p role="status">{message}</p>}
      {busy && <p role="status">Checking models…</p>}
      {!onboarding && catalog && (
        <fieldset disabled={busy} className="grid min-w-0 gap-4 border-t border-set-border pt-4">
          <legend className="font-semibold">Choose models</legend>
          {catalog.local && (
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={cfg.localOnly}
                onChange={(e) =>
                  set(
                    e.target.checked
                      ? {
                          ...empty,
                          localOnly: true,
                          embedding: { provider: 'local', model: catalog.local!.models.embedding },
                          reranking: { provider: 'local', model: catalog.local!.models.reranking },
                        }
                      : { ...cfg, localOnly: false },
                  )
                }
              />
              Only bundled models for Intelligence
            </label>
          )}
          {(['embedding', 'reranking', 'chat'] as Role[]).map((role) => (
            <div key={role} className="grid min-w-0 gap-2 sm:grid-cols-2">
              <label>
                {labels[role]} provider
                <select
                  className="set-input mt-1 w-full min-w-0"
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
                <label>
                  {labels[role]} model
                  <input
                    className="set-input mt-1 w-full min-w-0"
                    readOnly={cfg[role]?.provider === 'local'}
                    value={cfg[role]?.model || ''}
                    onChange={(e) => set({ ...cfg, [role]: { ...cfg[role]!, model: e.target.value } })}
                  />
                </label>
              )}
            </div>
          ))}
          {!cfg.localOnly && (
            <>
              <Link className="underline" to={'/app/space/' + spaceId + '/settings?tab=providers'}>
                Connect SET Cloud or another provider
              </Link>
              <button
                type="button"
                className="set-btn"
                onClick={() =>
                  run(async () => {
                    const result = await api.get(base + '/ai/detect-local');
                    discovered(result.servers);
                    if (!result.servers.length) notify('No local model servers found.');
                  })
                }
              >
                Find installed Ollama and LM Studio models
              </button>
              {servers.map((server) => (
                <div key={server.baseUrl}>
                  <p>{server.baseUrl}</p>
                  {server.models.map((id) => (
                    <button
                      className="set-btn mr-2 mt-2"
                      type="button"
                      key={id}
                      onClick={() => run(() => add(server, id))}
                    >
                      Use {id} for embeddings
                    </button>
                  ))}
                </div>
              ))}
              <p>
                Selected providers receive the query and the shared text needed for their role. Restricted
                notes stay out of the shared index. Chat and reranking charges are separate.
              </p>
            </>
          )}
          {cfg.embedding.provider !== 'local' && (
            <label>
              Embedding price in USD per million tokens
              <input
                className="set-input mt-1"
                type="number"
                min="0"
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
          <div className="flex flex-wrap gap-2">
            <button type="button" className="set-btn" onClick={() => activate(false, true)}>
              Test models
            </button>
            <button type="button" className="set-btn-primary" onClick={() => activate()}>
              Save and index
            </button>
            {s?.status !== 'disabled' && (
              <button
                type="button"
                className="set-btn"
                onClick={() => {
                  if (window.confirm('Clear shared embeddings and turn off semantic indexing?'))
                    void run(async () => {
                      await api.post(path + '/settings', { enabled: false });
                      await load();
                    });
                }}
              >
                Disable and clear vectors
              </button>
            )}
          </div>
        </fieldset>
      )}
      {!onboarding && !info?.owner && !info?.manageModels && info && <p>Ask an owner for access to configure intelligence.</p>}
      {!onboarding && (
        <button type="button" className="set-btn" disabled={busy} onClick={() => run(load)}>
          Refresh status
        </button>
      )}
    </section>
  );
}
