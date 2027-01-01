import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState, type ReactElement } from 'react';
import { AppState, FlatList, Image, Keyboard, Linking, Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect } from 'expo-router';
import { Action, Header, Icon, Notice, TextAction, usePalette } from './ui';
import DecisionCheck from './DecisionCheck';
import { PageBody } from './PageBody';
import { LessonReview } from './LessonReview';
import { TaskLessons } from './NoteLessons';
import { demoOrigin, finishDemoLesson, go } from './demo';
import { drafts, personalSession, type Draft } from './offline';
import { writingPreview } from './reading';
import { useWorkspace, useTheme } from './session';
import { checkLabel, workDetails, WorkPreview, WorkSheet, workTitle, type SavedCheck } from './WorkHome';
import { sameWorkspace, type HomeScope, type WorkItem } from './work';
import { approvedSource, canReviewAssignment, checkSavedLesson, courseOverview, currentWorkIndex, procedureTarget, reviewEdition } from './sourceLearning';
import {
  acknowledge, assignmentAction, browserTarget, checkLabels, completeStep, loadHome, loadLesson, loadPreview, localTime, receipt,
  recordKey, type AgendaItem, type AssignedCourse, type AssignmentRecord, type AssignmentRow, type AssignmentWork, type ProcedureTask,
} from './learning';

type Home = Awaited<ReturnType<typeof loadHome>>;
type Reading = Awaited<ReturnType<typeof loadLesson>>;
const offlineLabel = (at: number, procedure = false) => 'Offline · copy saved ' + localTime(new Date(at).toISOString()) +
  '. The assignment or deadline may have changed. ' +
  (procedure ? 'Reopen the assignment online to check the approved source.' : 'Reconnect to confirm.');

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

// Keep the assignment and its scroll position mounted. This reader has no
// completion handler, page editor, saved draft or offline fallback.
function ProcedureSource({ reading, disabled }: { reading: Reading; disabled: boolean }) {
  const { session, space } = useWorkspace();
  const [open, setOpen] = useState(false);
  if (!procedureTarget(session, space.id, reading)) return null;
  return <>
    <TextAction label="Read approved source" icon="book" disabled={disabled}
      accessibilityLabel={'Read approved source, ' + reading.lesson.title} onPress={() => setOpen(true)} />
    {open && <SourceSheet reading={reading} close={() => setOpen(false)} />}
  </>;
}

type Source = Awaited<ReturnType<typeof approvedSource | typeof reviewEdition | typeof courseOverview>>;

// Each reader rechecks its own assignment before opening the web reader.
function useEditionReader<T extends Source>(load: () => Promise<T>, close: () => void) {
  const [source, show] = useState<T | { status: 'unavailable' }>();
  const [attempt, retry] = useState(0);
  const [failed, fail] = useState(false);
  const visible = useRef<typeof source | Promise<T>>(undefined);
  useEffect(() => {
    const pending = load();
    visible.current = pending;
    show(undefined);
    fail(false);
    void pending.then(result => {
      if (visible.current !== pending) return;
      visible.current = result;
      show(result);
    });
    return () => { visible.current = undefined; };
  }, [load, attempt]);

  function back() {
    visible.current = undefined;
    close();
  }
  async function browser() {
    if (!source || !('url' in source) || visible.current !== source) return;
    // Invalidate the displayed button while rechecking. Back or unmount
    // clears this attempt before a late response can launch another app.
    const pending = load();
    visible.current = pending;
    show(undefined);
    fail(false);
    const fresh = await pending;
    if (visible.current !== pending) return;
    if (!('url' in fresh)) return show(fresh);
    if (fresh.url !== source.url || fresh.number !== source.number || fresh.publishedAt !== source.publishedAt ||
        (source.status === 'verified' && (fresh.status !== 'verified' || fresh.assignedAt !== source.assignedAt ||
          fresh.nextIndex !== source.nextIndex)))
      return show({ status: 'unavailable' });
    try {
      await Linking.openURL(fresh.url);
      if (visible.current !== pending) return;
      // A source sits over its assignment. Keep the course or history
      // record itself open until the reader chooses Back.
      if (fresh.status === 'current') return back();
      visible.current = fresh;
      show(fresh);
    } catch {
      if (visible.current !== pending) return;
      visible.current = fresh;
      show(fresh);
      fail(true);
    }
  }
  return { source, browser, failed, back, retry: () => { show(undefined); retry(n => n + 1); } };
}

function SourceSheet({ reading, close }: { reading: Reading; close: () => void }) {
  const { session, space } = useWorkspace();
  const s = useTheme();
  const load = useCallback(() => approvedSource(session, space.id, reading), [session, space.id, reading]);
  const { source, browser, failed, back, retry } = useEditionReader(load, close);

  return <Modal visible presentationStyle="fullScreen" onRequestClose={back}>
    <SafeAreaView style={s.screen} accessibilityViewIsModal onAccessibilityEscape={back}>
      <View style={s.column}>
        <TextAction label="Back to assignment" onPress={back} />
      </View>
      <ScrollView contentContainerStyle={[s.column, { gap: 12, paddingTop: 12, paddingBottom: 44 }]}>
        <Text style={s.caption}>{space.name} · Approved source</Text>
        {!source ? <Notice busy>Checking the current release…</Notice> :
          source.status === 'current' ? <>
            <Text accessibilityRole="header" style={s.heading}>{source.title}</Text>
            <View style={{ gap: 4 }}>
              <Text style={s.subject}>Current release · Edition {source.number}</Text>
              <Text style={s.note}>Published {localTime(source.publishedAt)}</Text>
              {source.procedure !== source.title && <Text style={s.note}>{source.procedure}</Text>}
              <Text style={s.note}>Lesson {reading.index + 1} of {reading.assignment?.lessonCount}</Text>
            </View>
            {source.text ? <Text selectable style={s.body}>{source.text}</Text>
              : <Text style={s.body}>Sign in with the same account to read this lesson on the web.</Text>}
            <TextAction label={'Open edition ' + source.number + ' in browser'}
              accessibilityLabel={'Open edition ' + source.number + ' in browser, ' + source.procedure}
              link onPress={browser} />
            {failed && <Notice error>Couldn’t open the browser. Try again or open My Tasks on the web.</Notice>}
          </> : <>
            <Notice error>{source.status === 'replaced' ? 'This release was replaced. Refresh Home for your current assignment.'
              : source.status === 'denied' ? 'Couldn’t verify access. Check your sign-in and workspace.'
              : source.status === 'unavailable' ? 'Couldn’t verify this source. Refresh Home to check the assignment.'
              : 'Couldn’t check the source. Check your connection and try again.'}</Notice>
            {source.status !== 'replaced' && <TextAction label="Try again" icon="arrow.clockwise" onPress={retry} />}
          </>}
      </ScrollView>
    </SafeAreaView>
  </Modal>;
}

function recordLabel(record: AssignmentRecord) {
  if (record.source === 'path') return 'Completed learning path';
  if (record.source === 'edition') return 'Completed edition';
  return record.active ? 'Completed procedure' : 'Previous release';
}

function RecordSheet({ record, offlineAt, close, current }: {
  record: AssignmentRecord; offlineAt?: number; close: () => void;
  current?: { title: string; show: () => void };
}) {
  const { session, space } = useWorkspace();
  const s = useTheme();
  const load = useCallback(() => reviewEdition(session, space.id, record), [session, space.id, record]);
  const { source, browser, failed, back, retry } = useEditionReader(load, close);
  const previous = record.source === 'procedure' && !record.active;
  function details() {
    if (record.source === 'path') return <>
      {record.dueDate && <Text style={s.note}>Due {record.dueDate}</Text>}
      <Text style={s.note}>Live pages can change. This record doesn’t include the original lessons.</Text>
    </>;
    if (offlineAt != null) return null;
    if (!personalSession(session)) return <Notice>Sign in directly to SET to review assigned editions.</Notice>;
    if (!source) return <Notice busy>Checking edition access…</Notice>;
    if (source.status !== 'ready') return <>
      <Notice error>{source.status === 'denied' ? 'Couldn’t verify access. Check your sign-in and workspace.'
        : source.status === 'failed' ? 'Couldn’t check the edition. Check your connection and try again.'
        : 'This edition is unavailable for review.'}</Notice>
      <TextAction label="Try again" icon="arrow.clockwise" onPress={retry} />
    </>;
    const label = 'Review edition ' + source.number + ' in browser';
    return <View style={{ gap: 4 }}>
      <Text accessibilityRole="header" style={s.title}>
        {previous ? 'Historical edition ' : 'Edition '}{source.number} · Read only
      </Text>
      <Text style={s.note}>Published {localTime(source.publishedAt)}</Text>
      {record.source === 'procedure' && <Text style={s.note}>Edition assigned {localTime(source.assignedAt)}</Text>}
      <TextAction label={label} link onPress={browser} accessibilityLabel={label + ', ' + record.title} />
      {failed ? <Notice error>Couldn’t open the browser. Try again.</Notice> :
        <Text style={s.note}>Sign in with the same account in your browser.</Text>}
      {source.lessons.map((lesson, index) => <View key={index} style={s.row}>
        <Text style={s.subject}>Lesson {index + 1} · {lesson.title}</Text>
        {lesson.completedAt && <Text style={s.note}>Edition receipt · {localTime(lesson.completedAt)}</Text>}
      </View>)}
    </View>;
  }

  return <Modal visible presentationStyle="fullScreen" onRequestClose={back}>
    <SafeAreaView style={s.screen} accessibilityViewIsModal onAccessibilityEscape={back}>
      <View style={s.column}>
        <TextAction label="Back to assignments" onPress={back} />
      </View>
      <ScrollView contentContainerStyle={[s.column, { gap: 12, paddingTop: 12, paddingBottom: 44 }]}>
        <Text style={s.caption}>{space.name} · {recordLabel(record)}</Text>
        <Text accessibilityRole="header" style={s.heading}>{record.title}</Text>
        <Text style={s.body}>{record.detail}</Text>
        {record.source === 'procedure' && record.acknowledgedAt && record.lessonsDone != null &&
          record.lessonCount != null && record.lessonCount > 1 && <Text style={s.note}>
            {record.lessonsDone} of {record.lessonCount} lessons acknowledged for this release
          </Text>}
        {previous && <Text style={s.note}>{current
          ? 'A new release replaced this one. Your earlier results stay here.'
          : 'This release is closed.'}</Text>}
        {current && <View style={s.row}>
          <Text style={s.caption}>Required now · {current.title}</Text>
          <TextAction label="Show current assignment" icon="arrow.right"
            onPress={() => { back(); current.show(); }} />
        </View>}
        {offlineAt != null && <Notice icon="icloud.slash">{offlineLabel(offlineAt)}</Notice>}
        {details()}
      </ScrollView>
    </SafeAreaView>
  </Modal>;
}

function CourseSheet({ course, item, offlineAt, close }: {
  course: AssignedCourse; item: AgendaItem; offlineAt?: number; close: () => void;
}) {
  const { session, space } = useWorkspace();
  const s = useTheme(), p = usePalette();
  const load = useCallback(() => courseOverview(session, space.id, course, item), [session, space.id, course, item]);
  const { source, browser, failed, back, retry } = useEditionReader(load, close);
  const verified = offlineAt == null && canReviewAssignment(session, space.id, course) &&
    source?.status === 'verified' ? source : undefined;

  function outline() {
    if (offlineAt != null) return <Notice icon="icloud.slash">{offlineLabel(offlineAt)}</Notice>;
    if (!personalSession(session)) return <Notice>Sign in directly to SET to check this edition.</Notice>;
    if (!source) return <Notice busy>Checking your assigned edition…</Notice>;
    if (!verified) return <>
      <Notice error>{source.status === 'replaced' ? 'This assignment was replaced. Refresh Home for your current work.'
        : source.status === 'denied' ? 'Couldn’t verify access. Check your sign-in and workspace.'
        : source.status === 'offline' ? 'Couldn’t reach SET. Reconnect to check this edition.'
        : source.status === 'failed' ? 'Couldn’t load the course. Try again.'
        : 'This edition is unavailable. Refresh Home to check your assignment.'}</Notice>
      {source.status !== 'replaced' && <TextAction label="Try again" icon="arrow.clockwise" onPress={retry} />}
    </>;
    const { nextIndex, lessons, number } = verified;
    const label = 'Open edition ' + number + ' in browser';
    return <>
      <View style={{ backgroundColor: p.surface, borderRadius: 16, padding: 16, gap: 4 }}>
        <Text style={[s.caption, { color: p.accent }]}>Next · Lesson {nextIndex + 1} of {lessons.length}</Text>
        <Text style={s.subject}>{lessons[nextIndex].title}</Text>
        <TextAction label={label} accessibilityLabel={label + ', ' + verified.title} link onPress={browser} />
        {failed ? <Notice error>Couldn’t open the browser. Try again.</Notice> :
          <Text style={s.note}>Sign in with the same account in your browser.</Text>}
      </View>
      <View>
        <Text accessibilityRole="header" style={s.title}>Course outline</Text>
        {lessons.map((lesson, index) => <View key={index} style={s.row}>
          <Text style={s.subject}>Lesson {index + 1} · {lesson.title}</Text>
          {lesson.completedAt && <Text style={s.note}>Acknowledged {localTime(lesson.completedAt)}</Text>}
          {index === nextIndex && <Text style={[s.caption, { color: p.accent }]}>Next lesson</Text>}
        </View>)}
      </View>
    </>;
  }

  return <Modal visible presentationStyle="fullScreen" onRequestClose={back}>
    <SafeAreaView style={s.screen} accessibilityViewIsModal onAccessibilityEscape={back}>
      <View style={s.column}>
        <TextAction label="Back to assignments" onPress={back} />
      </View>
      <ScrollView contentContainerStyle={[s.column, { gap: 12, paddingTop: 12, paddingBottom: 44 }]}>
        <Text style={s.caption}>{space.name} · Course overview</Text>
        <Text accessibilityRole="header" style={s.heading}>{verified?.title ?? item.title}</Text>
        <View style={{ gap: 4 }}>
          {Number.isSafeInteger(course.number) && course.number > 0 &&
            <Text accessibilityLiveRegion="polite" style={s.subject}>
              Edition {course.number}{verified && ' · Assignment verified'}
            </Text>}
          {item.timeLabel ? <Text style={[s.note, item.late && { color: p.danger }]}>{item.timeLabel}</Text>
            : verified && <Text style={s.note}>Assigned {localTime(verified.assignedAt)}</Text>}
          <Text style={s.body}>{item.detail}</Text>
        </View>
        {outline()}
      </ScrollView>
    </SafeAreaView>
  </Modal>;
}

function Assignment({ work, scope, offlineAt, close, edit }: {
  work: AssignmentWork; scope: HomeScope; offlineAt?: number; edit?: string;
  close: (submitted: boolean, last?: SavedCheck) => void;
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
        if (active) report(step ? 'Could not open the lesson.' : 'Could not confirm this lesson. Close it and pull down on Home to refresh.');
      }
    }
    void open();
    return () => { active = false; };
  }, [step, needsReading, procedure, session, space.id, attempt]);

  const savedAt = preview?.offlineAt ?? reading?.offlineAt ?? offlineAt;
  const savedStep = !!step && savedAt != null;
  const opening = useRef<symbol | 'closed'>(undefined);
  const last = useRef<SavedCheck>(undefined);
  const [handoffState, showHandoff] = useState<'reviewing' | 'checking' | 'changed' | 'denied' | 'ended' | 'failed' | 'browser'>();
  const reviewing = handoffState === 'reviewing';
  const unavailable = handoffState === 'changed' || handoffState === 'denied' || handoffState === 'ended';
  useLayoutEffect(() => {
    opening.current = undefined;
    last.current = undefined;
    showHandoff(undefined);
    return () => { opening.current = 'closed'; };
  }, [session, scope, work]);

  // Keep the separate lesson actions out of a Work review. Hiding an
  // access failure must not restore an earlier browser or completion action.
  function onReview(open: boolean, access?: 'ended' | 'denied') {
    showHandoff(open ? 'reviewing' : access);
    if (access) last.current = undefined;
  }

  async function openBrowser() {
    if (opening.current || reviewing || !target || unavailable || !sameWorkspace(session, space, scope)) return;
    const attempt = Symbol();
    opening.current = attempt;
    const current = () => opening.current === attempt && sameWorkspace(session, space, scope);
    try {
      if (savedStep) {
        if (!preview) return;
        showHandoff('checking');
        const result = await checkSavedLesson(session, space.id, work, preview, current);
        if (opening.current !== attempt) return;
        if (!sameWorkspace(session, space, scope)) return showHandoff('denied');
        last.current = { item: work, status: result, at: new Date().toISOString() };
        if (result !== 'ready') return showHandoff(result);
      }
      showHandoff(undefined);
      if (AppState.currentState === 'active' && browserTarget(session, space.id, item) === target)
        await Linking.openURL(target);
    } catch {
      if (current()) showHandoff('browser');
    } finally {
      if (opening.current === attempt) opening.current = undefined;
    }
  }
  const personal = !session.connection && session.origin.startsWith('https://') && sameWorkspace(session, space, scope);
  const check=personal&&!demo&&savedAt==null&&procedure?.active&&procedure.acknowledgedAt&&
    procedure.checks.some(row=>row.state==='open') ? procedure : undefined;
  const canConfirm = personal && savedAt == null && !reviewing && !error && !!(reading?.plain || preview?.completion);
  async function confirm() {
    if (!canConfirm || submitting.current || !sameWorkspace(session, space, scope)) return;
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
  const position = preview?.source?.positions[0];
  const title = preview?.title || item.destination?.title || item.title;
  const dismiss = () => {
    if (saving) return;
    opening.current = 'closed';
    close(submitting.current, last.current);
  };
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
          {needsReading && reading && savedAt == null && !error &&
            <ProcedureSource reading={reading} disabled={saving} />}
          {!!item.progress && !procedure && !step && <Text style={s.note}>{item.detail}</Text>}
        </View>
        {savedAt != null && <Notice icon="icloud.slash">{step && preview
          ? 'Preview only · ' + (preview.offlineAt != null ? 'Page' : 'Learning list') + ' saved ' +
            localTime(new Date(savedAt).toISOString())
          : offlineLabel(savedAt, !!reading && personal)}</Notice>}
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
        {step && preview && !unavailable && <>
          {edit && <Notice icon="pencil">{edit}</Notice>}
          {!demo && !saving && !error && handoffState !== 'checking' && preview.source && position?.title === item.title &&
            item.progress && Number.isSafeInteger(item.progress[0]) && position.total === item.progress[1] &&
            (!item.destination || item.destination.title === preview.title) &&
            <LessonReview source={preview.source} edit={edit} saved={savedStep}
              assignment={{ completed: item.progress[0], onReview }} />}
          <PageBody content={preview.content} text={preview.text} />
          {demo ? <Action label="Complete demo lesson" primary icon="checkmark" onPress={() => {
            close(finishDemoLesson(step.pageId));
          }} /> : canConfirm && <Action label={saving ? 'Saving progress…' : 'Mark complete'}
            primary icon={saving ? undefined : 'checkmark'} disabled={saving} onPress={confirm} />}
        </>}
        {!!error && <Notice error>{error}</Notice>}
        {step && !preview && !!error && <Action label="Try again" icon="arrow.clockwise"
          onPress={() => { report(''); retry(n => n + 1); }} />}
        {!reviewing && handoffState && (handoffState === 'checking' ? <Notice busy>Checking this lesson…</Notice> :
          <Notice error>{handoffState === 'changed' ? 'Couldn’t confirm this is still your next lesson. Refresh Home.'
            : handoffState === 'ended' ? 'Access ended. Check your sign-in or trusted device.'
            : handoffState === 'denied' ? 'Couldn’t verify access. Check your sign-in and workspace.'
            : handoffState === 'failed' ? 'Couldn’t check this lesson. Reconnect and try again.'
            : 'Could not open the browser. Use My Tasks in SET on the web.'}</Notice>)}
        {!demo && !schedule && !loading && !unavailable && !reviewing && (!step || !!preview) && <View style={{ gap: 2 }}>
          {reading && !reading.plain && <Text style={s.body}>This lesson needs the web reader.</Text>}
          {target ? <>
            {handoff && !check && <Text style={s.note}>{step
              ? 'To record completion, finish this lesson on the web with the same account.'
              : 'Sign in with the same account to continue on the web.'}</Text>}
            <TextAction label={savedStep ? 'Check lesson and open in browser' : 'Open assignment in browser'}
              link disabled={saving || handoffState === 'checking'} onPress={openBrowser} />
          </> : <Text style={s.body}>
            Open {space.name} in your personal browser. In My Tasks, choose “{item.title}”.
          </Text>}
        </View>}
      </ScrollView>
    </SafeAreaView>
  </Modal>;
}

function ContinueWriting() {
  const { space, writing } = useWorkspace();
  const s = useTheme(), p = usePalette();
  // Tabs stay mounted. Read Create's map again on return and if a save or
  // attachment finishes while Home is already in front.
  const [, refresh] = useReducer(n => n + 1, 0);
  useFocusEffect(useCallback(() => {
    refresh();
    writing.noteListeners.add(refresh);
    return () => { writing.noteListeners.delete(refresh); };
  }, [writing]));

  const draft = writingPreview(space, writing.notes);
  if (!draft) return null;
  const status = 'Page draft on this device only';
  return <Pressable accessibilityRole="button"
    accessibilityLabel={['Continue writing', draft.title, space.name, status, draft.details].filter(Boolean).join(', ')}
    accessibilityHint="Opens the draft in Create"
    onPress={() => {
      Keyboard.dismiss();
      router.navigate('/create');
    }}
    style={({ pressed }) => [s.row, s.bar, { gap: 12, opacity: pressed ? 0.6 : 1 }]}>
    <Icon name="pencil" color={p.accent} />
    <View style={{ flex: 1, gap: 3 }}>
      <Text style={[s.caption, { color: p.accent }]}>Continue writing</Text>
      <Text numberOfLines={2} style={s.subject}>{draft.title}</Text>
      <Text style={s.note}>{status}</Text>
      {!!draft.details && <Text style={s.note}>{draft.details}</Text>}
    </View>
    <Icon name="chevron.right" color={s.note.color} size={17} />
  </Pressable>;
}

function syncSummary(rows: Pick<Draft, 'page' | 'blocked'>[]) {
  const waiting = { notes: 0, edits: 0 }, blocked = { notes: 0, edits: 0 };
  const edits = new Map<string, 'waiting' | 'blocked'>();
  for (const row of rows) {
    const group = row.blocked ? blocked : waiting;
    if (row.page) {
      group.edits++;
      edits.set(row.page, row.blocked ? 'blocked' : 'waiting');
    } else group.notes++;
  }
  function describe({ notes, edits }: typeof waiting) {
    return [
      notes && (notes === 1 ? '1 note' : notes + ' notes'),
      edits && (edits === 1 ? '1 edit' : edits + ' edits'),
    ].filter(Boolean).join(' and ');
  }
  return { blocked: describe(blocked), waiting: describe(waiting), edits };
}

function useSavedChanges(version: number, enabled: boolean) {
  const { session, space } = useWorkspace();
  const [result, setResult] = useState<{
    session: typeof session; space: string; summary: ReturnType<typeof syncSummary> | null;
  }>();

  // Like Connect, recheck locally while focused. A save or the existing
  // foreground sync can finish after Home opens. Never keep the rows here.
  useFocusEffect(useCallback(() => {
    if (!enabled) return;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout>;
    async function check() {
      const current = ++attempt;
      const summary = await drafts(session, space.id).then(syncSummary).catch(() => null);
      if (current !== attempt) return;
      // Avoid rendering the full assignment list on every unchanged poll.
      setResult(previous => {
        const old = previous?.summary;
        if (previous?.session === session && previous.space === space.id && old && summary &&
            old.waiting === summary.waiting && old.blocked === summary.blocked && old.edits.size === summary.edits.size &&
            [...old.edits].every(([page, state]) => summary.edits.get(page) === state)) return previous;
        return { session, space: space.id, summary };
      });
      timer = setTimeout(check, 5000);
    }
    function pause() {
      attempt++;
      clearTimeout(timer);
    }
    function refresh(state: string | null) {
      pause();
      setResult(undefined);
      if (!state || state === 'active') void check();
    }
    const event = AppState.addEventListener('change', refresh);
    refresh(AppState.currentState);
    return () => { pause(); event.remove(); };
  }, [enabled, session, space.id, version]));

  return enabled && result?.session === session && result.space === space.id ? result.summary : undefined;
}

function SavedChanges({ summary }: { summary: ReturnType<typeof useSavedChanges> }) {
  const { space } = useWorkspace();
  const s = useTheme(), p = usePalette();
  if (summary === undefined) return <Notice busy>Checking for saved changes on this device…</Notice>;
  if (summary && !summary.blocked && !summary.waiting)
    return <Notice>No changes queued for this workspace on this device.</Notice>;

  const status = summary ? [
    summary.blocked && 'Sync blocked for ' + summary.blocked,
    summary.waiting && summary.waiting + ' waiting to sync',
  ].filter(Boolean).join('\n') : 'Could not check saved changes on this device.';
  const action = summary ? 'Review in Connect' : 'Check in Connect';
  const warning = !summary || !!summary.blocked;
  return <Pressable accessibilityRole="button" accessibilityLiveRegion="polite"
    accessibilityLabel={[space.name, summary && 'Saved on this device', status, action].filter(Boolean).join(', ')}
    onPress={() => {
      Keyboard.dismiss();
      router.navigate('/connect');
    }}
    style={({ pressed }) => [s.row, s.bar, { gap: 12, opacity: pressed ? 0.6 : 1 }]}>
    <Icon name={warning ? 'exclamationmark.circle' : 'arrow.triangle.2.circlepath'}
      color={warning ? p.danger : p.accent} />
    <View style={{ flex: 1, gap: 3 }}>
      {summary && <Text style={s.subject}>Saved on this device</Text>}
      <Text style={s.note}>{status}</Text>
      <Text style={[s.caption, { color: p.accent }]}>{action}</Text>
    </View>
    <Icon name="chevron.right" color={s.note.color} size={17} />
  </Pressable>;
}

export function LearningHome({ header, localActions, pages, pageOpen, refreshPages, refreshingPages }: {
  localActions?: (reviewing: boolean, snapshot?: HomeScope) => ReactElement;
  header: ReactElement; pages: ReactElement; pageOpen: boolean; refreshPages: () => void; refreshingPages: boolean;
}) {
  const { space, session, writing } = useWorkspace();
  const s = useTheme();
  const demo = session.origin === demoOrigin;
  const [loaded, setData] = useState<Home & { session: typeof session }>();
  const data = loaded?.session === session && loaded.scope.space === space.id ? loaded : undefined;
  const activeScope = !!data && (demo || sameWorkspace(session, space, data.scope));
  const visibleScope = useRef<HomeScope>(undefined);
  const work = data?.work && sameWorkspace(session, space, data.work) ? data.work : undefined;
  const [error, report] = useState('');
  const [busy, setBusy] = useState(false);
  const list = useRef<FlatList<AssignmentRow>>(null);
  const unmeasured = useRef<AssignmentRow | undefined>(undefined);
  const [selected, select] = useState<AssignmentWork | AssignmentRecord | WorkItem>();
  const [checkSaved, setCheckSaved] = useState(false);
  const [checked, remember] = useState<SavedCheck>();
  // Object identity binds the result to the exact version and ordinal in
  // this account's list. A new snapshot, even with the same IDs, starts clean.
  const last = activeScope && checked && (checked.item.kind === 'work' ? data.rows.includes(checked.item)
    : work?.issues.items.includes(checked.item) || work?.tasks.items.includes(checked.item)) ? checked : undefined;
  const selectedWork = selected?.kind === 'issue' || selected?.kind === 'task' ? selected : undefined;
  const hasLesson = work?.offlineAt != null && selectedWork?.kind === 'task' && personalSession(session) &&
    data?.rows.some(row => row.kind === 'work' && row.step?.pageId === selectedWork.pageId);
  const reviewing = !!selected || pageOpen;
  const readerOpen = useRef(reviewing);
  const reloading = useRef(false);
  useEffect(() => {
    readerOpen.current = reviewing;
    if ((selectedWork && !work) || (selected?.kind === 'work' && selected.step && !activeScope)) select(undefined);
  }, [reviewing, selected, selectedWork, work, activeScope]);
  const [pending, setPending] = useState<string>();
  const [version, setVersion] = useState(0);
  const refresh = () => setVersion(n => n + 1);
  function refreshHome() {
    refresh();
    refreshPages();
  }
  function openReader(item: AssignmentWork | AssignmentRecord | WorkItem, check = false) {
    // Block a foreground refresh even before the sheet's first render.
    if (reloading.current || readerOpen.current || !data || visibleScope.current !== data.scope ||
        (!demo && !sameWorkspace(session, space, data.scope))) return;
    readerOpen.current = true;
    Keyboard.dismiss();
    setCheckSaved(check);
    select(item);
  }
  useFocusEffect(useCallback(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    function schedule(delay: number) {
      timer = setTimeout(() => { if (AppState.currentState === 'active') void reload(); }, delay);
    }
    async function reload() {
      if (reloading.current || !active) return;
      clearTimeout(timer);
      // Listing procedures can enroll learners. Keep Home in place under
      // every reader, including when returning from the browser.
      if (readerOpen.current) return schedule(30000);
      reloading.current = true;
      setBusy(true);
      let delay = 30000;
      try {
        const result = await loadHome(session, space.id);
        if (!active) return;
        delay = result.refreshIn;
        visibleScope.current = result.scope;
        setData({ ...result, session });
        remember(undefined);
        report('');
        select(previous => {
          if (!previous) return;
          if (previous.kind === 'issue' || previous.kind === 'task') return;
          if (previous.kind === 'record') return result.rows.find((row): row is AssignmentRecord =>
            row.kind === 'record' && recordKey(row) === recordKey(previous));
          // A reload already in flight when tapped can replace the row.
          // Never transfer a verified outline to another cycle or account.
          if (previous.course) return;
          // Close a reader if the assignment changed on another device.
          return result.rows.some(row => row.kind === 'work' && row.item.url === previous.item.url &&
            row.schedule?.editionId === previous.schedule?.editionId && row.item.when === previous.item.when &&
            row.item.kind === previous.item.kind && row.procedure?.editionId === previous.procedure?.editionId &&
            row.procedure?.lessonsDone === previous.procedure?.lessonsDone) ? previous : undefined;
        });
      } catch {
        if (active) {
          visibleScope.current = undefined;
          setData(undefined);
          remember(undefined);
          select(undefined);
          report('Could not load your assignments. Check access or reconnect.');
        }
      } finally {
        if (active) {
          reloading.current = false;
          setPending(undefined);
          setBusy(false);
          schedule(delay);
        }
      }
    }
    const event = AppState.addEventListener('change', state => { if (state === 'active') void reload(); });
    void reload();
    return () => {
      active = false;
      reloading.current = false;
      clearTimeout(timer);
      event.remove();
    };
  }, [space.id, session, version]));

  const p = usePalette();
  const local = !go && !demo && !!session.origin && !!session.userId && !!space.id && space.cloud?.active !== false;
  const summary = useSavedChanges(version, local);
  function editNotice(page?: string) {
    if (!local || !page) return;
    const unsent = space.role !== 'viewer' && writing.edits.has(space.id + '/' + page);
    const edit = summary?.edits.get(page);
    if (!unsent && !edit) return;
    return ['Shared page', unsent && 'Unsent edit on this device',
      edit === 'blocked' && 'Sync blocked. Review in Connect.', edit === 'waiting' && 'Edit waiting to sync'].filter(Boolean).join(' · ');
  }
  const first = data?.rows[0]?.kind === 'heading' && data.rows[0].text === 'Required' ? data.rows[1] : null;
  const readOnly = !!session.connection || data?.offlineAt != null || !session.origin?.startsWith('https://');
  // Keep the agenda's order. A shared checkbox is never a personal assignment.
  // An explicit check takes precedence until this list is replaced.
  const next = activeScope && !demo
    ? last?.item ?? (first?.kind === 'work' ? first : work?.issues.items[0] ?? work?.tasks.items[0]) : undefined;
  function nextAction() {
    if (!next || !data) return null;
    const learning = next.kind === 'work';
    const saved = learning && next.procedure ? data.proceduresAt : data.tasksAt;
    const kind = learning ? 'Required learning' : next.kind === 'issue' ? 'Assigned issue' : 'Shared page task';
    const title = learning ? next.item.title : workTitle(next);
    const changed = last?.status === 'changed';
    const detail = !learning ? workDetails(next) : changed && next.step
      ? 'Lesson ' + (next.step.index + 1) + (next.item.destination ? ' · ' + next.item.destination.title : '')
      : next.item.timeLabel;
    const progress = learning && next.step && !last && data.offlineAt == null && next.item.progress;
    const status = last ? checkLabel(last) : saved != null ? 'Saved copy · ' + localTime(new Date(saved).toISOString())
      : learning && data.offlineAt != null ? 'Part of your learning list is offline' : '';
    if (last?.status === 'ended') return <Notice error>{session.connection
      ? 'Device access ended. Check Trusted devices on your local SET dashboard.'
      : 'Your session ended. Copy unsent drafts before signing in again.'}</Notice>;
    const action = changed ? 'Refresh Home' : learning ? assignmentAction(next, { readOnly, pending })
      : next.kind === 'issue' ? 'Check issue' : 'Check page task';
    const label = action ?? 'Updating progress…';
    const disabled = busy || !action;
    return <Pressable accessibilityRole="button" accessibilityState={{ disabled, busy: disabled }} disabled={disabled}
      accessibilityValue={progress ? { text: progress[0] + ' of ' + progress[1] + ' complete' } : undefined}
      accessibilityLabel={['Next', space.name, kind, title, detail, status, label].filter(Boolean).join(', ')}
      onPress={() => {
        if (disabled || visibleScope.current !== data.scope || !sameWorkspace(session, space, data.scope)) return;
        if (changed) refreshHome();
        else openReader(next, !learning && saved != null);
      }}
      style={({ pressed }) => ({ borderRadius: 16, backgroundColor: p.surface, padding: 16, gap: 5,
        opacity: disabled || pressed ? 0.65 : 1 })}>
      <View style={[s.bar, { flexWrap: 'wrap' }]}>
        <Text style={[s.caption, { color: p.accent, flexShrink: 1 }]}>Next · {kind}</Text>
        {progress && <Text style={s.note}>{progress[0]} of {progress[1]} complete</Text>}
      </View>
      <Text style={[s.title, { marginTop: 0 }]}>{title}</Text>
      {!!detail && <Text style={s.note}>{detail}</Text>}
      {!!status && <Text style={s.note} accessibilityLiveRegion="polite">{status}</Text>}
      <View style={[s.bar, { marginTop: 5, backgroundColor: p.tint, borderRadius: 10, minHeight: 44,
        paddingHorizontal: 12, paddingVertical: 8 }]}>
        <Text style={[s.caption, { color: p.accent, flexShrink: 1, fontSize: 16 }]}>{label}</Text>
        <Icon name={changed ? 'arrow.clockwise' : 'arrow.right'} size={18} color={p.accent} />
      </View>
    </Pressable>;
  }
  const currentIndex = selected?.kind === 'record' && data && data.offlineAt == null
    ? currentWorkIndex(data.rows, selected) : -1;
  const current = data?.rows[currentIndex];
  function showWork(index: number) {
    list.current?.scrollToIndex({ index, viewPosition: 0.25 });
  }

  function row({ item: row, index }: { item: AssignmentRow; index: number }) {
    if (demo && row.kind === 'heading' && row.text === 'Required') return null;
    if (row.kind === 'heading') return <View style={{ marginTop: 12, marginBottom: 6, gap: 6 }}>
      <Text style={s.title} accessibilityRole="header">{row.text}</Text>
      {row.text === 'Previous assignments' && <Text style={s.note}>These results belong to earlier releases.</Text>}
    </View>;
    if (row.kind === 'record') return <Pressable accessibilityRole="button"
      accessibilityLabel={['View record', recordLabel(row), row.title, row.detail].join(', ')}
      disabled={busy} accessibilityState={{ disabled: busy, busy }} onPress={() => openReader(row)}
      style={({ pressed }) => [s.row, { opacity: pressed || busy ? 0.65 : 1 }]}>
      <Text style={s.subject}>{row.title}</Text>
      <Text style={s.note}>{row.detail}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Text style={[s.caption, { color: p.accent, flexShrink: 1 }]}>View record</Text>
        <Icon name="chevron.right" size={16} color={p.accent} />
      </View>
    </Pressable>;
    const { item } = row;
    const primary = demo && row === first;
    const checking = !!row.course && busy;
    const action = checking ? null : assignmentAction(row, { demo, readOnly, pending });
    const disabled = busy || !action;
    return <Pressable accessibilityRole="button" disabled={disabled}
      accessibilityHint={row === next && action ? action : undefined}
      accessibilityState={{ disabled, busy: disabled }} onPress={() => { if (!disabled) openReader(row); }}
      onLayout={() => {
        if (unmeasured.current !== row) return;
        unmeasured.current = undefined;
        showWork(index);
      }}
      style={({ pressed }) => [primary ? { backgroundColor: p.surface, borderRadius: 16, padding: 16, marginTop: 6 }
        : s.row, { gap: 6, opacity: pressed || busy ? 0.65 : 1 }]}>
      <Text style={[s.note, primary && { color: p.accent, fontWeight: '600' }]}>{item.kind}</Text>
      <View style={s.bar}>
        <Text style={[primary ? [s.title, { marginTop: 0 }] : s.subject, { flex: 1 }]}>{item.title}</Text>
        {row === next && action && <Icon name="chevron.right" size={17} color={p.accent} />}
      </View>
      {item.timeLabel ? <Text style={[s.note, item.late && { color: p.danger, fontWeight: '600' }]}>{item.timeLabel}</Text> : null}
      <Text style={s.note}>{item.detail}</Text>
      {!!item.progress && item.progress[1] > 0 && <View style={{ height: 4, marginVertical: 3, borderRadius: 2, backgroundColor: s.row.borderColor }}>
        <View style={{ height: 4, borderRadius: 2, backgroundColor: p.accent, width: (100 * item.progress[0] / item.progress[1]) + '%' as `${number}%` }} />
      </View>}
      {last?.item === row && <Text style={s.note} accessibilityLiveRegion="polite">{checkLabel(last)}</Text>}
      {(row !== next || !action) && <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', marginTop: primary ? 8 : 2 }}>
        <Text accessibilityLiveRegion="polite" style={[s.caption, { flexShrink: 1, color: p.accent, fontSize: 16 }]}>
          {action ?? (checking ? 'Checking assignments…' : 'Updating progress…')}
        </Text>
        {action && <Icon name="arrow.right" size={18} color={p.accent} />}
      </View>}
    </Pressable>;
  }

  return <SafeAreaView style={s.screen} edges={['top', 'left', 'right']}>
    <FlatList
      ref={list}
      onScrollToIndexFailed={({ index, averageItemLength }) => {
        // Get an unmounted row into the render window, then align it on layout.
        unmeasured.current = data?.rows[index];
        list.current?.scrollToOffset({ offset: index * averageItemLength, animated: false });
      }}
      accessibilityElementsHidden={reviewing}
      importantForAccessibility={reviewing ? 'no-hide-descendants' : 'auto'}
      pointerEvents={reviewing ? 'none' : 'auto'}
      data={data?.rows ?? []} renderItem={row}
      keyExtractor={(r, i) => r.kind === 'work' ? [r.item.id, r.item.kind, r.item.detail].join('/')
        : r.kind === 'record' ? recordKey(r) : r.kind + i}
      contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets keyboardDismissMode="on-drag"
      contentContainerStyle={[s.column, { paddingTop: 16, paddingBottom: 64 }]}
      onRefresh={refreshHome} refreshing={(busy && !!data) || refreshingPages}
      ListHeaderComponent={<View>
        <Header workspace={space.name} title="Home">{header}</Header>
        {nextAction()}
        <ContinueWriting />
        {localActions?.(reviewing, data?.scope)}
        {pages}
        {local && <SavedChanges summary={summary} />}
        {work && <>
          <WorkPreview work={work} busy={busy} open={openReader} last={last} />
          <Text accessibilityRole="header" style={s.title}>Learning</Text>
        </>}
        {data?.offlineAt != null && <Notice icon="icloud.slash">{offlineLabel(data.offlineAt)}</Notice>}
        {!!error && <Notice error>{error}</Notice>}
        {(!!error || data?.offlineAt != null && last?.status !== 'changed') && <TextAction label="Refresh assignments" icon="arrow.clockwise"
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
    />
    {selectedWork && work && <WorkSheet work={work} item={selectedWork} checkSaved={checkSaved}
      savedLessons={hasLesson ? item => <TaskLessons work={work} item={item} /> : undefined}
      edit={editNotice(selectedWork.kind === 'task' ? selectedWork.pageId : undefined)}
      close={result => {
        if (result) remember(result);
        select(undefined);
      }} />}
    {selected?.kind === 'record' && data && <RecordSheet record={selected} offlineAt={data.offlineAt}
      close={() => select(undefined)}
      current={current?.kind === 'work' ? { title: current.item.title, show: () => showWork(currentIndex) } : undefined} />}
    {selected?.kind === 'work' && data && (!selected.step || activeScope) && (selected.course
      ? <CourseSheet course={selected.course} item={selected.item} offlineAt={data.offlineAt}
          close={() => select(undefined)} />
      : <Assignment work={selected} scope={data.scope} offlineAt={data.offlineAt} edit={editNotice(selected.step?.pageId)}
          close={(submitted, result) => {
            if (result) remember(result);
            select(undefined);
            if (submitted) {
              setPending(selected.item.url);
              refresh();
            }
          }} />)}
  </SafeAreaView>;
}
