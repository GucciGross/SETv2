import { useCallback, useLayoutEffect, useRef, useState, type ReactElement } from 'react';
import { AppState, Linking, Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { browserTarget, localTime, type AssignmentWork } from './learning';
import { readLessonItem, type LessonWork } from './lessonWork';
import { useTheme, useWorkspace } from './session';
import { Icon, Notice, TextAction, usePalette } from './ui';
import { readWork, sameWorkspace, workKey, type HomeWork, type TaskSource, type WorkItem } from './work';

export const workTitle = (item: WorkItem) => item.kind === 'task' ? item.text : item.title;
export function workDetails(item: WorkItem) {
  if (item.kind === 'task')
    return (item.pageTitle || 'Untitled') + ' · Checkbox ' + (item.index + 1);
  const state = { active: 'In progress', review: 'In review', blocked: 'Blocked', backlog: 'Backlog' }[item.state];
  return [state, item.priority === 'none' ? 'No priority' : item.priority + ' priority',
    item.due && 'Due ' + item.due].filter(Boolean).join(' · ');
}

type Result = Awaited<ReturnType<typeof readWork>> | { status: 'saved' };
// A check describes one row in this Home list or lesson review. Don't retain a
// page excerpt, browser destination or private review after dismissal.
export type SavedCheck = {
  item: WorkItem | AssignmentWork;
  status: Awaited<ReturnType<typeof readWork>>['status'];
  at: string;
};

export function checkLabel({ item, status, at }: SavedCheck) {
  switch (status) {
    case 'ready': return (item.kind === 'task' ? 'Open when checked' : item.kind === 'issue'
      ? 'Assigned to you when checked' : 'Next lesson when checked') + ' · ' + localTime(at);
    case 'changed': return item.kind === 'work' ? 'Next lesson unconfirmed' : 'Changed or no longer available';
    case 'denied': return 'Access denied';
    case 'ended': return 'Access ended';
    case 'offline': return 'Couldn’t reach SET';
    case 'failed': return 'Couldn’t check this item';
  }
}

type Preview = { work: HomeWork; busy: boolean; open: (item: WorkItem) => void; last?: SavedCheck };

function WorkGroup({ work, busy, open, group, last }: Preview & { group: 'issues' | 'tasks' }) {
  const { session } = useWorkspace();
  const s = useTheme(), p = usePalette();
  const [limit, setLimit] = useState(2);
  const { items, incomplete } = work[group];
  const issues = group === 'issues';
  const name = issues ? 'issues' : 'page tasks';
  return <View>
    <Text accessibilityRole="header" style={[s.caption, { color: p.accent, marginTop: 10 }]}>
      {issues ? 'Assigned issues' : 'Shared page tasks'}
    </Text>
    {!items.length && !incomplete && <Notice>{issues
      ? session.connection ? 'Sign in directly to SET to see your assigned issues.' : 'No assigned issues listed.'
      : 'No open page tasks.'}</Notice>}
    {items.slice(0, limit).map(item => {
      const status = last?.item === item ? checkLabel(last) : undefined;
      const action = status ? issues ? 'View saved issue' : 'View saved page task'
        : issues ? 'View assigned issue' : 'View open page task';
      return <Pressable key={workKey(item)} accessibilityRole="button"
        accessibilityLabel={[action, workTitle(item), workDetails(item), status].filter(Boolean).join(', ')}
        accessibilityHint={work.offlineAt != null ? 'Opens the saved copy' : undefined}
        accessibilityState={{ disabled: busy, busy }} disabled={busy} onPress={() => { if (!busy) open(item); }}
        style={({ pressed }) => [s.row, s.bar, { gap: 10, opacity: pressed || busy ? 0.6 : 1 }]}>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={s.subject} numberOfLines={2}>{workTitle(item)}</Text>
          <Text style={s.note} numberOfLines={issues ? undefined : 2}>{workDetails(item)}</Text>
          {!!status && <Text accessibilityLiveRegion="polite" style={s.caption}>{status}</Text>}
        </View>
        <Icon name="chevron.right" color={p.accent} size={17} />
      </Pressable>;
    })}
    {incomplete && <Notice>Some {name} couldn’t be verified. Refresh Home to check again.</Notice>}
    {limit < items.length && <TextAction label={'Show more ' + name} onPress={() => setLimit(n => n + 8)} />}
    {limit > 2 && <TextAction label={'Show fewer ' + name} onPress={() => setLimit(2)} />}
  </View>;
}

export function WorkPreview(props: Preview) {
  const s = useTheme();
  const { issues, tasks, paired } = props.work;
  const empty = !issues.items.length && !tasks.items.length && !issues.incomplete && !tasks.incomplete;
  return <View style={{ marginBottom: 10 }}>
    <Text accessibilityRole="header" style={s.title}>Work</Text>
    {props.work.offlineAt != null && <Notice icon="icloud.slash">
      Saved list · {localTime(new Date(props.work.offlineAt).toISOString())}
    </Notice>}
    {empty && !paired ? <Notice>No assigned issues or open page tasks listed.</Notice> : <>
      <WorkGroup {...props} group="issues" />
      <WorkGroup {...props} group="tasks" />
    </>}
  </View>;
}

type Destination = 'url' | 'review';

export function TaskExcerpt({ source, saved }: { source: TaskSource; saved?: boolean }) {
  const s = useTheme(), p = usePalette();
  return <View style={{ gap: 10 }}>
    {!!source.before && <Text selectable style={s.note}>{source.before}</Text>}
    <View style={{ borderLeftWidth: 3, borderColor: p.accent, paddingLeft: 12, gap: 4 }}>
      <Text style={[s.caption, { color: p.accent }]}>{saved ? 'Open when saved' : 'Open task'}</Text>
      <Text selectable style={s.body}>{source.text}</Text>
    </View>
    {!!source.after && <Text selectable style={s.note}>{source.after}</Text>}
  </View>;
}

export function WorkSheet({ work, item, close, checkSaved, edit, lesson, savedLessons }: {
  work: HomeWork; item: WorkItem; close: (last?: SavedCheck) => void; checkSaved: boolean; edit?: string;
  lesson?: LessonWork; savedLessons?: (item: Extract<WorkItem, { kind: 'task' }>) => ReactElement;
}) {
  const { session, space } = useWorkspace();
  const s = useTheme();
  const [result, show] = useState<Result>();
  const [failed, fail] = useState(false);
  const visible = useRef<Result | symbol>(undefined);
  const last = useRef<SavedCheck>(undefined);
  const target = useCallback((url?: string) => url && browserTarget(session, work.space, { url }), [session, work.space]);

  // Only the visible result can start a check. A second tap, dismissal or
  // workspace change must not continue an earlier check into a browser.
  const check = useCallback(async (from?: Result, destination?: Destination) => {
    if (visible.current !== from) return;
    const link = destination && from?.status === 'ready' ? target(from[destination]) : undefined;
    if (destination && !link) return;
    const pending = Symbol();
    const current = () => visible.current === pending;
    visible.current = pending;
    show(undefined);
    fail(false);
    let next = lesson ? await readLessonItem(session, space, lesson, item, current)
      : await readWork(session, space, work, item, current);
    if (!current()) return;
    const at = new Date().toISOString();
    if (link && destination && from?.status === 'ready' && next.status === 'ready') {
      if (!sameWorkspace(session, space, work) || next.rich !== from.rich || target(next[destination]) !== link)
        next = { status: 'changed' };
      else if (AppState.currentState === 'active') {
        try { await Linking.openURL(link); }
        catch { if (current()) fail(true); }
      }
    }
    if (!current()) return;
    visible.current = next;
    if ((lesson || work.offlineAt != null) && sameWorkspace(session, space, work))
      last.current = { item, status: next.status, at };
    show(next);
  }, [session, space, work, item, target, lesson]);

  useLayoutEffect(() => {
    last.current = undefined;
    if (work.offlineAt == null || checkSaved) void check();
    else {
      const saved = { status: 'saved' } as const;
      visible.current = saved;
      show(saved);
      fail(false);
    }
    return () => { visible.current = undefined; };
  }, [work, check, checkSaved]);

  function back() {
    visible.current = undefined;
    close(last.current);
  }

  const ready = result?.status === 'ready' ? result : undefined;

  function content() {
    if (result?.status === 'saved' && work.offlineAt != null) return <>
      <Notice icon="icloud.slash">Offline · Saved {localTime(new Date(work.offlineAt).toISOString())}</Notice>
      {item.kind === 'task' && savedLessons?.(item)}
      <TextAction label={item.kind === 'task' ? 'Check page task' : 'Check issue'}
        icon="arrow.clockwise" onPress={() => check(result)} />
    </>;
    if (!result) return <Notice busy>{item.kind === 'task' ? 'Checking the page…' : 'Checking your issue…'}</Notice>;
    if (result.status === 'ended') return <Notice error>{session.connection
      ? 'Device access ended. Check Trusted devices on your local SET dashboard.'
      : 'Your session ended. Copy unsent drafts before signing in again.'}</Notice>;
    if (!ready) return <>
      <Notice error>{result.status === 'changed' ? lesson
        ? 'The lesson or Work item changed. Reopen the source to check again.'
        : 'This item changed or is no longer available. Refresh Home to see current work.'
        : result.status === 'denied' ? 'Access denied. Check your sign-in and workspace.'
        : result.status === 'offline' ? 'Couldn’t reach SET. Reconnect and try again.'
        : 'Couldn’t check this item. Try again.'}</Notice>
      {result.status !== 'changed' && <TextAction label="Try again" icon="arrow.clockwise" onPress={() => check(result)} />}
    </>;
    const { source, review, url } = ready;
    const step = lesson?.steps.length === 1 ? lesson.steps[0] : undefined;
    return <>
      {step && <Text style={s.note}>{step.title} · Lesson {step.index + 1} of {step.total}</Text>}
      {lesson && last.current && <Notice icon="clock">{checkLabel(last.current)}</Notice>}
      {work.offlineAt != null && <Notice icon="checkmark.circle">{item.kind === 'issue'
        ? 'SET confirmed this issue is still assigned to you.' : 'SET confirmed this checkbox is open on the shared page.'}</Notice>}
      {edit && <Notice icon="pencil">{edit}</Notice>}
      {source && <TaskExcerpt source={source} />}
      {target(url) ? <View>
        <TextAction label={item.kind === 'issue' ? 'Open issue in browser' :
          ready.rich ? 'Open page in browser' : 'Open checkbox in browser'}
          link onPress={() => check(ready, 'url')} />
        {target(review) && item.kind === 'task' && item.review &&
          <TextAction label={'draftId' in item.review ? 'Review draft in browser' : 'Review suggestion in browser'}
            link onPress={() => check(ready, 'review')} />}
        {failed ? <Notice error>Couldn’t open the browser. Try again.</Notice>
          : <Text style={s.note}>Use the same account in your browser.</Text>}
      </View> : <Notice>No direct HTTPS link is available. Open My Tasks in {space.name} on the web.</Notice>}
    </>;
  }

  return <Modal visible presentationStyle="fullScreen" onRequestClose={back}>
    <SafeAreaView style={s.screen} accessibilityViewIsModal onAccessibilityEscape={back}>
      <View style={s.column}>
        <TextAction label={lesson ? 'Back to lesson' : 'Back to Home'} onPress={back} />
      </View>
      <ScrollView contentContainerStyle={[s.column, { gap: 12, paddingTop: 12, paddingBottom: 44 }]}>
        <Text style={s.caption}>{space.name} · {item.kind === 'task'
          ? 'Shared page task · Checkbox ' + (item.index + 1) : 'Assigned issue' + (lesson ? ' · Version ' + item.version : '')}</Text>
        <Text accessibilityRole="header" style={s.heading}>{item.kind === 'task' ? item.pageTitle || 'Untitled' : item.title}</Text>
        {item.kind === 'issue' ? <Text style={s.body}>{workDetails(item)}</Text>
          : !ready && <Text style={s.subject}>{item.text}</Text>}
        {content()}
      </ScrollView>
    </SafeAreaView>
  </Modal>;
}
