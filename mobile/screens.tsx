import { useCallback, useMemo, useState } from 'react';
import { FlatList, Keyboard, Linking, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import IntelligenceEntry from './IntelligenceSheet';
import { linkLabel } from './connect';
import { demoOrigin, go } from './demo';
import { cached } from './offline';
import { LearningHome } from './LearningHome';
import { PageReader } from './PageReader';
import { PrivateNotes } from './PrivateNotes';
import { matchesTitle, pageList, type PageSummary } from './reading';
import { PushSettings } from './device';
import { Workspaces } from './Workspaces';
import { useTheme, useWorkspace } from './session';
import { Header, Icon, IconButton, Notice, TextAction, usePalette } from './ui';

function useResource<T>(path: string, name: string) {
  const { session, space } = useWorkspace();
  const [result, set] = useState<{ path: string; data?: T; offlineAt?: number; error?: string }>();
  const [busy, loading] = useState(true);
  const [version, bump] = useState(0);
  const reload = useCallback(() => bump(n => n + 1), []);
  useFocusEffect(useCallback(() => {
    if (!path) return;
    let active = true;
    loading(true);
    cached(session, '/spaces/' + space.id + path).then((data) => {
      if (active) set({ path, data, offlineAt: data.offline ? data.savedAt : undefined });
    }).catch((e) => {
      if (active) set({ path, error: e?.status === 403 ? 'You don’t have access to ' + name + '.'
        : 'Could not load ' + name + '. Check your connection and try again.' });
    }).finally(() => { if (active) loading(false); });
    return () => { active = false; };
  }, [session, space.id, path, name, version]));
  // Keep this list in place through refreshes, never show another filter's results.
  const { data, offlineAt, error } = result?.path === path ? result : {};
  const status = !path ? null : offlineAt || error ? <View>
    {error ? <Notice error>{error}</Notice> : <Notice icon="icloud.slash">
      Offline · Saved {new Date(offlineAt!).toLocaleString()}. This copy may be out of date.
    </Notice>}
    <TextAction label={error ? 'Try again' : 'Refresh ' + name} disabled={busy} icon="arrow.clockwise" onPress={reload} />
  </View> : !data ? <Notice busy>Loading {name}…</Notice> : null;
  return { data, status, reload, refreshing: busy && !!data };
}

function updated(stamp: string) {
  const time = new Date(stamp);
  const now = new Date();
  return time.toDateString() === now.toDateString()
    ? time.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    : time.toLocaleDateString(undefined, { day: 'numeric', month: 'short',
      year: time.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}

type Selection = { id: string; title: string };

function PageRow({ page, read }: { page: PageSummary; read: (id: string, title: string) => void }) {
  const s = useTheme();
  const title = page.title || 'Untitled';
  return <Pressable accessibilityRole="button" onPress={() => read(page.id, title)}
    accessibilityLabel={title + ', updated ' + new Date(page.updated_at).toLocaleString()}
    style={({ pressed }) => [s.row, { flexDirection: 'row', gap: 12, alignItems: 'center', minHeight: 58,
      opacity: pressed ? 0.58 : 1 }]}>
    {page.icon ? <Text style={s.body}>{page.icon}</Text> : <Icon name="doc.text" size={21} color={s.note.color} />}
    <Text style={[s.body, { flex: 1, fontWeight: '500' }]}>{title}</Text>
    <Text style={[s.note, { maxWidth: '33%', textAlign: 'right' }]}>{updated(page.updated_at)}</Text>
  </Pressable>;
}

export function Library({ home = false }: { home?: boolean }) {
  const s = useTheme();
  const { space } = useWorkspace();
  const { data, status, reload, refreshing } = useResource<{ pages: PageSummary[] }>('/pages', 'pages');
  const [query, search] = useState('');
  const [selected, select] = useState<Selection>();
  const pages = useMemo(() => pageList(data?.pages ?? []), [data]);
  const filtered = useMemo(() => query.trim() ? pages.filter(p => matchesTitle(p, query)) : pages, [pages, query]);
  function read(id: string, title: string) {
    Keyboard.dismiss();
    select({ id, title });
  }
  const empty = !!data && !filtered.length ? <View style={{ paddingVertical: 20, gap: 6 }}>
    <Text accessibilityRole="header" style={s.subject}>
      {query.trim() ? 'No matching titles' : 'No pages yet'}
    </Text>
    <Text style={s.note}>{query.trim() ? 'Try another title.'
      : space.role === 'viewer' ? 'Shared pages will appear here.' : 'Open Create to write the first page.'}</Text>
    {!!query.trim() && <TextAction label="Show all pages" onPress={() => search('')} />}
  </View> : undefined;

  return <>
    {home ? <LearningHome header={<IntelligenceEntry home />} refreshPages={reload} refreshingPages={refreshing}
      footer={<>{status}{empty}{pages.slice(0, 6).map(page => <PageRow key={page.id} page={page} read={read} />)}</>} />
    : <SafeAreaView style={s.screen} edges={['top', 'left', 'right']}>
      <FlatList
        data={filtered} keyExtractor={p => p.id}
        renderItem={({ item }) => <PageRow page={item} read={read} />}
        keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
        onRefresh={reload} refreshing={refreshing}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={[s.column, { paddingTop: 16, paddingBottom: 64 }]}
        ListHeaderComponent={<View>
          <Header title="Library" workspace={space.name}><PrivateNotes /></Header>
          <View style={[s.field, s.bar, { paddingVertical: 0, paddingRight: 0, gap: 10 }]}>
            <Icon name="magnifyingglass" color={s.note.color} />
            <TextInput style={[s.body, { flex: 1, paddingHorizontal: 0, minHeight: 48 }]}
              accessibilityLabel="Search titles" placeholder="Search titles" placeholderTextColor={s.note.color}
              returnKeyType="search" autoCapitalize="none" autoCorrect={false}
              value={query} onChangeText={search} />
            {!!query && <IconButton name="xmark.circle.fill" label="Clear search" onPress={() => search('')} />}
          </View>
          <View style={[s.bar, { flexWrap: 'wrap', minHeight: 46, paddingTop: 4 }]}>
            <Text accessibilityLiveRegion="polite" style={s.note}>{data
              ? filtered.length + (filtered.length === 1 ? ' page' : ' pages') : ''}</Text>
            <IntelligenceEntry initial="Search" query={query} />
          </View>
          {status}
        </View>}
        ListEmptyComponent={empty} />
    </SafeAreaView>}
    {selected && <PageReader {...selected} close={() => select(undefined)} changed={reload} />}
  </>;
}

type Event = {
  id: string;
  actor_name: string;
  type: string;
  created_at: string;
  payload?: { agentName?: string; title?: string; pageId?: string; pageTitle?: string };
};

const events: Record<string, string> = {
  agent_edit: 'edited the page', page_created: 'created the page', page_updated: 'updated the page',
  page_restored: 'restored a version', page_deleted: 'deleted the page', comment: 'commented',
  assigned: 'assigned learning', training_imported: 'imported a path', source_added: 'added sources',
  member_joined: 'invited a member', member_removed: 'removed a member',
  share_created: 'published a public link', share_revoked: 'revoked a public link',
};

export function Activity() {
  const s = useTheme(), p = usePalette();
  const { space } = useWorkspace();
  const [agents, filter] = useState(false);
  const [selected, select] = useState<Selection>();
  const { data, status, reload, refreshing } = useResource<{ activities: Event[] }>(
    '/activity?limit=100' + (agents ? '&type=agent_edit' : ''), 'activity',
  );

  function event({ item: a }: { item: Event }) {
    const title = a.payload?.title || a.payload?.pageTitle;
    const agent = a.payload?.agentName;
    const author = agent ? agent + ' via ' + a.actor_name : a.actor_name;
    const description = author + (events[a.type] ? ' ' + events[a.type] : ' · ' + a.type.replaceAll('_', ' '));
    const id = a.type !== 'page_deleted' && a.payload?.pageId;
    const body = <View style={[s.row, { gap: 8, flexDirection: 'row', alignItems: 'center' }]}>
      <View style={{ flex: 1, gap: 4 }}>
        {!!title && <Text style={s.subject}>{title}</Text>}
        <Text style={title ? s.note : s.body}>{description}</Text>
      </View>
      <Text style={[s.note, { maxWidth: '30%', textAlign: 'right' }]}>{updated(a.created_at)}</Text>
      {!!id && <Icon name="chevron.right" size={17} color={s.note.color} />}
    </View>;
    return id ? <Pressable accessibilityRole="button" accessibilityHint="Opens the current page"
      onPress={() => select({ id, title: title || 'Untitled' })}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}>{body}</Pressable> : body;
  }

  return <SafeAreaView style={s.screen} edges={['top', 'left', 'right']}>
    <FlatList data={data?.activities ?? []} keyExtractor={a => a.id} renderItem={event}
      onRefresh={reload} refreshing={refreshing} contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={[s.column, { paddingTop: 16, paddingBottom: 64 }]}
      ListHeaderComponent={<View>
        <Header title="Activity" workspace={space.name} />
        <View style={{ flexDirection: 'row', borderRadius: 14, padding: 4, backgroundColor: p.subtle, marginBottom: 8 }}>
          {['All events', 'Agent edits'].map((label, index) => {
            const selected = agents === (index === 1);
            return <Pressable key={label} accessibilityRole="tab" accessibilityState={{ selected }}
              onPress={() => filter(index === 1)}
              style={({ pressed }) => ({ flex: 1, minHeight: 44, justifyContent: 'center',
                borderRadius: 11, opacity: pressed ? 0.6 : 1, backgroundColor: selected ? p.surface : 'transparent' })}>
              <Text style={[s.caption, { textAlign: 'center', color: selected ? p.accent : p.ink }]}>{label}</Text>
            </Pressable>;
          })}
        </View>
        {status}
      </View>}
      ListEmptyComponent={data ? <Text style={[s.body, { marginTop: 12 }]}>
        {agents ? 'No recent agent edits.' : 'No recent activity.'}
      </Text> : undefined} />
    {selected && <PageReader {...selected} close={() => select(undefined)} changed={reload} />}
  </SafeAreaView>;
}

type Agent = { id: string; client_name: string; label?: string; policy: string; sponsor: string };

export function Connect() {
  const s = useTheme();
  const { space, session, switchServer, logout } = useWorkspace();
  const demo = session.origin === demoOrigin;
  const [error, fail] = useState('');
  const { data, status } = useResource<{ agents: Agent[] }>(space.role === 'owner' ? '/mcp/agents' : '', 'agents');
  return <SafeAreaView style={s.screen} edges={['top', 'left', 'right']}>
    <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={[s.column, { paddingTop: 16, paddingBottom: 64 }]}>
      <Header workspace={space.name} title="Connect" />
      {demo ? <Text style={s.body}>Pages and progress stay on this device until you leave the demo or reload SET.</Text>
        : <Text selectable style={s.note}>{linkLabel(session)}</Text>}
      {session.connection && <Notice>Paired with this workspace. Sign out here or revoke access from Connect iPhone on the dashboard.</Notice>}
      {!demo && <Workspaces />}
      {go ? <Notice>Expo Go · Offline sync, push and incoming shares require a native build.</Notice> : <PushSettings />}
      <IntelligenceEntry initial="Index" />
      {space.role === 'owner' && <>
        <Text accessibilityRole="header" style={s.title}>{demo ? 'Sample agents' : 'Agents'}</Text>
        {status}
        {data?.agents.length === 0 && <Notice>No connected agents.</Notice>}
        {data?.agents.map(a => <View style={s.row} key={a.id}>
          <Text style={s.subject}>{a.label || a.client_name}</Text>
          <Text style={s.note}>{a.sponsor} · {a.policy === 'granted' ? 'As authorized'
            : a.policy === 'observe' ? 'Read only' : a.policy === 'pages' ? 'Read + page edits' : 'Paused'}</Text>
        </View>)}
      </>}
      {session.origin.startsWith('https://') && <TextAction label="Manage connections in browser" link
        onPress={() => {
          fail('');
          Linking.openURL(session.origin + '/app/space/' + space.id + '/settings?tab=mcp')
            .catch(() => fail('Could not open the browser. Open Settings on your SET dashboard.'));
        }} />}
      {!!error && <Notice error>{error}</Notice>}
      {session.connection && <TextAction label="Switch or add server" onPress={switchServer} />}
      <TextAction label={demo ? 'Leave demo' : 'Sign out'} danger onPress={logout} />
    </ScrollView>
  </SafeAreaView>;
}
