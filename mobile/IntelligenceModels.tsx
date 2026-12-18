import { useEffect, useState } from 'react';
import { ActivityIndicator, Switch, Text, TextInput, View } from 'react-native';
import { Action, Card, Label, Wrap, confirmAction, usePalette } from './IntelligenceUI';
import { useTheme } from './session';
import {
  choose,
  defaults,
  issue,
  type Role,
  type Catalog,
  type Choices,
  type Call,
  type IndexInfo,
} from './intelligence';

type Local = { kind: string; baseUrl: string; models: string[] };
type Setup = { dimensions: number; reranker: string | null };
const roles: Role[] = ['embedding', 'reranking', 'chat'];
const labels = { embedding: 'Embedding', reranking: 'Reranking', chat: 'Answer generation' };
const money = (value: number) =>
  value === 0 ? '$0' : value < 0.0001 ? 'Under $0.0001' : '$' + value.toFixed(4);
export function ModelSettings({
  call,
  info,
  refresh,
}: {
  call: Call;
  info: IndexInfo;
  refresh: () => Promise<void>;
}) {
  const s = useTheme(),
    p = usePalette();
  const [catalog, store] = useState<Catalog>(),
    [cfg, set] = useState<Choices>(),
    [busy, lock] = useState(false),
    [message, notify] = useState('');
  const [servers, list] = useState<Local[]>([]),
    [showForm, toggle] = useState(false),
    [name, setName] = useState(''),
    [url, setUrl] = useState(''),
    [key, setKey] = useState(''),
    [price, change] = useState('');
  const [expanded, expand] = useState(false);
  function load(c: Catalog) {
    store(c);
    const next = c.choices ?? defaults(c);
    set(next);
    change(next.pricePerMillion?.toString() ?? '');
  }
  async function run(task: () => Promise<void>) {
    if (busy) return;
    lock(true);
    notify('');
    try {
      await task();
    } catch (e) {
      notify(issue(e));
    } finally {
      lock(false);
    }
  }
  async function reload() {
    load(await call<Catalog>('/intelligence/models'));
  }
  useEffect(() => {
    void run(reload);
  }, [call]);
  if (!catalog || !cfg)
    return (
      <Card>
        {busy ? (
          <ActivityIndicator />
        ) : (
          <>
            <Text style={s.note}>{message || 'Models unavailable.'}</Text>
            <Action label="Retry" onPress={() => run(reload)} />
          </>
        )}
      </Card>
    );
  const c = catalog,
    config = cfg;
  const parsed = price.trim() === '' ? null : Number(price.trim().replace(',', '.'));
  const invalidPrice =
    config.embedding.provider !== 'local' &&
    parsed !== null &&
    (!Number.isFinite(parsed) || parsed < 0 || parsed > 100000);
  const ready =
    !invalidPrice &&
    roles.every((r) => {
      const option = config[r];
      if (!option) return r !== 'embedding';
      return (
        option.model.trim() &&
        (option.provider === 'local' ? !!c.local : c.providers.some((v) => v.id === option.provider))
      );
    });
  const payload = { ...config, pricePerMillion: config.embedding.provider === 'local' ? 0 : parsed };
  function setup(test: boolean, local = false) {
    const send = () =>
      run(async () => {
        const result = await call<Setup>(
          test ? '/intelligence/test' : '/intelligence/configure',
          local ? { preset: 'local' } : payload,
        );
        if (!test) {
          await refresh();
          await reload();
        }
        notify(
          (test ? 'Connection verified' : 'Saved') +
            ' · ' +
            result.dimensions +
            ' dimensions' +
            (result.reranker ? ' · Reranking ready' : ''),
        );
      });
    if (!test && !local && !config.localOnly)
      confirmAction(
        'Save workspace models?',
        'Selected providers receive the queries and shared text needed for each role. Usage fees may apply.',
        'Save and index',
        send,
      );
    else void send();
  }
  function select(role: Role, id: string) {
    set(choose(c, config, role, id));
    notify('');
    if (role === 'embedding') change('');
  }
  async function add(providerName: string, baseUrl: string, id?: string) {
    const response = await call<{ provider: { id: string } }>('/providers', {
      name: providerName,
      baseUrl,
      apiKey: id ? null : key.trim() || null,
      chatModel: null,
      embedModel: id || null,
      isDefault: false,
    });
    setKey('');
    setName('');
    setUrl('');
    toggle(false);
    const current = await call<Catalog>('/intelligence/models');
    store(current);
    if (id) {
      set(choose(current, config, 'embedding', response.provider.id));
      change('');
    }
    notify(id ? 'Model selected. Test before saving.' : 'Provider connected. Select it below.');
  }
  function register() {
    try {
      const u = new URL(url.trim());
      if (u.protocol !== 'https:' || u.username || u.password || u.hash || u.search) throw Error();
      confirmAction(
        'Connect provider?',
        u.origin + ' will receive your requests when selected. The server stores your key.',
        'Connect',
        () => run(() => add(name.trim(), url.trim().replace(/\/+$/, ''))),
      );
    } catch {
      notify(
        'Use an HTTPS base URL without credentials, query or fragment. For local models, use discovery.',
      );
    }
  }
  return (
    <>
      {c.local && !info.state.localOnly && (
        <Card tinted>
          <Text style={[s.title, { marginTop: 0 }]}>Run on your SET server</Text>
          <Text style={s.body}>
            Index shared knowledge locally. Answers quote the source. No API key required.
          </Text>
          <Text style={s.note}>
            {c.local.cpu} logical CPUs · {c.local.memoryMiB ?? 'Unknown'} MiB limit ·{' '}
            {c.local.recommendation === 'both'
              ? 'Embedding and reranking recommended'
              : 'Embedding only recommended'}
          </Text>
          <Action
            label="Enable SET Local"
            primary
            icon="cpu"
            disabled={busy}
            onPress={() => setup(false, true)}
          />
        </Card>
      )}
      <Card>
        <Label>Workspace models</Label>
        <Text style={s.note}>
          {info.state.localOnly
            ? 'Local search is enabled. Chat and integration settings are separate.'
            : 'Use a different provider for each role, or keep answers extractive.'}
        </Text>
        <Action
          label={expanded ? 'Hide model settings' : 'Manage models'}
          icon="slider.horizontal.3"
          disabled={busy}
          onPress={() => expand(!expanded)}
        />
        {!!message && (
          <Text accessibilityRole="alert" style={s.body}>
            {message}
          </Text>
        )}
        {busy && <ActivityIndicator />}
      </Card>
      {expanded && (
        <View pointerEvents={busy ? 'none' : 'auto'} style={{ gap: 14 }}>
          {c.local && (
            <Card>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Text style={[s.body, { flex: 1, fontWeight: '600' }]}>Only bundled models</Text>
                <Switch
                  accessibilityLabel="Only bundled models"
                  value={config.localOnly}
                  onValueChange={(v) => {
                    set(v ? defaults(c) : { ...config, localOnly: false });
                    change('');
                    notify('');
                  }}
                />
              </View>
              <Text style={s.note}>
                Applies to Intelligence search and Ask. Separate chat and integrations may still use external
                services.
              </Text>
            </Card>
          )}
          {!config.localOnly && (
            <Card>
              <Label>Connections</Label>
              <Action
                label="Find Ollama and LM Studio"
                icon="magnifyingglass"
                onPress={() =>
                  run(async () => {
                    const result = await call<{ servers: Local[] }>('/ai/detect-local');
                    list(result.servers);
                    if (!result.servers.length) notify('No model servers found on the SET host.');
                  })
                }
              />
              {servers.map((server) => (
                <View key={server.baseUrl} style={{ gap: 8 }}>
                  <Text style={s.note}>{server.baseUrl}</Text>
                  {server.models.map((id) => (
                    <Action
                      key={id}
                      label={'Use ' + id + ' for embeddings'}
                      onPress={() => run(() => add(server.kind + ' · ' + id, server.baseUrl + '/v1', id))}
                    />
                  ))}
                </View>
              ))}
              {c.gatewayEnabled && !c.providers.some((v) => v.name === 'SET Cloud (managed)') && (
                <Action
                  label="Connect SET Cloud"
                  onPress={() =>
                    confirmAction(
                      'Connect SET Cloud?',
                      'Model usage may consume workspace credits. Your default chat stays the same.',
                      'Connect',
                      () =>
                        run(async () => {
                          await call('/providers/platform', { isDefault: false });
                          store(await call<Catalog>('/intelligence/models'));
                          notify('SET Cloud connected.');
                        }),
                    )
                  }
                />
              )}
              <Action
                label={showForm ? 'Cancel provider setup' : 'Add HTTPS provider'}
                onPress={() => {
                  toggle(!showForm);
                  setKey('');
                }}
              />
              {showForm && (
                <>
                  <TextInput
                    style={s.field}
                    placeholder="Provider name"
                    accessibilityLabel="Provider name"
                    value={name}
                    onChangeText={setName}
                  />
                  <TextInput
                    style={s.field}
                    placeholder="https://example.org/v1"
                    accessibilityLabel="Provider URL"
                    autoCapitalize="none"
                    keyboardType="url"
                    autoCorrect={false}
                    value={url}
                    onChangeText={setUrl}
                  />
                  <TextInput
                    style={s.field}
                    placeholder="API key if required"
                    accessibilityLabel="API key"
                    secureTextEntry
                    autoCapitalize="none"
                    autoCorrect={false}
                    value={key}
                    onChangeText={setKey}
                  />
                  <Action
                    label="Connect provider"
                    disabled={!name.trim() || !url.trim()}
                    onPress={register}
                  />
                </>
              )}
            </Card>
          )}
          {roles.map((role) => {
            const option = config[role];
            const options = [
              ...(role === 'embedding'
                ? []
                : [{ id: '', name: role === 'chat' ? 'Quote sources' : 'Standard ranking' }]),
              ...(c.local && role !== 'chat' ? [{ id: 'local', name: 'SET Local' }] : []),
              ...(config.localOnly ? [] : c.providers),
            ];
            return (
              <Card key={role}>
                <Label>{labels[role]}</Label>
                <Wrap>
                  {options.map((v) => (
                    <Action
                      key={v.id}
                      label={v.name}
                      selected={(option?.provider || '') === v.id}
                      icon={(option?.provider || '') === v.id ? 'checkmark' : undefined}
                      onPress={() => select(role, v.id)}
                    />
                  ))}
                </Wrap>
                {!options.length && <Text style={s.note}>Connect a provider first.</Text>}
                {option?.provider === 'local' ? (
                  <Text style={s.note}>{option.model}</Text>
                ) : option?.provider ? (
                  <TextInput
                    style={s.field}
                    accessibilityLabel={labels[role] + ' model ID'}
                    placeholder="Model ID"
                    value={option.model}
                    autoCorrect={false}
                    maxLength={160}
                    autoCapitalize="none"
                    onChangeText={(model) => set({ ...config, [role]: { ...option, model } })}
                  />
                ) : null}
              </Card>
            );
          })}
          <Card>
            <Label>Full index estimate</Label>
            {config.embedding.provider !== 'local' && (
              <TextInput
                style={s.field}
                accessibilityLabel="USD per million tokens"
                keyboardType="decimal-pad"
                placeholder="USD per million tokens"
                value={price}
                onChangeText={change}
              />
            )}
            <Text style={s.body}>
              {c.estimatedTokens.toLocaleString()} tokens ·{' '}
              {invalidPrice
                ? 'Invalid price'
                : payload.pricePerMillion === null
                  ? 'Price unknown'
                  : money((c.estimatedTokens * payload.pricePerMillion) / 1e6)}
            </Text>
            <Text style={s.note}>
              Chat and reranking costs are separate. Testing uses sample text. Saving starts indexing and
              replaces the previous selection.
            </Text>
            {busy && <ActivityIndicator />}
            {!!message && <Text style={[s.body, { color: p.accent }]}>{message}</Text>}
            <Action label="Test models" disabled={busy || !ready} onPress={() => setup(true)} />
            <Action label="Save and index" primary disabled={busy || !ready} onPress={() => setup(false)} />
            {info.state.status !== 'disabled' && (
              <Action
                label="Disable and clear vectors"
                danger
                onPress={() =>
                  confirmAction(
                    'Clear shared embeddings?',
                    'Semantic indexing will stop for everyone in this workspace. Original documents stay available.',
                    'Clear vectors',
                    () =>
                      run(async () => {
                        await call('/intelligence/settings', { enabled: false });
                        await refresh();
                        await reload();
                        notify('Indexing disabled.');
                      }),
                    true,
                  )
                }
              />
            )}
          </Card>
        </View>
      )}
    </>
  );
}
