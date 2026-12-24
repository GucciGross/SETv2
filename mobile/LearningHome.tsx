import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import { AppState, FlatList, Linking, Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import { useWorkspace, useTheme } from './session';
import { acknowledge, browserTarget, loadHome, loadLesson, localTime, receipt, type AssignmentRow } from './learning';

type Work = Extract<AssignmentRow, { kind: 'work' }>;
type ReadPage = (id: string, title: string) => void;
type Home = Awaited<ReturnType<typeof loadHome>>;
type Reading = Awaited<ReturnType<typeof loadLesson>>;
const offlineLabel = (at: number) => 'Offline · copy saved ' + localTime(new Date(at).toISOString()) +
  '. The assignment or deadline may have changed. Reconnect to confirm.';

function Assignment({ work, offlineAt, read, close }: {
  work: Work; offlineAt?: number; read: ReadPage; close: () => void;
}) {
  const s = useTheme();
  const { session, space } = useWorkspace();
  const { item, procedure, livePage } = work;
  const target = browserTarget(session, space.id, item);
  const [error, report] = useState('');
  const [saving, setSaving] = useState(false);
  const [reading, setReading] = useState<Reading>();
  const needsReading = procedure && !procedure.acknowledgedAt;
  useEffect(() => {
    if (!needsReading) return;
    let active = true;
    loadLesson(session, space.id, procedure).then(value => {
      if (active) setReading(value);
    }).catch(() => {
      if (active) report('Could not confirm this lesson. Return to Home to refresh the assignment.');
    });
    return () => { active = false; };
  }, [needsReading, procedure, session, space.id]);

  const savedAt = reading?.offlineAt ?? offlineAt;
  const canConfirm = reading?.plain && !session.connection && session.origin.startsWith('https://') &&
    savedAt == null && !error;
  async function confirm() {
    if (!procedure || !reading || !canConfirm || saving) return;
    setSaving(true);
    try {
      await acknowledge(session, space.id, procedure, reading);
      close();
    } catch {
      report('Acknowledgement unconfirmed. Reopen the assignment to check your progress. No response was queued.');
      setSaving(false);
    }
  }
  return <Modal visible presentationStyle="pageSheet" onRequestClose={() => { if (!saving) close(); }}>
    <SafeAreaView style={s.screen}>
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{ padding: 22, gap: 12, paddingBottom: 72 }}>
        <Pressable accessibilityRole="button" onPress={close} disabled={saving}><Text style={s.action}>Done</Text></Pressable>
        <Text style={s.note}>{item.kind}{item.timeLabel ? ' · ' + item.timeLabel : ''}</Text>
        <Text accessibilityRole="header" style={s.heading}>{item.title}</Text>
        {savedAt != null && <Text style={s.note}>{offlineLabel(savedAt)}</Text>}
        {procedure && <Text style={s.note}>{receipt(procedure)}</Text>}
        {!!needsReading && !reading && !error && <Text style={s.note}>Checking your assigned lesson…</Text>}
        {reading?.plain && <View style={{ gap: 12 }}>
          <Text style={s.note}>Lesson {reading.index + 1} of {procedure?.lessonCount}</Text>
          <Text accessibilityRole="header" style={s.title}>{reading.lesson.title}</Text>
          <Text selectable style={s.body}>{reading.lesson.markdown}</Text>
          {!!canConfirm && <Pressable accessibilityRole="button" disabled={saving} onPress={confirm} style={s.row}>
            <Text style={s.action}>{saving ? 'Checking assignment…' : 'I have read this lesson'}</Text>
          </Pressable>}
        </View>}
        {!!error && <Text accessibilityRole="alert" style={s.body}>{error}</Text>}
        {!!livePage && <Pressable accessibilityRole="button" onPress={() => { close(); read(livePage, item.title); }}>
          <Text style={s.action}>Read lesson text</Text>
        </Pressable>}
        <Text style={s.title}>Continue in SET on the web</Text>
        <Text style={s.body}>
          {reading && !reading.plain ? 'This lesson needs the full web reader. ' : ''}
          {livePage ? 'Reading the text here does not record completion. ' : ''}
          {target ? 'Sign in with the same account for the complete lesson, interactive activities and checks.'
            : 'Open ' + space.name + ' in your personal browser, go to My Tasks and choose “' + item.title + '”.'}
        </Text>
        {!!target && <Pressable accessibilityRole="link" onPress={() =>
          Linking.openURL(target).catch(() => report('Could not open the browser. Use My Tasks in SET on the web.'))}>
          <Text style={s.action}>Open assignment in browser ↗</Text>
        </Pressable>}
      </ScrollView>
    </SafeAreaView>
  </Modal>;
}

export function LearningHome({ read, header, footer }: { read: ReadPage; header: ReactElement; footer: ReactElement }) {
  const { space, session } = useWorkspace();
  const s = useTheme();
  const [data, setData] = useState<Home>();
  const [error, report] = useState('');
  const [busy, setBusy] = useState(false);
  const [selected, select] = useState<Work>();
  const refresh = useRef(() => {});
  useFocusEffect(useCallback(() => {
    let active = true, loading = false;
    let timer: ReturnType<typeof setTimeout>;
    async function reload() {
      if (loading || !active) return;
      loading = true;
      setBusy(true);
      clearTimeout(timer);
      let delay = 30000;
      try {
        const result = await loadHome(session, space.id);
        if (!active) return;
        delay = result.refreshIn;
        setData(result);
        report('');
        select(previous => {
          if (!previous) return;
          // Close a reader if the assignment changed on another device.
          return result.rows.some(row => row.kind === 'work' && row.item.url === previous.item.url &&
            row.item.kind === previous.item.kind && row.procedure?.editionId === previous.procedure?.editionId &&
            row.procedure?.lessonsDone === previous.procedure?.lessonsDone) ? previous : undefined;
        });
      } catch {
        if (active) {
          setData(undefined);
          select(undefined);
          report('Could not load your assignments. Check access or reconnect.');
        }
      } finally {
        loading = false;
        if (active) {
          setBusy(false);
          timer = setTimeout(() => { if (AppState.currentState === 'active') void reload(); }, delay);
        }
      }
    }
    refresh.current = reload;
    const event = AppState.addEventListener('change', state => { if (state === 'active') void reload(); });
    void reload();
    return () => {
      active = false;
      clearTimeout(timer);
      event.remove();
    };
  }, [space.id, session]));

  function row({ item: row }: { item: AssignmentRow }) {
    if (row.kind === 'heading') return <View style={{ marginTop: 14, gap: 6 }}>
      <Text style={s.title} accessibilityRole="header">{row.text}</Text>
      {row.text === 'Previous assignments' && <Text style={s.note}>These results belong to earlier releases.</Text>}
    </View>;
    if (row.kind === 'record') return <View style={s.row}>
      <Text style={s.body}>{row.title}</Text><Text style={s.note}>{row.detail}</Text>
    </View>;
    const { item, procedure } = row;
    return <Pressable accessibilityRole="button" style={s.row} onPress={() => select(row)}>
      <Text style={s.note}>{item.kind}{procedure ? ' · Assigned ' + localTime(procedure.assignedAt) : ''}</Text>
      <Text style={[s.body, { fontWeight: '600' }]}>{item.title}</Text>
      {item.timeLabel ? <Text style={[s.note, item.late && { color: s.action.color, fontWeight: '600' }]}>{item.timeLabel}</Text> : null}
      <Text style={s.note}>{item.detail}</Text>
      {item.progress && <View style={{ height: 4, marginTop: 6, borderRadius: 2, backgroundColor: s.row.borderColor }}>
        <View style={{ height: 4, borderRadius: 2, backgroundColor: s.action.color, width: (100 * item.progress[0] / item.progress[1]) + '%' as `${number}%` }} />
      </View>}
      <Text style={[s.action, { paddingVertical: 5 }]}>{item.action} →</Text>
    </Pressable>;
  }

  return <SafeAreaView style={s.screen} edges={['top', 'left', 'right']}>
    <FlatList
      data={data?.rows ?? []} renderItem={row}
      keyExtractor={(r, i) => r.kind === 'work' ? [r.item.id, r.item.kind, r.item.detail].join('/') : r.kind + i}
      contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ padding: 20, paddingBottom: 120 }}
      onRefresh={() => refresh.current()} refreshing={busy && !!data}
      ListHeaderComponent={<View style={{ gap: 8 }}>
        <Text style={s.note}>{space.name}</Text>
        <Text accessibilityRole="header" style={s.heading}>Home</Text>
        {header}
        {data?.offlineAt != null && <Text style={s.note}>{offlineLabel(data.offlineAt)}</Text>}
        {!!error && <Text style={s.body}>{error}</Text>}
        {(!!error || data?.offlineAt != null) && <Pressable accessibilityRole="button" onPress={() => refresh.current()}>
          <Text style={s.action}>Refresh assignments</Text>
        </Pressable>}
        {data && data.total > 0 && <Text style={s.note}>{data.finished} of {data.total} assignments complete</Text>}
      </View>}
      ListEmptyComponent={<Text style={s.body}>{error ? '' : data ? 'No assigned learning.' : 'Loading assignments…'}</Text>}
      ListFooterComponent={<View style={{ gap: 10, marginTop: 14 }}><Text style={s.title}>Recently updated</Text>{footer}</View>}
    />
    {selected && <Assignment work={selected} offlineAt={data?.offlineAt} read={read}
      close={() => { select(undefined); refresh.current(); }} />}
  </SafeAreaView>;
}
