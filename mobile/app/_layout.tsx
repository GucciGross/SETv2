import { requireOptionalNativeModule } from 'expo-modules-core';
import { AppState } from 'react-native';
import { ConnectPhone } from '../ConnectPhone';
import { requestCode } from '../pairCode';
import { phoneHost, cloudHost, configuredHost, checkServer, discover } from '../servers';
import { Image, View, useWindowDimensions } from 'react-native';
import { go, demoOrigin, demoSpace } from '../demo';
import { cached, clearCache, closeOfflineSession } from '../offline';
import { Sync, disable } from '../device';
import { NativeTabs } from 'expo-router/native-tabs';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, useColorScheme } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import * as SecureStore from 'expo-secure-store';
import { Workspace, request, useTheme, type Space, type Session } from '../session';

const key = 'set.session.v1';
export default function Layout() {
  const artWidth = Math.min(useWindowDimensions().width, 740);
  const [challenge, setChallenge] = useState<Awaited<ReturnType<typeof requestCode>>>();
  const styles = useTheme(),
    dark = useColorScheme() === 'dark';
  const [session, setSession] = useState<Session | null>(null);
  const [spaces, setSpaces] = useState<Space[]>([]);
  const [space, setSpace] = useState<Space>();
  const [cloud, setCloud] = useState(!!cloudHost && !configuredHost);
  const [matches, setMatches] = useState<string[]>([]);
  const [host, setHost] = useState(configuredHost),
    [email, setEmail] = useState(''),
    [password, setPassword] = useState('');
  const [busy, setBusy] = useState(true),
    [error, setError] = useState('');
  const testServer = !!phoneHost && host === phoneHost && !cloud;
  const loginHost = cloud ? cloudHost : host;
  const cloudUnavailable = cloud && !cloudHost;
  async function showCode() {
    setBusy(true);
    setError('');
    setPassword('');
    try {
      const finish = await requestCode();
      setChallenge(() => finish);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Check your PC.');
    } finally {
      setBusy(false);
    }
  }
  function choose(address: string, isCloud = false) {
    setChallenge(undefined);
    setPassword('');
    setEmail('');
    setError('');
    setMatches([]);
    setCloud(isCloud);
    setHost(address);
  }
  const [remembered, remember] = useState<{ device: string; name: string }[]>([]);
  const indexKey = 'set.devices.v1';
  const secure = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
  async function updateDevices(device: string, name?: string) {
    const list: { device: string; name: string }[] = JSON.parse(
      (await SecureStore.getItemAsync(indexKey)) || '[]',
    );
    const next = list.filter((d) => d.device !== device);
    if (name) next.unshift({ device, name });
    else await SecureStore.deleteItemAsync('set.phone.' + device);
    await SecureStore.setItemAsync(indexKey, JSON.stringify(next), secure);
    remember(next);
  }
  async function switchServer() {
    if (session) await closeOfflineSession(session).catch(() => {});
    await SecureStore.deleteItemAsync(key);
    setSession(null);
    setSpaces([]);
    setSpace(undefined);
    setPassword('');
    setError('');
  }
  useEffect(() => {
    if (!session?.connection) return;
    let live = true;
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active')
        void request(session, '/spaces').catch(async (e) => {
          if (live && e.status === 401) {
            await switchServer();
            await updateDevices(session.connection!.device);
            setError('Device access ended. Pair again from your dashboard.');
          }
        });
    });
    return () => {
      live = false;
      listener.remove();
    };
  }, [session]);
  async function find() {
    setError('');
    setMatches([]);
    setBusy(true);
    try {
      const nearby =
        (await requireOptionalNativeModule<{ nearby: () => Promise<string[]> }>('SetDiscovery')
          ?.nearby()
          .catch(() => [])) || [];
      const found = await discover(nearby);
      if (nearby.some((url) => url.startsWith('http://'))) {
        setMatches(found);
        setError('SET found nearby. Scan the QR from Connect iPhone on your dashboard.');
        return;
      }
      setMatches(found);
      if (!found.length)
        setError('No local SET server found. Enter its HTTPS address or connect to your VPN.');
    } finally {
      setBusy(false);
    }
  }
  async function connect(saved?: Session, pairing = false) {
    setBusy(true);
    setError('');
    try {
      let next = saved;
      if (!next) {
        const origin = await checkServer(loginHost, cloud);
        if (origin === phoneHost && !testServer) throw Error('Select the phone test server first.');
        if (testServer && !challenge) throw Error('Request a code first.');
        const code = testServer ? await challenge!(password) : '';
        if (testServer) {
          setChallenge(undefined);
          setPassword('');
        }
        const login = await request(
          { origin, token: code },
          '/auth/login',
          testServer ? {} : { email: email.trim(), password },
        );
        next = { origin, token: testServer ? code : login.token, userId: login.user.id };
      }
      if (next.origin.startsWith('http:') && next.origin !== phoneHost)
        throw Error('The local phone test has ended.');
      if (!next.userId) next = { ...next, userId: (await request(next, '/auth/me')).user.id };
      const { spaces: available } = await cached(next, '/spaces');
      if (!available?.length) throw new Error('No workspaces available.');
      if (next.origin !== phoneHost && (pairing || !saved || !saved.userId))
        await SecureStore.setItemAsync(key, JSON.stringify(next), {
          keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
        });
      if (next.connection) {
        await SecureStore.setItemAsync('set.phone.' + next.connection.device, JSON.stringify(next), secure);
        await updateDevices(next.connection.device, available[0].name);
      }
      setSpaces(available);
      setSpace(available[0]);
      setSession(next);
      setPassword('');
    } catch (e) {
      if (saved?.connection && (e as { status?: number }).status === 401) {
        await SecureStore.deleteItemAsync(key);
        await updateDevices(saved.connection.device);
        if (!go) await clearCache(saved);
      }
      if (testServer) setPassword('');
      setError(e instanceof Error ? e.message : 'Unable to sign in.');
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    SecureStore.getItemAsync(key)
      .then(async (s) => {
        remember(JSON.parse((await SecureStore.getItemAsync(indexKey)) || '[]'));
        if (s) return connect(JSON.parse(s));
        setBusy(false);
      })
      .catch(() => setBusy(false));
  }, []);
  async function logout() {
    if (!session) return;
    const old = session;
    setSession(null);
    setPassword('');
    setSpaces([]);
    setSpace(undefined);
    setBusy(true);
    try {
      await SecureStore.deleteItemAsync(key);
      if (old.connection) await updateDevices(old.connection.device);
      await closeOfflineSession(old).catch(() => {});
      if (!go) await disable(old).catch(() => {});
      await request(old, '/auth/logout', {});
    } catch {
      setError('Could not confirm sign-out. Check your session before sharing this device.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <SafeAreaProvider>
      {session && space ? (
        <Workspace.Provider
          key={JSON.stringify([session.origin, session.userId, session.connection?.device, space.id])}
          value={{ space, spaces, session, switchTo: setSpace, switchServer, logout }}
        >
          {!go && <Sync />}
          <NativeTabs tintColor={dark ? '#ff9c62' : '#ae440e'}>
            <NativeTabs.Trigger name="index">
              <NativeTabs.Trigger.Icon sf="house" />
              <NativeTabs.Trigger.Label>Home</NativeTabs.Trigger.Label>
            </NativeTabs.Trigger>
            <NativeTabs.Trigger name="library">
              <NativeTabs.Trigger.Icon sf="books.vertical" />
              <NativeTabs.Trigger.Label>Library</NativeTabs.Trigger.Label>
            </NativeTabs.Trigger>
            <NativeTabs.Trigger name="create" hidden={space.role === 'viewer'}>
              <NativeTabs.Trigger.Icon sf="plus.circle" />
              <NativeTabs.Trigger.Label>Create</NativeTabs.Trigger.Label>
            </NativeTabs.Trigger>
            <NativeTabs.Trigger name="activity">
              <NativeTabs.Trigger.Icon sf="clock" />
              <NativeTabs.Trigger.Label>Activity</NativeTabs.Trigger.Label>
            </NativeTabs.Trigger>
            <NativeTabs.Trigger name="connect">
              <NativeTabs.Trigger.Icon sf="link" />
              <NativeTabs.Trigger.Label>Connect</NativeTabs.Trigger.Label>
            </NativeTabs.Trigger>
          </NativeTabs>
        </Workspace.Provider>
      ) : (
        <SafeAreaView style={styles.screen}>
          <ScrollView
            automaticallyAdjustKeyboardInsets
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingBottom: 28 }}
          >
            <Image
              source={require('../lookout.png')}
              accessibilityIgnoresInvertColors
              resizeMode="contain"
              style={{ width: artWidth, height: (artWidth * 846) / 1920, alignSelf: 'center' }}
            />
            <View
              style={{
                paddingHorizontal: 24,
                gap: 14,
                paddingTop: 22,
                width: '100%',
                maxWidth: 490,
                alignSelf: 'center',
              }}
            >
              <Text style={styles.heading}>Sign in to SET</Text>
              <View
                style={{
                  flexDirection: 'row',
                  backgroundColor: dark ? '#302f2c' : '#eae8e2',
                  padding: 4,
                  borderRadius: 14,
                }}
              >
                {['SET Cloud', 'Self-hosted'].map((label, i) => {
                  const active = cloud === (i === 0);
                  return (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      disabled={busy}
                      key={label}
                      onPress={() => {
                        if (!active) choose(configuredHost, i === 0);
                      }}
                      style={{
                        flex: 1,
                        paddingVertical: 10,
                        borderRadius: 11,
                        backgroundColor: active ? (dark ? '#504d49' : 'white') : 'transparent',
                      }}
                    >
                      <Text
                        style={[styles.body, { fontWeight: active ? '600' : '400', textAlign: 'center' }]}
                      >
                        {label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              {!cloud &&
                remembered.map((d) => (
                  <Pressable
                    key={d.device}
                    disabled={busy}
                    onPress={async () => {
                      const data = await SecureStore.getItemAsync('set.phone.' + d.device);
                      if (data) await connect(JSON.parse(data), true);
                      else await updateDevices(d.device);
                    }}
                  >
                    <Text style={styles.action}>Open {d.name}</Text>
                  </Pressable>
                ))}
              {!cloud && (
                <ConnectPhone key={host} host={host} disabled={busy} accept={(s) => connect(s, true)} />
              )}
              {!cloud && !testServer && (
                <Pressable disabled={busy} onPress={find}>
                  <Text style={[styles.action, { paddingVertical: 4 }]}>Find a server nearby</Text>
                </Pressable>
              )}
              {matches.map((m) => (
                <Pressable key={m} onPress={() => choose(m)} style={styles.row}>
                  <Text style={styles.body}>{m === phoneHost ? 'Legacy phone test' : m}</Text>
                  <Text style={styles.note}>{m === phoneHost ? m : 'Use this server'}</Text>
                </Pressable>
              ))}
              {cloudUnavailable && (
                <View style={{ gap: 6 }}>
                  <Text style={styles.body}>SET Cloud isn’t available in this build.</Text>
                  <Text style={styles.note}>
                    To connect to your own server, open Connect iPhone on your SET dashboard and scan its QR
                    code under Self-hosted.
                  </Text>
                  <Pressable accessibilityRole="button" disabled={busy} onPress={() => choose(configuredHost)}>
                    <Text style={styles.action}>Use Self-hosted</Text>
                  </Pressable>
                </View>
              )}
              {testServer ? (
                <View>
                  <Text style={styles.body}>Legacy test pairing</Text>
                  <Text style={styles.note}>
                    {challenge
                      ? 'Enter the eight digits shown on your PC. The code expires in two minutes.'
                      : 'Show a one-time code on the computer running SET.'}
                  </Text>
                  <Pressable onPress={() => choose('')} disabled={busy}>
                    <Text style={[styles.action, { paddingVertical: 5 }]}>Use another server</Text>
                  </Pressable>
                </View>
              ) : !cloud && (
                <TextInput
                  style={styles.field}
                  editable={!busy}
                  accessibilityLabel="Server address"
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  placeholder="https://set.example.org"
                  value={host}
                  onChangeText={(v) => {
                    setHost(v);
                    setPassword('');
                    setError('');
                  }}
                />
              )}
              {testServer ? (
                <Pressable
                  disabled={busy}
                  accessibilityRole="button"
                  onPress={showCode}
                  style={
                    challenge
                      ? undefined
                      : { backgroundColor: dark ? '#ffa06d' : '#ad430d', borderRadius: 14 }
                  }
                >
                  <Text
                    style={[
                      styles.action,
                      { textAlign: 'center' },
                      !challenge && { color: dark ? '#171615' : 'white' },
                    ]}
                  >
                    {busy ? 'Connecting...' : challenge ? 'Show a new code on PC' : 'Show code on PC'}
                  </Text>
                </Pressable>
              ) : !cloudUnavailable && (
                <TextInput
                  style={styles.field}
                  editable={!busy}
                  placeholder="Email"
                  accessibilityLabel="Email"
                  autoCapitalize="none"
                  autoComplete="email"
                  keyboardType="email-address"
                  value={email}
                  onChangeText={setEmail}
                />
              )}
              {!cloudUnavailable && (!testServer || challenge) && (
                <TextInput
                  key={testServer ? 'fixture' : 'password'}
                  style={[
                    styles.field,
                    testServer && {
                      textAlign: 'center',
                      letterSpacing: 5,
                      fontSize: 24,
                      fontVariant: ['tabular-nums'],
                    },
                  ]}
                  keyboardType={testServer ? 'number-pad' : 'default'}
                  autoFocus={testServer}
                  maxLength={testServer ? 8 : undefined}
                  placeholder={testServer ? '00000000' : 'Password'}
                  autoCapitalize="none"
                  accessibilityLabel={testServer ? 'Pairing code' : 'Password'}
                  secureTextEntry={!testServer}
                  editable={!busy}
                  autoComplete={testServer ? 'off' : 'current-password'}
                  textContentType={testServer ? 'none' : 'password'}
                  value={password}
                  onChangeText={(v) => setPassword(testServer ? v.replace(/\D/g, '').slice(0, 8) : v)}
                  onSubmitEditing={() => {
                    if (!busy && password) void connect();
                  }}
                />
              )}
              {!!error && (
                <Text accessibilityRole="alert" style={styles.body}>
                  {error}
                </Text>
              )}
              {!cloudUnavailable && (!testServer || challenge) && (
                <Pressable
                  accessibilityRole="button"
                  disabled={
                    busy || !password || !loginHost || (testServer ? password.length !== 8 : !email.trim())
                  }
                  style={{
                    backgroundColor: dark ? '#ffa06d' : '#ad430d',
                    padding: 14,
                    borderRadius: 14,
                    opacity: busy || !password || (testServer && password.length !== 8) ? 0.6 : 1,
                  }}
                  onPress={() => connect()}
                >
                  <Text
                    style={{
                      color: dark ? '#171615' : 'white',
                      fontWeight: '600',
                      fontSize: 17,
                      textAlign: 'center',
                    }}
                  >
                    {busy ? 'Connecting...' : testServer ? 'Pair and sign in' : 'Sign in'}
                  </Text>
                </Pressable>
              )}
              {go && (
                <Pressable
                  disabled={busy}
                  onPress={() => {
                    setError('');
                    setPassword('');
                    setSpaces([demoSpace]);
                    setSpace(demoSpace);
                    setSession({ origin: demoOrigin, token: '' });
                  }}
                >
                  <Text style={[styles.action, { textAlign: 'center' }]}>Explore demo workspace</Text>
                </Pressable>
              )}
            </View>
          </ScrollView>
        </SafeAreaView>
      )}
    </SafeAreaProvider>
  );
}
