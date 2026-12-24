import React, { useEffect, useState } from 'react';
import { AppState, Pressable, Text, Alert } from 'react-native';
import * as Secure from 'expo-secure-store';

import * as Device from 'expo-device';
import Constants from 'expo-constants';
import { request, useWorkspace, useTheme, type Session } from './session';
import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { flush, drafts, discard, draftStatus } from './offline';
import * as Crypto from 'expo-crypto';
async function deviceKey(s: Session) {
  return (
    'set.push.' +
    (await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, s.origin + '|' + s.userId))
  );
}

export async function disable(s: Session) {
  const token = await Secure.getItemAsync(await deviceKey(s));
  if (token) {
    await request(s, '/mobile/device', { token, enable: false });
    await Secure.deleteItemAsync(await deviceKey(s));
  }
}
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
  const [changes, setChanges] = useState<Awaited<ReturnType<typeof drafts>>>([]);
  const refresh = useCallback(() => {
    void drafts(session, space.id)
      .then(setChanges)
      .catch(() => {});
  }, [session, space.id]);
  useFocusEffect(useCallback(() => {
    refresh();
    const timer = setInterval(refresh, 5000);
    return () => clearInterval(timer);
  }, [refresh]));
  const [enabled, setEnabled] = useState(false),
    [message, status] = useState('');
  useEffect(() => {
    deviceKey(session)
      .then((key) => Secure.getItemAsync(key))
      .then((v) => setEnabled(!!v))
      .catch(() => {});
  }, [session]);
  async function toggle() {
    try {
      if (enabled) {
        await disable(session);
        setEnabled(false);
        status('Notifications disabled.');
        return;
      }
      const projectId = Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId;
      if (!Device.isDevice || !projectId)
        throw Error('Push requires a signed physical device build with a configured Expo project.');
      const Notifications = await import('expo-notifications');
      const permission = await Notifications.requestPermissionsAsync();
      if (!permission.granted) throw Error('Enable notifications in iOS Settings.');
      const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
      await request(session, '/mobile/device', { token, enable: true });
      await Secure.setItemAsync(await deviceKey(session), token);
      setEnabled(true);
      status('Notifications enabled.');
    } catch (e) {
      status(e instanceof Error ? e.message : 'Notification setup failed.');
    }
  }
  return (
    <>
      {!session.connection && <Pressable
        onPress={() =>
          enabled
            ? toggle()
            : Alert.alert(
                'Enable notifications?',
                'Your device token goes to your SET server. Expo and Apple deliver generic alerts without document content.',
                [{ text: 'Cancel' }, { text: 'Enable', onPress: () => void toggle() }],
              )
        }
      >
        <Text style={s.action}>{enabled ? 'Disable notifications' : 'Enable notifications'}</Text>
      </Pressable>}
      <Text style={s.title}>Changes on this device</Text>
      <Pressable
        onPress={() =>
          flush(session, space.id)
            .then((n) => {
              refresh();
              status(n ? n + ' changes waiting for sync.' : 'All changes synced.');
            })
            .catch(() => status('Offline storage unavailable.'))
        }
      >
        <Text style={s.action}>Sync changes now</Text>
      </Pressable>
      {changes.map((d) => (
        <React.Fragment key={d.id}>
          <Text style={s.title}>{d.title}</Text>
          <Text style={s.note}>{draftStatus(d)}</Text>
          <Text selectable style={s.body}>
            {d.markdown}
          </Text>
          {d.blocked > 0 && <Pressable
            onPress={() =>
              Alert.alert('Discard local edit?', d.title, [
                { text: 'Cancel' },
                {
                  text: 'Discard',
                  style: 'destructive',
                  onPress: () =>
                    void discard(session, space.id, d.id)
                      .then(refresh)
                      .catch(() => status('Could not discard draft.')),
                },
              ])
            }
          >
            <Text style={s.action}>Discard local edit</Text>
          </Pressable>}
        </React.Fragment>
      ))}
      {!!message && <Text style={s.note}>{message}</Text>}
    </>
  );
}
