import { useLayoutEffect, useRef, useState } from 'react';
import { Keyboard, Pressable, Text, View } from 'react-native';
import { reviewLesson } from './lessonWork';
import { personalSession } from './offline';
import { useTheme, useWorkspace } from './session';
import { Icon, Notice, TextAction, usePalette } from './ui';
import { sameWorkspace, workKey, type LessonSource, type WorkItem } from './work';
import { checkLabel, WorkSheet, workTitle, type SavedCheck } from './WorkHome';

type Result = Awaited<ReturnType<typeof reviewLesson>>;

// Expand in place so the person can keep reading the shared text. Only the
// selected Work item opens a sheet. Its last check belongs to these rows alone.
export function LessonReview({ source, edit, saved, assignment }: {
  source: LessonSource; edit?: string; saved?: boolean;
  assignment?: { completed: number; onReview: (open: boolean, access?: 'ended' | 'denied') => void };
}) {
  const { session, space } = useWorkspace();
  const s = useTheme(), p = usePalette();
  const [result, show] = useState<Result | 'loading'>();
  const [stepLimit, setStepLimit] = useState(3);
  const [limit, setLimit] = useState(3);
  const [selected, select] = useState<WorkItem>();
  const [last, remember] = useState<SavedCheck>();
  const visible = useRef<Result | symbol | null | undefined>(null);
  const authorized = () => sameWorkspace(session, space, source.scope) && (!!session.connection || personalSession(session));
  const active = authorized();
  useLayoutEffect(() => {
    visible.current = undefined;
    show(undefined);
    select(undefined);
    remember(undefined);
    return () => { visible.current = null; };
  }, [source, session, space.id, active]);

  if (!active) return null;
  const plural = source.positions.length > 1 ? 's' : '';
  const label = saved ? 'Check lesson' + plural + ' and Work'
    : assignment ? 'Check related work' : 'Review assigned lesson' + plural;

  async function check() {
    if (!authorized() || visible.current !== result) return;
    Keyboard.dismiss();
    const pending = Symbol();
    visible.current = pending;
    assignment?.onReview(true);
    show('loading');
    setStepLimit(3);
    setLimit(3);
    remember(undefined);
    const current = () => visible.current === pending && authorized();
    const next = await reviewLesson(session, space, source, current, assignment?.completed);
    if (!current()) return;
    visible.current = next;
    show(next);
  }

  if (!result) return <Pressable accessibilityRole="button" accessibilityState={{ expanded: false }}
    accessibilityLabel={label + ', ' + (source.title || 'Untitled')} onPress={check}
    accessibilityHint="Checks your assignment online without changing progress"
    style={({ pressed }) => [s.bar, { minHeight: 48, gap: 10, borderRadius: 12, paddingHorizontal: 12,
      paddingVertical: 8, backgroundColor: p.tint, opacity: pressed ? 0.6 : 1 }]}>
    <Icon name={assignment ? 'checkmark.square' : 'book'} color={p.accent} />
    <Text style={[s.caption, { color: p.accent, flex: 1 }]}>{label}</Text>
    <Icon name="chevron.right" color={p.accent} size={17} />
  </Pressable>;

  function hide() {
    visible.current = undefined;
    const status = result && result !== 'loading' ? result.status : undefined;
    assignment?.onReview(false, status === 'ended' || status === 'denied' ? status : undefined);
    show(undefined);
    remember(undefined);
    select(undefined);
  }

  function content() {
    if (!result || result === 'loading') return <Notice busy>Checking your assignment and Work…</Notice>;
    if (result.status !== 'ready') return <>
      <Notice error>{result.status === 'changed' ? 'Couldn’t confirm the lesson or Work item. Check again or reopen it from Home.'
        : result.status === 'ended' ? session.connection ? 'Device access ended. Check Trusted devices on the dashboard.'
          : 'Your session ended. Copy unsent drafts before signing in again.'
        : result.status === 'denied' ? 'Couldn’t verify access. Check your sign-in and workspace.'
        : result.status === 'offline' ? 'Couldn’t reach SET. Reconnect to check this lesson.'
        : 'Couldn’t check this lesson. Try again.'}</Notice>
      {result.status !== 'ended' && <TextAction label="Check again" icon="arrow.clockwise" onPress={check} />}
    </>;
    const { review } = result;
    const { work, steps } = review;
    const items = [...work.issues.items, ...work.tasks.items];
    const incomplete = work.issues.incomplete || work.tasks.incomplete;
    return <>
      {saved && <Text style={s.note}>Checked online. This review doesn’t change your progress.</Text>}
      {steps.slice(0, stepLimit).map(step => <View key={step.pathId} style={{ gap: 3 }}>
        <Text style={[s.caption, { color: p.accent }]} accessibilityLiveRegion="polite">
          Assigned to you · Lesson {step.index + 1} of {step.total}
        </Text>
        {!assignment && <Text style={s.subject}>{step.title}</Text>}
        <Text style={s.note}>{step.completed} of {step.total} {step.total === 1 ? 'lesson' : 'lessons'} complete</Text>
      </View>)}
      {steps.length > stepLimit && <TextAction label="Show more assignments" onPress={() => setStepLimit(n => n + 6)} />}
      {!!items.length && <Text accessibilityRole="header" style={s.caption}>Work on this page</Text>}
      {items.slice(0, limit).map(item => {
        const title = workTitle(item);
        const kind = item.kind === 'task' ? 'Shared checkbox ' + (item.index + 1) : 'Assigned issue · Version ' + item.version;
        const action = item.kind === 'task' ? 'View shared checkbox ' + (item.index + 1) : 'View linked issue, version ' + item.version;
        const status = last?.item === item ? checkLabel(last) : undefined;
        return <Pressable key={workKey(item)} accessibilityRole="button"
          accessibilityLabel={[action, title, status].filter(Boolean).join(', ')}
          accessibilityHint="Checks the current item without changing it"
          onPress={() => { if (authorized() && visible.current === result) select(item); }}
          style={({ pressed }) => [s.bar, { minHeight: 48, paddingVertical: 6, opacity: pressed ? 0.6 : 1 }]}>
          <View style={{ flex: 1, gap: 3 }}>
            <Text style={s.note}>{kind}</Text>
            <Text style={[s.subject, { color: p.accent }]}>{title}</Text>
            {status && <Text style={s.caption} accessibilityLiveRegion="polite">{status}</Text>}
          </View>
          <Icon name="chevron.right" color={p.accent} size={17} />
        </Pressable>;
      })}
      {items.length > limit && <TextAction label="Show more Work items" onPress={() => setLimit(n => n + 6)} />}
      {incomplete ? <Notice>Some Work items couldn’t be verified. Check Home for the full list.</Notice>
        : !items.length && <Text style={s.note}>{work.paired ? 'No open checkboxes on this page.'
          : 'No assigned issues or open checkboxes found for this page.'}</Text>}
      {work.paired && <Text style={s.note}>Sign in directly to SET to check assigned issues.</Text>}
      {selected && <WorkSheet lesson={review} work={work} item={selected} checkSaved={false}
        edit={selected.kind === 'task' ? edit : undefined} close={receipt => {
          select(undefined);
          if (!receipt || receipt.item !== selected || visible.current !== result) return;
          if (receipt.status === 'ready') remember(receipt);
          else {
            remember(undefined);
            const failure = { status: receipt.status };
            visible.current = failure;
            show(failure);
          }
        }} />}
    </>;
  }

  return <View style={{ borderLeftWidth: 3, borderColor: p.accent, paddingLeft: 12, gap: 6 }}>
    {content()}
    <TextAction label={result === 'loading' ? 'Cancel check' : 'Hide review'} onPress={hide} />
  </View>;
}
