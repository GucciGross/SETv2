import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { AppState, Keyboard, Modal, Platform, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import { PageBody } from './PageBody';
import { usePageNavigation, type FindPosition } from './PageReader';
import { lessonPreviewLimit, savedLessons, savedLessonWork, savedTaskLessons,
  type SavedCheckbox, type SavedLesson, type TaskLesson } from './savedLessons';
import { useTheme, useWorkspace, type Session, type Space } from './session';
import { Header, Notice, TextAction, Wrap, WritingScroll } from './ui';
import type { HomeScope, HomeWork, WorkItem } from './work';
import { TaskExcerpt } from './WorkHome';

function position({ step }: Pick<SavedLesson, 'step'>) {
  return step.title + ' · Lesson ' + (step.index + 1) + ' of ' + step.total;
}

type Availability = Pick<SavedLesson, 'expiresAt' | 'stale'>;
const available = (copy: Availability) => !copy.stale() && copy.expiresAt > Date.now();

// Only the last position leaves the sheet. Never retain page bodies, excerpts or Work lists.
type TaskPlace = { item?: SavedCheckbox; limit: number; source?: boolean };
type LessonIdentity = Availability & Pick<SavedLesson, 'key'>;
function identity({ key, stale, expiresAt }: LessonIdentity): LessonIdentity {
  return { key, stale, expiresAt };
}
export type LessonPlace = LessonIdentity & { y: number; find?: FindPosition; tasks?: TaskPlace };
type Place = RefObject<LessonPlace | undefined>;

export function resumeLabel(place: LessonPlace) {
  const item = place.tasks?.item;
  return item ? 'Resume saved checkbox ' + (item.index + 1)
    : place.tasks ? 'Resume saved page tasks' : 'Resume saved lesson';
}

// Show only the saved position on Home. Recheck the copies when opening.
export function HomeSavedLessons({ snapshot, last, open }: {
  snapshot?: HomeScope; last?: LessonPlace; open: () => void;
}) {
  const s = useTheme();
  const { session, space } = useWorkspace();
  const [result, setResult] = useState<{
    session: Session; space: Space; copy: Availability | 'failed' | 'missing'; status?: string;
  }>();
  useFocusEffect(useCallback(() => {
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout>;
    function check(phase: string) {
      const ticket = ++attempt;
      clearTimeout(timer);
      if (phase !== 'active') return setResult(undefined);
      const current = () => ticket === attempt;
      savedLessons(session, space, current, !last).then(lessons => {
        if (!current()) return;
        const first = lessons.find(available);
        if (!first) return setResult({ session, space, copy: 'missing' });
        const match = last && available(last) && lessons.find(row => row.key === last.key && available(row));
        const expiresAt = match ? Math.min(last.expiresAt, match.expiresAt) : first.expiresAt;
        const status = match ? 'Last read · Lesson ' + (match.step.index + 1) + ' of ' + match.step.total
          : last ? 'Previous copy unavailable' : undefined;
        setResult({ session, space, copy: { expiresAt, stale: first.stale }, status });
        timer = setTimeout(() => check('active'), expiresAt - Date.now());
      }, () => { if (current()) setResult({ session, space, copy: 'failed' }); });
    }
    const listener = AppState.addEventListener('change', check);
    check(AppState.currentState ?? 'active');
    return () => { attempt++; clearTimeout(timer); listener.remove(); };
  }, [session, space, snapshot, last]));

  if (result?.session !== session || result.space !== space) return null;
  const { copy } = result;
  if (copy === 'missing' || (copy !== 'failed' && !available(copy))) return last
    ? <Notice>Previous copy unavailable. Reopen the lesson from Home when online.</Notice> : null;
  const label = copy === 'failed' ? 'Check saved lessons' : 'Read saved lessons';
  return <View style={[s.bar, { flexWrap: 'wrap' }]}>
    <TextAction label={label} accessibilityLabel={label + ' on this device'} icon="book" onPress={open} />
    {result.status && <Text style={s.note} accessibilityLiveRegion="polite">{result.status}</Text>}
  </View>;
}

// Present above the note so its input, scroll view and retry stay mounted.
export function NoteLessons({ saving, busy, initial, onReturn }: {
  saving?: RefObject<boolean>; busy?: boolean; initial?: LessonPlace; onReturn?: (place?: LessonPlace) => void;
}) {
  const [last, remember] = useState(initial);
  const [open, show] = useState<'lessons' | 'resume' | undefined>(initial ? 'resume' : undefined);
  function read(mode: 'lessons' | 'resume') {
    if (saving?.current) return;
    Keyboard.dismiss();
    show(mode);
  }
  return <>
    <TextAction label="Saved lessons" icon="book" disabled={busy} onPress={() => read('lessons')} />
    {last?.tasks && <TextAction label={resumeLabel(last)} icon="icloud.slash" disabled={busy}
      onPress={() => read('resume')} />}
    {open && <LessonSheet from={saving ? 'editor' : 'note'} initial={last} resume={open === 'resume'} close={place => {
      remember(place);
      onReturn?.(place);
      show(undefined);
    }} />}
  </>;
}

type CheckboxTarget = { index: number; start: number; end: number };

function LessonText({ lesson, place, checkbox }: { lesson: SavedLesson; place?: Place; checkbox?: CheckboxTarget }) {
  const s = useTheme();
  const { space } = useWorkspace();
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const jump = useCallback((y: number) => scroll.current?.scrollTo({ y: Math.max(0, y - 12), animated: false }), []);
  const [start] = useState(() => place?.current?.key === lesson.key ? place.current : undefined);
  const restore = useRef(start?.y);
  const { controls, reading, target, findPosition } = usePageNavigation(lesson, start?.find, checkbox && {
    label: 'Go to checkbox ' + (checkbox.index + 1),
    target: { block: 0, text: lesson.text, start: checkbox.start, end: checkbox.end,
      title: 'Shared checkbox ' + (checkbox.index + 1) },
  });
  useLayoutEffect(() => {
    // A task opens a separate view. Its jumps never move the reader below.
    if (!place) return;
    const previous = place.current?.key === lesson.key ? place.current : undefined;
    place.current = { ...identity(lesson), y: previous?.y ?? 0, find: findPosition, tasks: previous?.tasks };
  }, [place, lesson, findPosition]);
  return <>
    {checkbox && <Text style={[s.note, s.column]}>Saved lesson · Current edition unknown</Text>}
    {controls}
    <WritingScroll ref={scroll} contentContainerStyle={[s.column, { paddingVertical: 12, gap: 10 }]}
      onScroll={event => {
        if (place?.current?.key === lesson.key) place.current.y = Math.max(0, event.nativeEvent.contentOffset.y);
      }}
      onContentSizeChange={() => {
        if (restore.current && !target) scroll.current?.scrollTo({ y: restore.current, animated: false });
        restore.current = undefined;
      }}>
      <Header workspace={space.name} title={lesson.title || 'Untitled'} />
      <Text style={s.caption}>{position(lesson)}</Text>
      <Notice icon="icloud.slash">
        Offline copy · Saved {new Date(lesson.savedAt).toLocaleString()}.
        {!checkbox && ' Current version unknown.'} Reading won’t change your progress.
      </Notice>
      {/* Keep links and attachments inert. Only the saved Markdown enters this reader. */}
      <PageBody text={lesson.text} reading={reading} target={target} onJump={jump} />
    </WritingScroll>
  </>;
}

// In either direction the task and lesson must still agree. Drop late reads
// and expire the result with the older of the two saved copies.
function useSavedRead<T extends (Availability & { status: 'saved' }) | { status: 'stale' | 'unknown' }>(
  lookup: ((current: () => boolean) => Promise<T>) | undefined,
) {
  const [readout, show] = useState<{ lookup: typeof lookup; value: T | 'failed' | { status: 'expired' } }>();
  useLayoutEffect(() => {
    if (!lookup) return show(undefined);
    let attempt = 0;
    let expiry: ReturnType<typeof setTimeout>;
    const read = (phase: string) => {
      const ticket = ++attempt;
      clearTimeout(expiry);
      show(undefined);
      if (phase !== 'active') return;
      const current = () => ticket === attempt;
      lookup(current).then(next => {
        if (!current()) return;
        show({ lookup, value: next });
        if (next.status === 'saved') {
          expiry = setTimeout(() => show({ lookup, value: { status: 'expired' } }), next.expiresAt - Date.now());
        }
      }, () => { if (current()) show({ lookup, value: 'failed' }); });
    };
    const listener = AppState.addEventListener('change', read);
    read(AppState.currentState ?? 'active');
    return () => { attempt++; clearTimeout(expiry); listener.remove(); };
  }, [lookup]);
  const result = readout && readout.lookup === lookup ? readout.value : undefined;
  if (result && result !== 'failed' && result.status === 'saved') {
    if (result.stale()) return { status: 'stale' } as const;
    if (result.expiresAt <= Date.now()) return { status: 'expired' } as const;
  }
  return result;
}

function SavedEditNotice({ pageId, edit }: { pageId: string; edit?: 'blocked' | 'waiting' }) {
  const { space, writing } = useWorkspace();
  const unsent = space.role !== 'viewer' && writing.edits.has(space.id + '/' + pageId);
  return <>
    {unsent && <Notice icon="pencil">This copy excludes your unsent page edit.</Notice>}
    {edit && <Notice icon="pencil">{edit === 'blocked'
      ? 'Page edit blocked. Review it in Connect.' : 'A page edit is waiting to sync.'}</Notice>}
  </>;
}

// This lives in the saved Work detail only. A local read never starts the
// separate online check or updates Home's last checked item.
export function TaskLessons({ work, item }: { work: HomeWork; item: Extract<WorkItem, { kind: 'task' }> }) {
  const s = useTheme();
  const { session, space } = useWorkspace();
  const [choice, select] = useState<TaskLesson>();
  const [limit, setLimit] = useState(lessonPreviewLimit);
  const [attempt, retry] = useState(0);
  const lookup = useCallback((current: () => boolean) => savedTaskLessons(session, space, work, item, choice, current),
    [session, space, work, item, choice, attempt]);
  const result = useSavedRead(lookup);
  function back() {
    Keyboard.dismiss();
    select(undefined);
  }
  function content() {
    if (!result) return <Notice busy>Looking for a saved lesson…</Notice>;
    if (result === 'failed' || result.status !== 'saved') return <>
      <Notice error={result === 'failed'}>{result === 'failed' ? 'Couldn’t read lessons on this device.'
        : result.status === 'expired' ? 'The saved copy expired. Reopen the lesson from Home when online.'
        : result.status === 'stale' ? 'No matching saved lesson. The copies may have changed or expired.'
        : 'Lesson status unknown. Refresh Home when online.'}</Notice>
      {result === 'failed' && <TextAction label="Try again" icon="arrow.clockwise" onPress={() => retry(n => n + 1)} />}
    </>;
    if ('lesson' in result) return null;
    return <>
      <Notice icon="icloud.slash">Lesson saved {new Date(result.pageAt).toLocaleString()}. Current status unknown.
        Reading won’t change tasks or progress.</Notice>
      <SavedEditNotice pageId={item.pageId} edit={result.edit} />
      {result.choices.slice(0, limit).map(row => <View key={row.key} style={s.row}>
        <Text style={s.subject}>{position(row)}</Text>
        <TextAction label="Show in saved lesson" icon="book"
          accessibilityLabel={'Show checkbox ' + (item.index + 1) + ' in ' + position(row)}
          onPress={() => select(row)} />
      </View>)}
      {limit < result.choices.length && <TextAction label="Show more lessons" onPress={() => setLimit(n => n + lessonPreviewLimit)} />}
    </>;
  }
  if (!choice) return content();
  return <Modal visible presentationStyle="fullScreen" onRequestClose={back}>
    <SafeAreaView style={s.screen} accessibilityViewIsModal onAccessibilityEscape={back}>
      <View style={s.column}>
        <TextAction label="Back to task" onPress={back} />
      </View>
      {result && result !== 'failed' && 'lesson' in result
        ? <LessonText lesson={result.lesson} checkbox={{ index: item.index, ...result.target }} />
        : <ScrollView contentContainerStyle={s.column}>{content()}</ScrollView>}
    </SafeAreaView>
  </Modal>;
}

// Keep the reader mounted, including its scroll offset and active Find match.
// The online Work sheet checks live access and can open links. This one only
// presents text from the two saved copies.
function SavedPageTasks({ lesson, place, initial, returnLabel, backToNote }: {
  lesson: SavedLesson; place: Place; initial?: TaskPlace; returnLabel: string; backToNote: () => void;
}) {
  const s = useTheme();
  const { session, space } = useWorkspace();
  const [choice, select] = useState<{ item?: SavedCheckbox; source?: boolean } | undefined>(initial);
  const [limit, setLimit] = useState(initial?.limit ?? 4);
  const lookup = useCallback((current: () => boolean) => savedLessonWork(session, space, lesson, choice?.item, current),
    [session, space, lesson, choice]);
  const result = useSavedRead(choice && lookup);

  useLayoutEffect(() => {
    if (!choice || place.current?.key !== lesson.key || !result || result === 'failed') return;
    // Back during a pending read leaves the previous destination intact.
    place.current.tasks = result.status === 'saved' ? { item: choice.item, source: choice.source, limit } : undefined;
  }, [choice, lesson.key, limit, place, result]);

  function open(item?: SavedCheckbox, source = false) {
    Keyboard.dismiss();
    select({ item, source });
  }
  function close() {
    if (place.current?.key === lesson.key) place.current.tasks = undefined;
    select(undefined);
    setLimit(4);
  }
  function back() {
    if (choice?.source) open(choice.item);
    else if (choice?.item) open();
    else close();
  }

  function content() {
    if (!result) return <Notice busy>Reading saved tasks…</Notice>;
    if (result === 'failed' || result.status !== 'saved') return <>
      <Notice error>{result === 'failed' ? 'Couldn’t read tasks on this device.'
        : result.status === 'expired' ? 'The saved copy expired. Reopen the lesson from Home when online.'
        : result.status === 'stale' ? 'The saved copies changed or expired. Reopen the lesson from Home when online.'
        : 'Task status unknown. Refresh Home when online to save the task list.'}</Notice>
      <TextAction label="Try again" icon="arrow.clockwise" onPress={() => open(choice?.item, choice?.source)} />
    </>;
    return <>
      <Notice icon="icloud.slash">
        Offline copy · Work saved {new Date(result.tasksAt).toLocaleString()}{'\n'}
        Lesson saved {new Date(result.pageAt).toLocaleString()}{'\n'}
        Current status unknown. Reading won’t change tasks or progress.
      </Notice>
      <SavedEditNotice pageId={lesson.pageId} edit={result.edit} />
      {'excerpt' in result ? <>
        <TaskExcerpt source={result.excerpt} saved />
        <TextAction label="Show in saved lesson" icon="book" onPress={() => open(choice?.item, true)} />
      </> : <>
        {result.incomplete ? <Notice>Couldn’t match every checkbox. Refresh Home and reopen the lesson when online.</Notice>
          : !result.items.length && <Notice>No open checkboxes for this page in saved Work.</Notice>}
        {result.items.slice(0, limit).map(item => <View key={item.index} style={s.row}>
          <Text style={s.note}>Shared checkbox {item.index + 1}</Text>
          <TextAction label={item.text} accessibilityLabel={'View saved checkbox ' + (item.index + 1) + ', ' + item.text}
            onPress={() => open(item)} />
        </View>)}
        {limit < result.items.length && <TextAction label="Show more saved tasks" onPress={() => setLimit(n => n + 8)} />}
      </>}
    </>;
  }

  return <>
    {available(lesson) && <TextAction label="Saved page tasks" icon="checkmark.square" onPress={() => open()} />}
    {choice && <Modal visible presentationStyle="fullScreen" onRequestClose={back}>
      <SafeAreaView style={s.screen} accessibilityViewIsModal onAccessibilityEscape={back}>
        <View style={[s.column, { paddingTop: 6 }]}>
          <Wrap>
            {choice.source ? <TextAction label="Back to checkbox" onPress={back} /> : <>
              <TextAction label="Back to lesson" onPress={close} />
              {choice.item && <TextAction label="Back to list" onPress={() => open()} />}
            </>}
            <TextAction label={returnLabel} accessibilityLabel={returnLabel + ' from saved tasks'} onPress={backToNote} />
          </Wrap>
        </View>
        {choice.source && choice.item && result && result !== 'failed' && 'target' in result
          ? <LessonText lesson={lesson} checkbox={{ index: choice.item.index, ...result.target }} />
          : <ScrollView key={choice.item?.index ?? 'list'} contentContainerStyle={[s.column, { paddingVertical: 12, gap: 10 }]}>
            <Header workspace={space.name} title={choice.item ? 'Shared checkbox ' + (choice.item.index + 1) : 'Saved page tasks'} />
            <Text style={s.subject}>{lesson.title || 'Untitled'}</Text>
            <Text style={s.note}>{position(lesson)}</Text>
            {content()}
          </ScrollView>}
      </SafeAreaView>
    </Modal>}
  </>;
}

export function LessonSheet({ from, initial, resume, close }: {
  from: 'editor' | 'note' | 'Home';
  initial?: LessonPlace; resume: boolean; close: (place?: LessonPlace) => void;
}) {
  const s = useTheme();
  const { session, space } = useWorkspace();
  const returnLabel = 'Back to ' + from;
  const place = useRef<LessonPlace | undefined>(initial && { ...initial, tasks: resume ? initial.tasks : undefined });
  const positions = useRef(new Map<string, LessonPlace>());
  const [picking, pick] = useState(false);
  const [destination, read] = useState<{ target?: LessonIdentity }>({ target: initial });
  const [result, show] = useState<{ copies: SavedLesson[]; lesson?: SavedLesson; missing: boolean; tasks?: TaskPlace }
    | { failed: true; target?: LessonIdentity }>();
  const [ready, presented] = useState(Platform.OS !== 'ios' || !resume || !initial?.tasks);

  // Check both copies on every entry, choice and foreground. A single remaining
  // row is a convenience on first open only, never a replacement for a target.
  useLayoutEffect(() => {
    if (!ready) return;
    let attempt = 0;
    let target = destination.target;
    let first = true;
    function check(phase: string) {
      const ticket = ++attempt;
      // An open task sheet checks its own copy and keeps its Back controls.
      if (!place.current?.tasks) show(undefined);
      if (phase !== 'active') return;
      const current = () => ticket === attempt;
      savedLessons(session, space, current).then(lessons => {
        if (!current()) return;
        const copies = lessons.filter(available);
        const match = target ? copies.find(row => row.key === target?.key)
          : first && copies.length === 1 ? copies[0] : undefined;
        first = false;
        const lesson = match && (!target || available(target))
          ? { ...match, expiresAt: Math.min(match.expiresAt, target?.expiresAt ?? Infinity) } : undefined;
        for (const [key, saved] of positions.current) {
          if (!available(saved) || !copies.some(row => row.key === key)) positions.current.delete(key);
        }
        if (place.current && (!available(place.current) || !copies.some(row => row.key === place.current?.key))) {
          place.current = undefined;
        }
        if (lesson) {
          target = identity(lesson);
          if (place.current?.key !== lesson.key) place.current = positions.current.get(lesson.key);
        }
        show({ copies, lesson, missing: !!target && !lesson, tasks: place.current?.tasks });
      }, () => { if (current()) show({ failed: true, target }); });
    }
    const listener = AppState.addEventListener('change', check);
    check(AppState.currentState ?? 'active');
    return () => { attempt++; listener.remove(); };
  }, [session, space, destination, ready]);

  const loaded = result && 'copies' in result ? result : undefined;
  const choice = loaded?.lesson;
  const selected = choice && available(choice) ? choice : undefined;
  const rows = loaded?.copies.filter(available) ?? [];
  const reading = !picking && selected;
  // The nested task sheet reports its own expiry. Keep its Back controls
  // mounted while removing the expired text from the reader underneath.
  useEffect(() => {
    if (!loaded) return;
    const expiry = Math.min(...loaded.copies.map(row => row.expiresAt), selected?.expiresAt ?? Infinity);
    if (!Number.isFinite(expiry)) return;
    const timer = setTimeout(() => show(previous => previous === loaded
      ? { ...loaded, copies: loaded.copies.filter(available) } : previous), expiry - Date.now());
    return () => clearTimeout(timer);
  }, [loaded, selected]);

  function open(row: SavedLesson) {
    const previous = place.current;
    if (previous && available(previous)) positions.current.set(previous.key, previous);
    pick(false);
    show(undefined);
    read({ target: identity(row) });
  }
  function closeSheet() {
    Keyboard.dismiss();
    close(place.current && available(place.current) ? place.current : undefined);
  }
  function back() {
    if (picking && selected) open(selected);
    else closeSheet();
  }
  return <Modal visible presentationStyle="fullScreen" onShow={() => presented(true)} onRequestClose={back}>
    <SafeAreaView style={s.screen} accessibilityViewIsModal onAccessibilityEscape={back}>
      <View style={[s.column, { paddingTop: 6 }]}>
        <Wrap>
          <TextAction label={returnLabel} onPress={closeSheet} />
          {picking && selected && <TextAction label="Back to lesson" onPress={back} />}
          {reading && rows.length > 1 &&
            <TextAction label="Other lessons" onPress={() => { Keyboard.dismiss(); pick(true); }} />}
          {!picking && choice && <SavedPageTasks key={choice.key} lesson={choice} place={place}
            initial={loaded?.tasks} returnLabel={returnLabel} backToNote={closeSheet} />}
        </Wrap>
      </View>
      {reading ? <LessonText key={reading.key} lesson={reading} place={place} /> : (
        <ScrollView contentContainerStyle={[s.column, { paddingVertical: 12, gap: 10 }]}>
          <Header title="Saved lessons" workspace={space.name} />
          {!result ? <Notice busy>Checking lessons on this device…</Notice> : 'failed' in result ? <>
            <Notice error>Couldn’t read lessons on this device.</Notice>
            <TextAction label="Try again" icon="arrow.clockwise" onPress={() => { show(undefined); read({ target: result.target }); }} />
          </> : <>
            {result.missing && !!rows.length && <Notice error>That lesson version isn’t in your recent offline copies. Choose another saved lesson.</Notice>}
            {choice && !selected && <Notice error>
              Offline copy · Saved {new Date(choice.savedAt).toLocaleString()}. The saved copies changed or expired.
              Reopen the lesson from Home when online.
            </Notice>}
            {!rows.length && !choice && <Notice>No recent lesson copies. Open your next assigned lesson from Home while online.</Notice>}
            {!!rows.length && <Text style={s.note}>Up to {lessonPreviewLimit} recent copies · Current versions unknown</Text>}
            {rows.map(row => {
              const active = row.key === selected?.key;
              const title = row.title || 'Untitled';
              return <View style={s.row} key={row.key}>
                <Text style={s.note}>{position(row)}</Text>
                <Text style={s.note}>{active && 'Reading now · '}Saved {new Date(row.savedAt).toLocaleString()}</Text>
                <TextAction label={title} accessibilityLabel={(active ? 'Return to ' : 'Read ') + title + ', ' + position(row)}
                  onPress={() => open(row)} />
              </View>;
            })}
          </>}
        </ScrollView>
      )}
    </SafeAreaView>
  </Modal>;
}
