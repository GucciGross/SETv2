import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import { AppState, FlatList, Image, Linking, Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import { Action, Header, Icon, Notice, TextAction, usePalette } from './ui';
import DecisionCheck from './DecisionCheck';
import { PageBody } from './PageBody';
import { demoOrigin, finishDemoLesson } from './demo';
import { useWorkspace, useTheme } from './session';
import {
  acknowledge, assignmentAction, browserTarget, checkLabels, completeStep, loadHome, loadLesson, loadPreview, localTime, receipt,
  type AssignmentRow, type AssignmentWork, type ProcedureTask,
} from './learning';

type Home = Awaited<ReturnType<typeof loadHome>>;
type Reading = Awaited<ReturnType<typeof loadLesson>>;
const offlineLabel = (at: number) => 'Offline · copy saved ' + localTime(new Date(at).toISOString()) +
  '. The assignment or deadline may have changed. Reconnect to confirm.';

function CheckSchedule({ task }: { task: ProcedureTask }) {
  const s = useTheme();
  return <View>{task.checks.map(check =>
    <View key={check.stage} style={s.row}>
      <Text style={s.subject}>{checkLabels[check.stage]}</Text>
      <Text style={s.note}>{check.state === 'done'
        ? 'Completed' + (check.submittedAt ? ' ' + localTime(check.submittedAt) : '')
        : check.state === 'open' ? 'Open now · Closes ' + localTime(check.closesAt)
        : check.state === 'upcoming' ? 'Opens ' + localTime(check.opensAt) + '\nCloses ' + localTime(check.closesAt)
        : (check.state === 'missed' ? 'Missed · Closed ' : 'Closed ') + localTime(check.closesAt)}</Text>
    </View>
  )}</View>;
}

function Assignment({ work, offlineAt, close }: {
  work: AssignmentWork; offlineAt?: number; close: (submitted: boolean) => void;
}) {
  const s = useTheme();
  const { session, space } = useWorkspace();
  const { item, procedure, schedule, step } = work;
  const demo = session.origin === demoOrigin;
  const target = browserTarget(session, space.id, item);
  const [error, report] = useState('');
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);
  const [preview, show] = useState<Awaited<ReturnType<typeof loadPreview>>>();
  const [attempt, retry] = useState(0);
  const [reading, setReading] = useState<Reading>();
  const needsReading = procedure && !procedure.acknowledgedAt;
  useEffect(() => {
    if (!step && !needsReading) return;
    let active = true;
    async function open() {
      try {
        if (step) {
          const result = await loadPreview(session, space.id, step);
          if (active) show(result);
        } else if (procedure) {
          const result = await loadLesson(session, space.id, procedure);
          if (active) setReading(result);
        }
      } catch {
        if (active) report(step ? 'Could not open the lesson.' : 'Could not confirm this lesson. Return to Home to refresh the assignment.');
      }
    }
    void open();
    return () => { active = false; };
  }, [step, needsReading, procedure, session, space.id, attempt]);

  const savedAt = preview?.offlineAt ?? reading?.offlineAt ?? offlineAt;
  const personal = !session.connection && session.origin.startsWith('https://');
  const check=personal&&!demo&&savedAt==null&&procedure?.active&&procedure.acknowledgedAt&&
    procedure.checks.some(row=>row.state==='open') ? procedure : undefined;
  const canConfirm = personal && savedAt == null && !error && !!(reading?.plain || preview?.completion);
  async function confirm() {
    if (!canConfirm || submitting.current) return;
    submitting.current = true;
    setSaving(true);
    try {
      if (step && preview) await completeStep(session, space.id, preview);
      else if (procedure && reading) await acknowledge(session, space.id, procedure, reading);
      close(true);
    } catch (e) {
      if (step) report((e as { status?: number })?.status === 409
        ? 'This lesson changed. Reopen the assignment to read the latest version.'
        : 'Completion unconfirmed. Close this lesson and refresh Home to check your progress.');
      else report('Acknowledgement unconfirmed. Reopen the assignment to check your progress. No response was queued.');
      setSaving(false);
    }
  }
  const loading = !error && ((step && !preview) || (needsReading && !reading));
  const handoff = step ? !preview?.completion : !reading?.plain || !personal || !needsReading;
  const title = preview?.title || item.destination?.title || item.title;
  const dismiss = () => { if (!saving) close(submitting.current); };
  return <Modal visible presentationStyle="fullScreen" onRequestClose={dismiss}>
    <SafeAreaView style={s.screen} accessibilityViewIsModal onAccessibilityEscape={dismiss}>
      <View style={[s.column, s.bar, { paddingVertical: 4 }]}>
        <Text style={[s.caption, { flex: 1 }]}>{schedule ? 'Check schedule' : step && item.progress
          ? (demo ? 'Demo · ' : '') + 'Lesson ' + (step.index + 1) + ' of ' + item.progress[1] : item.kind}</Text>
        <TextAction label="Close" onPress={dismiss} disabled={saving} />
      </View>
      <ScrollView contentContainerStyle={[s.column, { paddingTop: 12, gap: 14, paddingBottom: 44 }]}>
        <View style={{ gap: 7 }}>
          {title !== item.title && <Text style={s.note}>{item.title}</Text>}
          <Text accessibilityRole="header" style={s.heading}>{title}</Text>
          {!step && !schedule && !!item.timeLabel && <Text style={[s.note, item.late && { color: s.action.color }]}>{item.timeLabel}</Text>}
          {procedure && <Text style={s.note}>{needsReading && procedure.active
            ? 'Assigned ' + localTime(procedure.assignedAt) : receipt(procedure)}</Text>}
          {!!item.progress && !procedure && !step && <Text style={s.note}>{item.detail}</Text>}
        </View>
        {savedAt != null && <Notice icon="icloud.slash">{offlineLabel(savedAt)}</Notice>}
        {schedule && <CheckSchedule task={schedule} />}
        {check&&<DecisionCheck key={space.id+session.userId+check.releaseId} assignment={check}
          saving={setSaving} finish={()=>close(true)} confirmed={()=>{submitting.current=true;}}/>}
        {loading && <Notice busy>{step ? 'Opening lesson…' : 'Checking your assigned lesson…'}</Notice>}
        {reading?.plain && <View style={{ gap: 14, marginTop: 6 }}>
          {(procedure?.lessonCount ?? 1) > 1 && <Text style={s.note}>Lesson {reading.index + 1} of {procedure?.lessonCount}</Text>}
          {reading.lesson.title !== item.title && <Text accessibilityRole="header" style={s.title}>{reading.lesson.title}</Text>}
          <Text selectable style={s.body}>{reading.lesson.markdown}</Text>
          {!!canConfirm && <Action label={saving ? 'Checking assignment…' : 'I have read this lesson'}
            primary disabled={saving} onPress={confirm} />}
          {session.connection && <Notice>Use your personal browser to acknowledge this lesson.</Notice>}
        </View>}
        {step && preview && <>
          <PageBody content={preview.content} text={preview.text} />
          {demo ? <Action label="Complete demo lesson" primary icon="checkmark" onPress={() => {
            close(finishDemoLesson(step.pageId));
          }} /> : canConfirm && <Action label={saving ? 'Saving progress…' : 'Mark complete'}
            primary icon={saving ? undefined : 'checkmark'} disabled={saving} onPress={confirm} />}
        </>}
        {!!error && <Notice error>{error}</Notice>}
        {step && !preview && !!error && <Action label="Try again" icon="arrow.clockwise"
          onPress={() => { report(''); retry(n => n + 1); }} />}
        {!demo && !schedule && !loading && <View style={{ gap: 2 }}>
          {reading && !reading.plain && <Text style={s.body}>This lesson needs the web reader.</Text>}
          {target ? <>
            {handoff && !check && <Text style={s.note}>{step
              ? 'To record completion, finish this lesson on the web with the same account.'
              : 'Sign in with the same account to continue on the web.'}</Text>}
            <TextAction label="Open assignment in browser" link disabled={saving} onPress={() =>
              Linking.openURL(target).catch(() => report('Could not open the browser. Use My Tasks in SET on the web.'))} />
          </> : <Text style={s.body}>
            Open {space.name} in your personal browser. In My Tasks, choose “{item.title}”.
          </Text>}
        </View>}
      </ScrollView>
    </SafeAreaView>
  </Modal>;
}

export function LearningHome({ header, footer, refreshPages, refreshingPages }: {
  header: ReactElement; footer: ReactElement; refreshPages: () => void; refreshingPages: boolean;
}) {
  const { space, session } = useWorkspace();
  const s = useTheme();
  const demo = session.origin === demoOrigin;
  const [data, setData] = useState<Home>();
  const [error, report] = useState('');
  const [busy, setBusy] = useState(false);
  const [selected, select] = useState<AssignmentWork>();
  const [pending, setPending] = useState<string>();
  const [version, setVersion] = useState(0);
  const refresh = () => setVersion(n => n + 1);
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
            row.schedule?.editionId === previous.schedule?.editionId && row.item.when === previous.item.when &&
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
          setPending(undefined);
          setBusy(false);
          timer = setTimeout(() => { if (AppState.currentState === 'active') void reload(); }, delay);
        }
      }
    }
    const event = AppState.addEventListener('change', state => { if (state === 'active') void reload(); });
    void reload();
    return () => {
      active = false;
      clearTimeout(timer);
      event.remove();
    };
  }, [space.id, session, version]));

  const p = usePalette();
  const first = data?.rows[0]?.kind === 'heading' && data.rows[0].text === 'Required' ? data.rows[1] : null;

  function row({ item: row }: { item: AssignmentRow }) {
    if (demo && row.kind === 'heading' && row.text === 'Required') return null;
    if (row.kind === 'heading') return <View style={{ marginTop: 12, marginBottom: 6, gap: 6 }}>
      <Text style={s.title} accessibilityRole="header">{row.text}</Text>
      {row.text === 'Previous assignments' && <Text style={s.note}>These results belong to earlier releases.</Text>}
    </View>;
    if (row.kind === 'record') return <View style={s.row} accessibilityLiveRegion="polite">
      <Text style={s.subject}>{row.title}</Text><Text style={s.note}>{row.detail}</Text>
    </View>;
    const { item } = row;
    const primary = row === first;
    const readOnly = !!session.connection || data?.offlineAt != null || !session.origin.startsWith('https://');
    const action = assignmentAction(row, { demo, readOnly, pending });
    return <Pressable accessibilityRole="button" disabled={!action}
      accessibilityState={{ disabled: !action, busy: !action }} onPress={() => select(row)}
      style={({ pressed }) => [primary ? { backgroundColor: p.surface, borderRadius: 16, padding: 16, marginTop: 6 }
        : s.row, { gap: 6, opacity: pressed ? 0.65 : 1 }]}>
      <Text style={[s.note, primary && { color: p.accent, fontWeight: '600' }]}>{item.kind}</Text>
      <Text style={primary ? [s.title, { marginTop: 0 }] : s.subject}>{item.title}</Text>
      {item.timeLabel ? <Text style={[s.note, item.late && { color: p.danger, fontWeight: '600' }]}>{item.timeLabel}</Text> : null}
      <Text style={s.note}>{item.detail}</Text>
      {!!item.progress && item.progress[1] > 0 && <View style={{ height: 4, marginVertical: 3, borderRadius: 2, backgroundColor: s.row.borderColor }}>
        <View style={{ height: 4, borderRadius: 2, backgroundColor: p.accent, width: (100 * item.progress[0] / item.progress[1]) + '%' as `${number}%` }} />
      </View>}
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', marginTop: primary ? 8 : 2 }}>
        <Text accessibilityLiveRegion="polite" style={[s.caption, { flexShrink: 1, color: p.accent, fontSize: 16 }]}>
          {action ?? 'Updating progress…'}
        </Text>
        {action && <Icon name="arrow.right" size={18} color={p.accent} />}
      </View>
    </Pressable>;
  }

  return <SafeAreaView style={s.screen} edges={['top', 'left', 'right']}>
    <FlatList
      accessibilityElementsHidden={!!selected}
      importantForAccessibility={selected ? 'no-hide-descendants' : 'auto'}
      pointerEvents={selected ? 'none' : 'auto'}
      data={data?.rows ?? []} renderItem={row}
      keyExtractor={(r, i) => r.kind === 'work' ? [r.item.id, r.item.kind, r.item.detail].join('/') : r.kind + i}
      contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled"
      contentContainerStyle={[s.column, { paddingTop: 16, paddingBottom: 64 }]}
      onRefresh={() => { refresh(); refreshPages(); }} refreshing={(busy && !!data) || refreshingPages}
      ListHeaderComponent={<View>
        <Header workspace={space.name} title="Home">{header}</Header>
        {data?.offlineAt != null && <Notice icon="icloud.slash">{offlineLabel(data.offlineAt)}</Notice>}
        {!!error && <Notice error>{error}</Notice>}
        {(!!error || data?.offlineAt != null) && <TextAction label="Refresh assignments" icon="arrow.clockwise"
          disabled={busy} onPress={refresh} />}
        {data && data.total > 1 && <View style={[s.bar, { gap: 14, paddingVertical: 8 }]}>
          <Image source={require('./icon.png')} accessible={false} style={{ height: 52, width: 52, borderRadius: 13 }} />
          <View style={{ flex: 1, gap: 9 }}>
            <Text style={s.caption}>{data.finished} of {data.total} assignments complete</Text>
            <View accessibilityRole="progressbar" accessibilityLabel="Assignments complete"
              accessibilityValue={{ min: 0, max: data.total, now: data.finished }}
              style={{ height: 6, borderRadius: 3, backgroundColor: s.row.borderColor }}>
              <View style={{ height: 6, borderRadius: 3, backgroundColor: p.accent,
                width: (data.finished / data.total * 100) + '%' as `${number}%` }} />
            </View>
          </View>
        </View>}
      </View>}
      ListEmptyComponent={error ? undefined : data ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 }}>
        <Image source={require('./icon.png')} accessible={false} style={{ height: 48, width: 48, borderRadius: 12 }} />
        <Text style={[s.body, { flex: 1 }]}>No assigned learning.</Text>
      </View> : <Notice busy>Loading assignments…</Notice>}
      ListFooterComponent={<View style={{ marginTop: 14 }}>
        <Text accessibilityRole="header" style={s.title}>Recently updated</Text>
        {footer}
      </View>}
    />
    {selected && <Assignment work={selected} offlineAt={data?.offlineAt}
      close={submitted => {
        if (submitted) setPending(selected.item.url);
        select(undefined);
        refresh();
      }} />}
  </SafeAreaView>;
}
