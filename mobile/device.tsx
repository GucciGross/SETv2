import { useCallback, useEffect, useState } from 'react';
import { AppState, View, Text, Alert, Linking } from 'react-native';
import { Action, Notice, TextAction } from './ui';
import { PageReader } from './PageReader';
import { useWorkspace, useTheme } from './session';
import { disable, enable, pushState, type PushState } from './push';
import { useFocusEffect } from 'expo-router';
import { flush, drafts, discard, draftStatus, type Draft } from './offline';

export function Sync() {
  const { session, space } = useWorkspace();
  useEffect(() => {
    let running = false;
    async function run() {
      if (!running && AppState.currentState === 'active') {
        running = true;
        try {
          await flush(session, space.id);
        } catch {
        } finally {
          running = false;
        }
      }
    }
    void run();
    const timer = setInterval(run, 60000);
    const event = AppState.addEventListener('change', run);
    return () => {
      event.remove();
      clearInterval(timer);
    };
  }, [session, space.id]);
  return null;
}
export function PushSettings() {
  const { session, space } = useWorkspace(),
    s = useTheme();
  const [changes, setChanges] = useState<Draft[]>();
  const [syncing, setSyncing] = useState(false);
  const [error, fail] = useState('');
  const [selected, select] = useState<Draft>();
  const refresh = useCallback(() => {
    void drafts(session, space.id)
      .then(data => {
        setChanges(data);
        // Foreground retries can finish a previously failed manual sync.
        if (!data.some(item => !item.blocked)) fail('');
      })
      .catch(() => fail('Could not check changes on this device.'));
  }, [session, space.id]);
  async function sync() {
    if (syncing) return;
    setSyncing(true);
    fail('');
    try {
      await flush(session, space.id);
      const next = await drafts(session, space.id);
      setChanges(next);
      if (next.some(item => !item.blocked)) fail('Some changes are still waiting. Check your connection and try again.');
    } catch {
      fail('Could not sync. Your drafts are still on this device.');
    } finally {
      setSyncing(false);
    }
  }
  useFocusEffect(useCallback(() => {
    refresh();
    const timer = setInterval(refresh, 5000);
    return () => clearInterval(timer);
  }, [refresh]));
  const [push, setPush] = useState<PushState>('unavailable'),
    [message, status] = useState(''),
    [denied, setDenied] = useState(false),
    [pending, setPending] = useState(false);
  const enabled = push === 'on' || push === 'unconfirmed';
  useEffect(() => {
    void pushState(session).then(setPush).catch(() => status('Could not check notification settings.'));
  }, [session]);
  async function toggle() {
    if (pending) return;
    setPending(true);
    status('');
    setDenied(false);
    try {
      if (enabled) {
        await disable(session);
        status('Notifications disabled.');
      } else {
        const result = await enable(session);
        if (result === 'denied') setDenied(true);
        else status(result === 'disabled' ? 'This server has notifications turned off.' : 'Notifications enabled.');
      }
    } catch {
      status('Could not confirm the change. Check your connection and try again.');
    } finally {
      await pushState(session).then(setPush).catch(() => status('Could not check notification settings.'));
      setPending(false);
    }
  }
  return <>
    <Text accessibilityRole="header" style={[s.title, { marginTop: 22 }]}>Changes on this device</Text>
    {!changes && !error && <Notice busy>Checking for changes…</Notice>}
    {changes?.length === 0 && <Notice icon="checkmark.circle">No changes waiting to sync.</Notice>}
    {changes?.map(d => <View key={d.id} style={s.row}>
      <Text style={s.subject}>{d.title}</Text>
      <Notice icon="arrow.triangle.2.circlepath" error={!!d.blocked}>{draftStatus(d)}</Notice>
      <Text selectable style={s.body}>{d.markdown || 'No text'}</Text>
      {!!d.page && d.blocked !== 2 && <TextAction label="Open current page" icon="doc.text" onPress={() => select(d)} />}
      {d.blocked > 0 && <TextAction label={d.page ? 'Discard local edit' : 'Discard local note'} danger
        onPress={() => Alert.alert(d.page ? 'Discard local edit?' : 'Discard local note?',
          'This removes your saved draft of “' + d.title + '” from this device.', [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Discard', style: 'destructive', onPress: () => {
              fail('');
              void discard(session, space.id, d.id).then(refresh).catch(() => fail('Could not discard this draft.'));
            } },
          ])} />}
    </View>)}
    {!!error && <Notice error>{error}</Notice>}
    {(!!error || changes?.some(d => !d.blocked)) &&
      <Action label={syncing ? 'Syncing…' : 'Sync changes now'} icon="arrow.clockwise" disabled={syncing} onPress={sync} />}
    <View style={{ height: 12 }} />
    {push !== 'unavailable' && <TextAction
      label={pending ? 'Updating notifications…' : enabled ? 'Disable notifications' : 'Enable notifications'}
      disabled={pending} onPress={() => enabled ? void toggle() : Alert.alert(
        'Enable notifications?',
        'Your device token goes to your SET server. Expo and Apple deliver generic alerts without document content.',
        [{ text: 'Cancel' }, { text: 'Enable', onPress: () => void toggle() }],
      )} />}
    {denied && <>
      <Notice>Allow notifications for SET in Settings, then try again.</Notice>
      <TextAction label="Open Settings" link onPress={() => Linking.openSettings().catch(() =>
        status('Open Settings on your device and select SET.'))} />
    </>}
    {push === 'unconfirmed'
      ? <Notice error>Registration unconfirmed. Disable notifications before trying again.</Notice>
      : !!message && <Notice>{message}</Notice>}
    {!!selected?.page && <PageReader id={selected.page} title={selected.title}
      close={() => select(undefined)} changed={refresh} />}
  </>;
}
