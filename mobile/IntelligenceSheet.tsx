import { useState, useCallback, useRef, useEffect } from 'react';
import {
  Modal,
  ScrollView,
  View,
  Text,
  TextInput,
  ActivityIndicator,
  Pressable,
  AppState,
  Keyboard,
  RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { SymbolView } from 'expo-symbols';
import { useFocusEffect } from 'expo-router';
import { request, useTheme, useWorkspace } from './session';
import { demoOrigin } from './demo';
import { phoneHost } from './servers';
import { Action, Card, Label, Wrap, usePalette, confirmAction } from './IntelligenceUI';
import { ModelSettings } from './IntelligenceModels';
import {
  type Call,
  type Catalog,
  type IndexInfo,
  type Result,
  type Queue,
  type Source,
  issue,
  lookup,
  reviewBody,
  revisionLabel,
  citedPage,
} from './intelligence';

type Tab = 'Ask' | 'Search' | 'Review' | 'Index';
type Props = { query?: string; initial?: Tab; home?: boolean };

function Progress({ info }: { info: IndexInfo }) {
  const s = useTheme(),
    p = usePalette(),
    v = info.state;
  return (
    <Card>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Label>{v.status.replaceAll('_', ' ')}</Label>
        <Text style={[s.title, { marginTop: 0 }]}>{v.indexingPercentage}%</Text>
      </View>
      <View
        accessibilityRole="progressbar"
        accessibilityLabel="Knowledge indexed"
        accessibilityValue={{ min: 0, max: 100, now: v.indexingPercentage }}
        style={{ height: 8, borderRadius: 4, backgroundColor: p.subtle }}
      >
        <View
          style={{
            height: 8,
            borderRadius: 4,
            width: `${v.indexingPercentage}%`,
            backgroundColor: v.status === 'ready' ? p.green : p.accent,
          }}
        />
      </View>
      <Text style={s.body}>
        {v.indexed} of {v.total} indexed · {v.remaining} left
      </Text>
      {info.enabled && v.remaining > 0 && (
        <Text style={s.note}>
          {v.estimatedSecondsRemaining === null
            ? 'Estimating time…'
            : 'About ' + Math.ceil(v.estimatedSecondsRemaining / 60) + ' min remaining'}
          {v.estimatedIndexCostUsd !== null ? ' · $' + v.estimatedIndexCostUsd.toFixed(4) : ''}
        </Text>
      )}
      {v.failed && <Text style={s.note}>Indexing failed. A retry is scheduled.</Text>}
      {v.lastIndexedAt && (
        <Text style={s.note}>Last check · {new Date(v.lastIndexedAt).toLocaleString()}</Text>
      )}
      {v.embeddingModel && (
        <>
          <Label>{v.localOnly ? 'Local on SET server' : 'Current models'}</Label>
          <Text style={s.note}>
            Embedding · {v.embeddingModel}
            {'\n'}Reranking · {v.rerankingModel || 'Standard ranking'}
            {'\n'}Answer · {v.chatModel || 'Quoted sources'}
          </Text>
        </>
      )}
      <Text style={s.note}>{v.stale} records over a year old</Text>
    </Card>
  );
}
export default function IntelligenceEntry({ query = '', initial = 'Ask', home = false }: Props) {
  const { session, space } = useWorkspace(),
    s = useTheme(),
    p = usePalette();
  const [open, present] = useState(false),
    [info, update] = useState<IndexInfo>();
  const call = useCallback<Call>(
    (path, body) => request(session, '/spaces/' + space.id + path, body),
    [session, space.id],
  );
  const [localReady, setLocalReady] = useState(false);
  const supported = session.origin !== demoOrigin && session.origin !== phoneHost;
  const refresh = useCallback(async () => {
    update(await call<IndexInfo>('/intelligence'));
  }, [call]);
  useFocusEffect(
    useCallback(() => {
      if (!supported || !home || open) return;
      let active = true;
      setLocalReady(false);
      call<IndexInfo>('/intelligence')
        .then(async (v) => {
          if (!active) return;
          update(v);
          if (v.fullAccess && v.owner && v.state.status === 'disabled') {
            const catalog = await call<Catalog>('/intelligence/models').catch(() => null);
            if (active) setLocalReady(!!catalog?.local);
          }
        })
        .catch(() => {
          if (active) update(undefined);
        });
      return () => {
        active = false;
      };
    }, [call, home, supported, open]),
  );
  const [connecting, lock] = useState(false),
    [message, notify] = useState('');
  if (!supported) return null;
  const offer = home && localReady && info?.fullAccess && info.owner && info.state.status === 'disabled';
  return (
    <>
      <View style={{ borderRadius: 18, backgroundColor: p.surface, paddingHorizontal: 15 }}>
        <Pressable
          accessibilityRole="button"
          onPress={() => present(true)}
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            gap: 13,
            paddingVertical: 16,
            opacity: pressed ? 0.65 : 1,
          })}
        >
          <View style={{ padding: 10, borderRadius: 14, backgroundColor: p.tint }}>
            <SymbolView
              name={initial === 'Index' ? 'slider.horizontal.3' : 'sparkles'}
              size={23}
              tintColor={p.accent}
            />
          </View>
          <View style={{ flex: 1, gap: 3 }}>
            <Text style={[s.body, { fontWeight: '600' }]}>
              {initial === 'Index'
                ? 'Intelligence settings'
                : query.trim()
                  ? 'Search all workspace knowledge'
                  : 'SET Intelligence'}
            </Text>
            <Text style={s.note}>
              {home && info?.enabled ? info.state.indexingPercentage + '% indexed · ' : ''}
              {initial === 'Index' ? 'Models, progress and usage' : 'Ask, find sources and review'}
            </Text>
          </View>
          <SymbolView name="chevron.right" size={15} tintColor={p.accent} />
        </Pressable>
        {offer && (
          <View style={{ gap: 8, paddingBottom: 15 }}>
            <Text style={s.note}>
              Index shared knowledge on your SET server. Local answers quote passages. Chat settings stay
              separate.
            </Text>
            <Action
              primary
              disabled={connecting}
              label={connecting ? 'Connecting…' : 'Enable SET Local'}
              onPress={async () => {
                lock(true);
                notify('');
                try {
                  await call('/intelligence/configure', { preset: 'local' });
                  await refresh();
                } catch (e) {
                  notify(issue(e));
                } finally {
                  lock(false);
                }
              }}
            />
            {!!message && <Text style={s.note}>{message}</Text>}
          </View>
        )}
      </View>
      {open && (
        <Modal visible presentationStyle="pageSheet" onRequestClose={() => present(false)}>
          <WorkspaceSheet call={call} initial={initial} query={query} close={() => present(false)} />
        </Modal>
      )}
    </>
  );
}

function WorkspaceSheet({
  call,
  initial,
  query,
  close,
}: {
  call: Call;
  initial: Tab;
  query: string;
  close: () => void;
}) {
  const s = useTheme(),
    p = usePalette(),
    { space, session } = useWorkspace();
  const [tab, select] = useState<Tab>(initial),
    [text, type] = useState(query.slice(0, 500)),
    [result, show] = useState<Result>(),
    [info, update] = useState<IndexInfo>();
  const [queue, load] = useState<Queue>(),
    [offset, page] = useState(0),
    [busy, lock] = useState(false),
    [message, notify] = useState(''),
    [statusError, report] = useState('');
  const [details, explain] = useState(false);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null),
    generation = useRef(0);
  const refresh = useCallback(async () => {
    const seq = ++generation.current;
    try {
      const v = await call<IndexInfo>('/intelligence');
      if (seq !== generation.current) return;
      update(v);
      report('');
      if (!v.fullAccess)
        show((prev) =>
          prev?.sources.some((h) => h.kind === 'collection' || h.kind === 'linked') ? undefined : prev,
        );
    } catch (e) {
      if (seq !== generation.current) return;
      update(undefined);
      report(issue(e));
      show(undefined);
      load(undefined);
    }
  }, [call]);
  useEffect(() => {
    void refresh();
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') void refresh();
    });
    return () => {
      sub.remove();
      generation.current++;
    };
  }, [refresh]);
  useEffect(() => {
    const timer = setInterval(
      () => {
        if (AppState.currentState === 'active') void refresh();
      },
      tab === 'Index' && info?.state.remaining ? 5000 : 30000,
    );
    return () => clearInterval(timer);
  }, [refresh, tab, !!info?.state.remaining]);
  async function run(task: () => Promise<void>) {
    if (busy) return;
    Keyboard.dismiss();
    notify('');
    lock(true);
    try {
      await task();
    } catch (e) {
      notify(issue(e));
      scroll.current?.scrollTo({ y: 0, animated: false });
    } finally {
      lock(false);
    }
  }
  async function search(mode: 'Ask' | 'Search', value: string) {
    show(undefined);
    explain(false);
    const answer = await lookup(call, mode, value);
    show(answer);
  }
  function review(source: Source, decision: string) {
    const save = () =>
      run(async () => {
        await call('/intelligence/review', reviewBody(source, decision));
        try {
          if (tab === 'Search') await search('Search', text);
          notify('Review saved for this revision.');
        } catch {
          notify('Review saved. Search again to refresh the results.');
        }
        scroll.current?.scrollTo({ y: 0, animated: false });
      });
    if (decision === 'verified' || decision === 'superseded')
      confirmAction(
        'Mark revision as ' + decision + '?',
        source.title +
          ' · ' +
          source.revision.slice(0, 8) +
          '\nThis changes ranking for everyone in this workspace.',
        'Confirm',
        save,
      );
    else void save();
  }
  async function fetchQueue(n: number) {
    const data = await call<Queue>('/intelligence/maintenance?offset=' + n);
    load(data);
    page(n);
    scroll.current?.scrollTo({ y: 0, animated: false });
  }
  function change(next: Tab) {
    if (next === tab) return;
    Keyboard.dismiss();
    select(next);
    notify('');
    show(undefined);
    scroll.current?.scrollTo({ y: 0, animated: false });
    if (next === 'Review') void run(() => fetchQueue(0));
    if (next === 'Index') void refresh();
  }
  const tools = tab === 'Ask' || tab === 'Search';
  const canSubmit = tools && text.trim().length >= 2 && !busy;
  const submit = () => {
    if (canSubmit && (tab === 'Ask' || tab === 'Search')) void run(() => search(tab, text));
  };
  return (
    <SafeAreaView style={s.screen} edges={['bottom', 'left', 'right']}>
      <View style={{ paddingHorizontal: 18, paddingTop: 12, gap: 10, paddingBottom: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View style={{ flex: 1 }}>
            <Text numberOfLines={1} style={s.note}>
              {space.name}
            </Text>
            <Text style={[s.title, { marginTop: 0 }]}>SET Intelligence</Text>
          </View>
          <Pressable accessibilityRole="button" onPress={close}>
            <Text style={s.action}>Done</Text>
          </Pressable>
        </View>
        <View style={{ flexDirection: 'row', borderRadius: 14, padding: 3, backgroundColor: p.subtle }}>
          {(['Ask', 'Search', 'Review', 'Index'] as const).map((t) => (
            <Pressable
              key={t}
              accessibilityRole="tab"
              disabled={busy}
              accessibilityState={{ selected: t === tab }}
              onPress={() => change(t)}
              style={{
                flex: 1,
                alignItems: 'center',
                justifyContent: 'center',
                minHeight: 44,
                backgroundColor: t === tab ? p.surface : 'transparent',
                borderRadius: 11,
              }}
            >
              <Text
                style={{
                  fontSize: 15,
                  fontWeight: t === tab ? '700' : '500',
                  color: t === tab ? p.accent : p.ink,
                }}
              >
                {t}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>
      <ScrollView
        ref={scroll}
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        contentContainerStyle={{ paddingHorizontal: 18, paddingBottom: 70, gap: 14 }}
        refreshControl={
          <RefreshControl
            refreshing={false}
            onRefresh={() => {
              void refresh();
              if (tab === 'Review') void run(() => fetchQueue(offset));
            }}
          />
        }
      >
        {tools && (
          <>
            <TextInput
              style={[s.field, { backgroundColor: p.surface, minHeight: 60 }]}
              multiline
              submitBehavior="submit"
              returnKeyType="search"
              accessibilityLabel={tab === 'Ask' ? 'Ask a question' : 'Search knowledge'}
              maxLength={500}
              value={text}
              editable={!busy}
              placeholder={tab === 'Ask' ? 'What would you like to know?' : 'Find a phrase, file or topic'}
              onChangeText={(v) => {
                type(v);
                show(undefined);
                notify('');
              }}
              onSubmitEditing={submit}
            />
            <Action
              label={tab === 'Ask' ? 'Ask SET' : 'Search knowledge'}
              onPress={submit}
              disabled={!canSubmit}
              primary
              icon={tab === 'Ask' ? 'sparkles' : 'magnifyingglass'}
            />
            {!result && !busy && (
              <Text style={s.note}>
                {tab === 'Ask'
                  ? 'Ask uses shared sources. Open Search for other notes you can access.'
                  : 'Search covers pages, notebooks, training, database rows and indexed media.'}
              </Text>
            )}
          </>
        )}
        {busy && <ActivityIndicator color={p.accent} />}
        {!!message && (
          <Text accessibilityRole="alert" style={s.body}>
            {message}
          </Text>
        )}
        {!!statusError && (
          <Card>
            <Text style={s.note}>{statusError}</Text>
            <Action label="Retry connection" onPress={refresh} />
          </Card>
        )}
        {info && !info.fullAccess && session.connection && (
          <Card>
            <Label>Shared access · {session.connection.device.slice(0, 8)}</Label>
            <Text style={s.note}>
              For personal search, reviews and eligible model settings, open Connect iPhone on your dashboard.
              Turn on Full Intelligence for this device.
            </Text>
            <Action label="Refresh permissions" onPress={refresh} />
          </Card>
        )}
        {tools && result && (
          <>
            <Card tinted>
              <Label>
                {result.mode === 'search'
                  ? 'Search results'
                  : result.mode === 'extractive'
                    ? 'Source excerpt'
                    : result.mode}
              </Label>
              {!!result.answer && (
                <Text selectable style={s.body}>
                  {result.answer}
                </Text>
              )}
              {!result.sources.length && !result.answer && (
                <Text style={s.body}>No matching evidence. Try fewer keywords.</Text>
              )}
              <Text style={[s.body, { fontWeight: '600' }]}>
                {result.confidencePercentage}% evidence score · {result.confidence}
              </Text>
              <Text style={s.note}>
                {result.sources.length} passages · {result.semantic ? 'Hybrid' : 'Keyword'}
                {result.reranked ? ' + reranking' : ''} · {result.latencyMs} ms
                {result.indexingPercentage !== undefined
                  ? ' · ' + result.indexingPercentage + '% indexed'
                  : ''}
              </Text>
              {result.distinctRelevantSources !== undefined && (
                <Text style={s.note}>{result.distinctRelevantSources} distinct relevant sources</Text>
              )}
              {result.degraded && <Text style={s.note}>Model unavailable. Showing available evidence.</Text>}
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: details }}
                onPress={() => explain(!details)}
              >
                <Text style={s.action}>How is this scored?</Text>
              </Pressable>
              {details && <Text style={s.note}>{result.confidenceBasis}</Text>}
            </Card>
            {result.flags.map((f) => (
              <Card key={f.left + '-' + f.right}>
                <Label>
                  {f.type} · [{f.left}] [{f.right}]
                </Label>
                <Text style={s.body}>{f.reason}</Text>
              </Card>
            ))}
            {result.sources.map((h) => (
              <Card key={[h.id, h.revision, h.releaseId, h.marker].join(':')}>
                <Label>
                  {h.kind} {h.locator ? ' · ' + h.locator : ''}
                </Label>
                <Text style={[s.title, { marginTop: 0 }]}>
                  [{h.marker}] {h.title || 'Untitled'}
                </Text>
                <Text style={s.note}>
                  {new Date(h.updatedAt).toLocaleDateString()} · {h.revision.slice(0, 8)}
                </Text>
                {!!revisionLabel(h) && (
                  <Text style={[s.note, { fontWeight: '700', color: h.superseded ? p.accent : p.green }]}>
                    {revisionLabel(h)}
                  </Text>
                )}
                <Text selectable style={s.body}>
                  {h.excerpt}
                </Text>
                <Text style={s.note}>{h.reasons.join(' · ')}</Text>
                {h.kind === 'page' && !h.superseded && <Original read={() => citedPage(call, h)}
                  label={h.releaseId ? 'Open approved source' : 'Open cited page'} />}
                {h.kind === 'linked' && <Original label="Open current note"
                  read={async () => (await call<{ markdown: string }>('/memory-notes/' + h.id)).markdown} />}
                {tab === 'Search' && info?.fullAccess && !['collection', 'linked'].includes(h.kind) && (
                  <Wrap>
                    {['useful', 'irrelevant', ...(info.owner || info.verifySources ? ['verified', 'superseded'] : [])].map((d) => (
                      <Action
                        key={d}
                        label={d[0].toUpperCase() + d.slice(1)}
                        onPress={() => review(h, d)}
                        disabled={busy}
                      />
                    ))}
                  </Wrap>
                )}
              </Card>
            ))}
          </>
        )}
        {tab === 'Index' && info && (
          <>
            <Progress info={info} />
            {info.owner && info.fullAccess && <ModelSettings call={call} info={info} refresh={refresh} />}
            {info.metrics && (
              <Card>
                <Label>Shared searches · Last 30 days</Label>
                <Text style={s.body}>
                  {info.metrics.searches || 0} searches · {info.metrics.gaps || 0} empty ·{' '}
                  {info.metrics.conflicts || 0} conflicts
                </Text>
                <Text style={s.note}>
                  {info.metrics.latency || 0} ms average · {info.metrics.reranked || 0} reranked
                </Text>
              </Card>
            )}
            <Action label="Refresh status" icon="arrow.clockwise" onPress={refresh} />
          </>
        )}
        {tab === 'Review' && (
          <>
            <Text style={s.note}>
              {queue?.guidance || 'Check pages for missing content, duplicates and older versions.'}
            </Text>
            {!busy && <Action label="Refresh review queue" onPress={() => run(() => fetchQueue(0))} />}
            {queue?.findings.length === 0 && <Text style={s.body}>No page issues detected.</Text>}
            {queue?.findings.map((f) => (
              <Card key={f.id + f.revision}>
                <Label>{f.reason}</Label>
                <Text style={s.body}>{f.title || 'Untitled'}</Text>
                <Text style={s.note}>
                  {new Date(f.updated_at).toLocaleDateString()} · {f.revision.slice(0, 8)}
                </Text>
                <ReviewPage id={f.id} />
                {f.compare && (
                  <>
                    <Label>Compare with</Label>
                    <Text style={s.body}>{f.compare_title || 'Untitled'}</Text>
                    <ReviewPage key={f.compare} id={f.compare} />
                  </>
                )}
              </Card>
            ))}
            <Wrap>
              {offset > 0 && (
                <Action label="Previous" disabled={busy} onPress={() => run(() => fetchQueue(offset - 50))} />
              )}
              {queue?.more && (
                <Action label="Next" disabled={busy} onPress={() => run(() => fetchQueue(offset + 50))} />
              )}
            </Wrap>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function ReviewPage({ id }: { id: string }) {
  const { session } = useWorkspace();
  return <Original label="Open page for review" read={async () => {
    const { page } = await request(session, '/pages/' + id);
    if (!page) throw Error('Page unavailable. Refresh the review queue.');
    const note = page.superseded ? 'Superseded revision' : page.workingCopy ? 'Working copy' : '';
    return (note ? note + ' · Check Home for approved procedures.\n\n' : '') + (page.markdown || 'No text content.');
  }} />;
}

function Original({ label, read }: { label: string; read: () => Promise<string> }) {
  const s = useTheme();
  const [content, set] = useState<string>();
  const [busy, lock] = useState(false);
  const [error, report] = useState('');
  async function open() {
    if (content !== undefined) {
      set(undefined);
      return;
    }
    lock(true);
    report('');
    try {
      set(await read() || 'No text content.');
    } catch (e) {
      report(issue(e));
    } finally {
      lock(false);
    }
  }
  return (
    <>
      <Action
        label={busy ? 'Loading…' : content === undefined ? label : 'Close source'}
        onPress={open}
        disabled={busy}
        icon="doc.text"
      />
      {!!error && <Text accessibilityRole="alert" style={s.note}>{error}</Text>}
      {content !== undefined && <Text selectable style={s.body}>{content}</Text>}
    </>
  );
}
