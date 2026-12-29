import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { DecisionQueue, draftMessage } from '../web/src/lib/decisionDraft';
import { Action, Notice, TextAction, usePalette } from './ui';
import { useTheme, useWorkspace } from './session';
import {
  checkLabels,
  openCheck,
  saveChoices,
  submitChoices,
  type CheckFeedback,
  type ProcedureTask,
} from './learning';

type Check = Awaited<ReturnType<typeof openCheck>>;
type Controls = { saving: (busy: boolean) => void; finish: () => void; confirmed: () => void };

export default function DecisionCheck({ assignment, ...controls }: Controls & { assignment: ProcedureTask }) {
  const { session, space } = useWorkspace();
  const [check, set] = useState<Check>();
  const [failed, fail] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true;
    fail(false);
    openCheck(session, space.id, assignment)
      .then((task) => {
        if (active) set(task);
      })
      .catch(() => {
        if (active) fail(true);
      });
    return () => {
      active = false;
    };
  }, [session, space.id, assignment, attempt]);
  if (failed)
    return (
      <View>
        <Notice error>Couldn’t open this check. Reconnect or refresh the assignment.</Notice>
        <TextAction label="Retry check" onPress={() => retry((n) => n + 1)} />
      </View>
    );
  if (
    !check ||
    check.space !== space.id ||
    check.userId !== session.userId ||
    check.origin !== session.origin ||
    check.releaseId !== assignment.releaseId ||
    check.editionId !== assignment.editionId
  )
    return <Notice busy>Opening your check…</Notice>;
  return <Questions key={check.releaseId + check.form.stage} check={check} {...controls} />;
}

function Questions({ check, saving, confirmed, finish }: Controls & { check: Check }) {
  const { session, space } = useWorkspace();
  const p = usePalette(),
    s = useTheme();
  const [, refresh] = useState(0);
  const form = check.form;
  const [queue] = useState(
    () =>
      new DecisionQueue(
        form,
        (input) => saveChoices(session, space.id, check, input),
        () => refresh((v) => v + 1),
      ),
  );
  const lock = useRef(false);
  const [busy, wait] = useState(false);
  const [error, report] = useState('');
  const [result, show] = useState<CheckFeedback>();
  const { state, choices, complete } = queue.read();
  const name = checkLabels[form.stage];

  async function submit() {
    const body = queue.submission();
    if (!body || lock.current || result) return;
    lock.current = true;
    saving(true);
    wait(true);
    report('');
    try {
      const reply = await submitChoices(session, space.id, check, body);
      confirmed();
      show(reply);
    } catch (e) {
      report(
        (e as { status?: number })?.status === 409
          ? 'Your assignment changed. Close it and check Home.'
          : 'Submission unconfirmed. Reopen the assignment or retry these choices.',
      );
    } finally {
      lock.current = false;
      wait(false);
      saving(false);
    }
  }
  if (result)
    return (
      <View style={{ gap: 16 }}>
        <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={s.title}>
          {name} recorded
        </Text>
        {result.items.map((item, i) => (
          <View key={i} style={{ gap: 6 }}>
            <Text style={s.subject}>
              {i + 1}. {item.question}
            </Text>
            <Text style={[s.body, { color: item.correct ? p.green : p.accent }]}>
              {item.correct ? 'Correct' : 'Review this action'} · {item.action}
            </Text>
            <Text style={s.body}>{item.explanation}</Text>
          </View>
        ))}
        <Action primary label="Done" onPress={finish} />
      </View>
    );
  return (
    <View style={{ gap: 16 }}>
      <Text accessibilityRole="header" style={s.title}>
        {name}
      </Text>
      <Text style={s.note}>
        {form.stage === 'practice' ? 'Practice keeps your first score.' : 'Your first submission is final.'}
      </Text>
      {form.items.map((item, i) => (
        <View key={i} style={{ gap: 7 }} accessibilityRole="radiogroup" accessibilityLabel={item.question}>
          <Text style={s.subject}>
            {i + 1}. {item.question}
          </Text>
          {item.options.map((option, n) => {
            const checked = choices[i] === n,
              disabled = busy || state === 'conflict';
            return (
              <Pressable
                key={n}
                accessibilityRole="radio"
                accessibilityState={{ checked, disabled }}
                accessibilityLabel={option}
                disabled={disabled}
                onPress={() => void queue.pick(i, n)}
                style={({ pressed }) => ({
                  minHeight: 50,
                  borderRadius: 10,
                  padding: 12,
                  gap: 10,
                  flexDirection: 'row',
                  alignItems: 'center',
                  backgroundColor: checked ? p.tint : p.surface,
                  opacity: pressed ? 0.75 : 1,
                })}
              >
                <View
                  style={{
                    height: 21,
                    width: 21,
                    borderRadius: 11,
                    borderColor: checked ? p.accent : s.note.color,
                    borderWidth: checked ? 6 : 1.5,
                  }}
                />
                <Text style={[s.body, { flex: 1 }]}>{option}</Text>
              </Pressable>
            );
          })}
        </View>
      ))}
      {state !== 'initial' && (
        <Notice error={state === 'failed' || state === 'conflict'}>{draftMessage[state]}</Notice>
      )}
      {state === 'failed' && <TextAction label="Retry draft" onPress={() => void queue.flush()} />}
      {!!error && <Notice error>{error}</Notice>}
      <Action
        primary
        label={busy ? 'Submitting…' : form.stage === 'practice' ? 'Check practice' : 'Submit decisions'}
        onPress={submit}
        disabled={busy || !complete}
      />
    </View>
  );
}
