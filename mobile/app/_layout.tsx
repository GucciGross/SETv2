import { requireOptionalNativeModule } from 'expo-modules-core';
import { ActivityIndicator, Alert, AppState, Image, Keyboard, Linking, Platform, Pressable, ScrollView, Text,
  TextInput, View, useWindowDimensions } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Action, Notice, TextAction, confirmAction, usePalette } from '../ui';
import { ConnectPhone, ServerAddress, SignInInput } from '../ConnectPhone';
import { connectionProblem } from '../connectionHelp';
import { requestCode } from '../pairCode';
import { phoneHost, cloudHost, configuredHost, checkServer, discover } from '../servers';
import { go, demoOrigin, demoSpace } from '../demo';
import { discardIncoming, endSharing, hasIncoming, recoverAttachments } from '../incoming';
import { cached, closeOfflineSession, emptyWriting, hasPrivateDrafts, restoreWriting } from '../offline';
import { Sync } from '../device';
import { InactiveWorkspace } from '../Workspaces';
import { disable } from '../push';
import { NativeTabs } from 'expo-router/native-tabs';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import * as SecureStore from 'expo-secure-store';
import { Workspace, request, useTheme, type Space, type Session } from '../session';

const key = 'set.session.v1';
const workspaceKey = 'set.workspace.v1';
const secure = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
export default function Layout() {
  const { width, height } = useWindowDimensions();
  const artWidth = Math.min(width, height * 0.7, 650);
  const p = usePalette();
  const [restoring, setRestoring] = useState(true);
  const [passwordForm, setPasswordForm] = useState(false);
  const [searching, setSearching] = useState(false);
  const emailField = useRef<React.ComponentRef<typeof TextInput>>(null);
  const passwordField = useRef<React.ComponentRef<typeof TextInput>>(null);
  const [challenge, setChallenge] = useState<Awaited<ReturnType<typeof requestCode>>>();
  const styles = useTheme();
  const [session, setSession] = useState<Session | null>(null);
  const [writing, setWriting] = useState(emptyWriting);
  const [shareSequence, signalShare] = useState(0);
  const [spaces, setSpaces] = useState<Space[]>([]);
  const [space, setSpace] = useState<Space>();
  const [cloud, setCloud] = useState(!!cloudHost && !configuredHost);
  const [matches, setMatches] = useState<string[]>([]);
  const [host, setHost] = useState(configuredHost),
    [email, setEmail] = useState(''),
    [password, setPassword] = useState('');
  const [working, setBusy] = useState(true),
    [pairing, setPairing] = useState(false),
    [opening, setOpening] = useState(''),
    [error, setError] = useState('');
  const busy = working || pairing || !!opening;
  const testServer = !!phoneHost && host === phoneHost && !cloud;
  const loginHost = cloud ? cloudHost : host;
  const cloudUnavailable = cloud && !cloudHost;
  const showPairing = !cloud && !passwordForm && !testServer;
  const credentials = !cloudUnavailable && (testServer ? !!challenge : passwordForm || cloud);
  const ready = !busy && !!loginHost.trim() && (testServer ? password.length === 8 : !!email.trim() && !!password);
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
    setPasswordForm(false);
    setCloud(isCloud);
    setHost(address);
  }
  const [remembered, remember] = useState<{ device: string; name: string }[]>([]);
  const indexKey = 'set.devices.v1';
  function switchTo(next: Space) {
    if (!session || next.id === space?.id) return;
    setSpace(next);
    if (!go && !session.connection) {
      void SecureStore.setItemAsync(workspaceKey, JSON.stringify([session.origin, session.userId, next.id]), secure)
        .catch(() => {});
    }
  }

  async function leave(run: () => Promise<void>) {
    if (session?.origin === demoOrigin) {
      return confirmAction('Leave the demo?', 'Your demo pages, drafts and lesson progress will be cleared.',
        'Leave demo', () => void run(), true);
    }
    if (!writing.notes.size && !writing.edits.size && !(session && await hasPrivateDrafts(session).catch(() => true)))
      return void run();
    Alert.alert('Discard unsaved drafts?', 'Unsubmitted notes and edits will be lost. Saved and queued pages stay on this device or in SET.', [
      { text: 'Keep writing', style: 'cancel' },
      { text: 'Discard and continue', style: 'destructive', onPress: () => void run() },
    ]);
  }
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
    if (!go) endSharing(writing.notes);
    setWriting(emptyWriting());
    setSession(null);
    setSpaces([]);
    setSpace(undefined);
    setPassword('');
    setError('');
  }
  // Route changes and returning from the share sheet can arrive in either
  // order. Listen once for the workspace, independent of the selected tab.
  useEffect(() => {
    if (go || !space) return;
    const receive = () => {
      if (space.cloud?.active === false) {
        if (discardIncoming()) Alert.alert('Workspace inactive', 'Choose an active workspace, then share again.');
        return;
      }
      if (space.role !== 'viewer') {
        if (hasIncoming()) {
          signalShare(n => n + 1);
          // A share extension finishes in the source app. On iOS there may
          // be no incoming URL when the user next opens SET.
          if (Platform.OS === 'ios') router.navigate('/create');
        }
        return;
      }
      if (!discardIncoming()) return;
      Alert.alert('Can’t create pages in ' + space.name, spaces.some(s => s.role !== 'viewer')
        ? 'Switch to a workspace where you can create pages, then share again.'
        : 'Ask the workspace owner for editor access, then share again.');
    };
    receive();
    const resume = AppState.addEventListener('change', state => {
      if (state === 'active') receive();
    });
    const link = Linking.addEventListener('url', ({ url }) => {
      if (AppState.currentState === 'active' && url.includes('expo-sharing')) receive();
    });
    return () => { resume.remove(); link.remove(); };
  }, [space, spaces]);
  useEffect(() => {
    if (!session || !space?.cloud?.active) return;
    session.workspaceInactive = id => {
      if (space.id !== id) return;
      const inactive = { ...space, cloud: { active: false } };
      setSpace(current => current === space ? inactive : current);
      setSpaces(list => list.map(w => w.id === id ? inactive : w));
    };
    return () => { delete session.workspaceInactive; };
  }, [session, space]);
  useEffect(() => {
    if (!session?.connection) return;
    let live = true;
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active')
        void request(session, '/spaces').catch(async (e) => {
          if (live && e.status === 401) {
            await switchServer();
            await updateDevices(session.connection!.device);
            setError(connectionProblem(e, 'reconnect'));
          }
        });
    });
    return () => {
      live = false;
      listener.remove();
    };
  }, [session]);
  async function find() {
    setSearching(true);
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
      setSearching(false);
    }
  }
  async function openSaved(device: string) {
    setOpening(device);
    setError('');
    try {
      const data = await SecureStore.getItemAsync('set.phone.' + device);
      if (data) return await connect(JSON.parse(data), 'reconnect');
      await updateDevices(device);
      setError('This connection is no longer saved. Pair again from Connect iPhone on your dashboard.');
    } catch {
      setError('Couldn’t read the saved connection. Unlock your device and try again.');
    } finally {
      setOpening('');
    }
  }
  async function connect(saved?: Session, action?: 'paired' | 'reconnect') {
    Keyboard.dismiss();
    setBusy(true);
    setError('');
    if (saved?.connection) setCloud(false);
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
      if (next.origin !== phoneHost && (action || !saved || !saved.userId))
        await SecureStore.setItemAsync(key, JSON.stringify(next), {
          keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
        });
      if (next.connection) {
        await SecureStore.setItemAsync('set.phone.' + next.connection.device, JSON.stringify(next), secure);
        await updateDevices(next.connection.device, available[0].name);
      }
      const last = !go && !next.connection ? await SecureStore.getItemAsync(workspaceKey).catch(() => null) : null;
      const current = available.find((s: Space) => JSON.stringify([next.origin, next.userId, s.id]) === last);
      const local = await restoreWriting(next, available).catch(() => {
        Alert.alert('Drafts unavailable', 'SET could not read local drafts. Copy any new text before closing the app.');
        return undefined;
      });
      if (local && !go) recoverAttachments(local.notes);
      setWriting(local ?? emptyWriting());
      setSpaces(available);
      setSpace(current ?? available[0]);
      setSession(next);
      setPasswordForm(false);
      setPassword('');
    } catch (e) {
      if (saved && !go) endSharing(writing.notes);
      if (saved?.connection && (e as { status?: number }).status === 401) {
        await SecureStore.deleteItemAsync(key);
        await updateDevices(saved.connection.device);
        await closeOfflineSession(saved).catch(() => {});
      }
      if (testServer) setPassword('');
      setError(saved?.connection ? connectionProblem(e, action ?? 'reconnect')
        : e instanceof Error ? e.message : 'Unable to sign in.');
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
      .catch(() => setBusy(false))
      .finally(() => setRestoring(false));
  }, []);
  async function logout() {
    if (!session) return;
    const old = session;
    if (!go) endSharing(writing.notes);
    setWriting(emptyWriting());
    setSession(null);
    setPassword('');
    setSpaces([]);
    setSpace(undefined);
    setBusy(true);
    try {
      if (old.origin !== demoOrigin) {
        await SecureStore.deleteItemAsync(key);
        await SecureStore.deleteItemAsync(workspaceKey).catch(() => {});
        if (old.connection) await updateDevices(old.connection.device);
        await closeOfflineSession(old).catch(() => {});
        if (!go) await disable(old).catch(() => {});
      }
      await request(old, '/auth/logout', {});
    } catch {
      setError('Could not confirm sign-out. Check your session before sharing this device.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <SafeAreaProvider>
      <StatusBar style="auto" />
      {session && space ? (
        <Workspace.Provider
          key={JSON.stringify([session.origin, session.userId, session.connection?.device, space.id])}
          value={{ space, spaces, session, writing, shareSequence, switchTo, switchServer: () => leave(switchServer), logout: () => leave(logout) }}
        >
          {space.cloud?.active === false ? <InactiveWorkspace resume={(latest, current) => {
            setSpaces(list => list === spaces ? latest : list);
            setSpace(previous => previous === space ? current : previous);
          }} /> : <>
            {!go && <Sync />}
            <NativeTabs tintColor={p.accent} labelVisibilityMode="labeled"
              indicatorColor={p.tint}
              backgroundColor={Platform.OS === 'android' ? p.surface : undefined}
              iconColor={{ default: styles.note.color, selected: p.accent }}
              labelStyle={{ default: { color: styles.note.color }, selected: { color: p.accent } }}>
              <NativeTabs.Trigger name="index">
                <NativeTabs.Trigger.Icon sf="house" md="home" />
                <NativeTabs.Trigger.Label>Home</NativeTabs.Trigger.Label>
              </NativeTabs.Trigger>
              <NativeTabs.Trigger name="library">
                <NativeTabs.Trigger.Icon sf="books.vertical" md="library_books" />
                <NativeTabs.Trigger.Label>Library</NativeTabs.Trigger.Label>
              </NativeTabs.Trigger>
              <NativeTabs.Trigger name="create" hidden={space.role === 'viewer'}>
                <NativeTabs.Trigger.Icon sf="plus.circle" md="add_circle" />
                <NativeTabs.Trigger.Label>Create</NativeTabs.Trigger.Label>
              </NativeTabs.Trigger>
              <NativeTabs.Trigger name="activity">
                <NativeTabs.Trigger.Icon sf="clock" md="history" />
                <NativeTabs.Trigger.Label>Activity</NativeTabs.Trigger.Label>
              </NativeTabs.Trigger>
              <NativeTabs.Trigger name="connect">
                <NativeTabs.Trigger.Icon sf="link" md="link" />
                <NativeTabs.Trigger.Label>Connect</NativeTabs.Trigger.Label>
              </NativeTabs.Trigger>
            </NativeTabs>
          </>}
        </Workspace.Provider>
      ) : restoring ? (
        <SafeAreaView style={[styles.screen, { justifyContent: 'center', alignItems: 'center' }]}>
          <ActivityIndicator accessibilityLabel="Opening SET" color={p.accent} />
        </SafeAreaView>
      ) : (
        <SafeAreaView style={styles.screen}>
          <ScrollView
            key={passwordForm ? 'credentials' : 'welcome'}
            automaticallyAdjustKeyboardInsets
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingBottom: 32 }}
          >
            {!passwordForm && (
              <Image
                source={require('../lookout.png')}
                accessible={false}
                accessibilityIgnoresInvertColors
                resizeMode="contain"
                style={{ width: artWidth, height: (artWidth * 846) / 1920, alignSelf: 'center' }}
              />
            )}
            <View style={[styles.column, { maxWidth: 490, gap: 16, paddingTop: passwordForm ? 4 : 24 }]}>
              {passwordForm && <TextAction label="Other sign-in options" disabled={busy}
                onPress={() => { setPasswordForm(false); choose(host); }} />}
              <Text accessibilityRole="header" style={styles.heading}>Sign in to SET</Text>
              {!passwordForm && (
                <View style={{ flexDirection: 'row', backgroundColor: p.subtle, padding: 4, borderRadius: 14 }}>
                  {['SET Cloud', 'Self-hosted'].map((label, i) => {
                    const active = cloud === (i === 0);
                    return <Pressable
                      key={label}
                      accessibilityRole="tab"
                      accessibilityState={{ selected: active, disabled: busy }}
                      disabled={busy}
                      onPress={() => { if (!active) choose(configuredHost, i === 0); }}
                      style={({ pressed }) => ({
                        flex: 1, minHeight: 44, paddingVertical: 8, justifyContent: 'center',
                        borderRadius: 11, opacity: pressed ? 0.68 : 1,
                        backgroundColor: active ? p.surface : 'transparent',
                      })}
                    >
                      <Text style={[styles.body, { fontWeight: active ? '600' : '400', textAlign: 'center' }]}>
                        {label}
                      </Text>
                    </Pressable>;
                  })}
                </View>
              )}
              {cloudUnavailable && (
                <View style={{ gap: 8 }}>
                  <Text style={styles.body}>SET Cloud isn’t available in this build.</Text>
                  <Text style={styles.note}>To pair with your server, open Connect iPhone on your SET dashboard.</Text>
                  <Action label="Use Self-hosted" disabled={busy} onPress={() => choose(configuredHost)} />
                </View>
              )}
              {showPairing && (
                <>
                  {!!remembered.length && <Text accessibilityRole="header" style={styles.title}>Saved workspaces</Text>}
                  {remembered.map((d) => (
                    <Action key={d.device} label={opening === d.device ? 'Opening ' + d.name + '…' : 'Open ' + d.name}
                      primary={remembered.length === 1}
                      disabled={busy} onPress={() => openSaved(d.device)} />
                  ))}
                  {!!remembered.length && <Text style={styles.note}>If the server address or Relay changed, pair again with a new invitation.</Text>}
                  <ConnectPhone key={host} host={host} disabled={busy} accept={(s) => connect(s, 'paired')}
                    pairing={pairing} setPairing={setPairing} hasSaved={!!remembered.length} error={error} fail={setError} />
                  <Action label="Sign in with password" icon="lock" disabled={busy}
                    onPress={() => { setError(''); setPasswordForm(true); }} />
                  <TextAction label={searching ? 'Looking for servers…' : 'Find a server nearby'}
                    icon="magnifyingglass" disabled={busy} onPress={find} />
                  {matches.map((m) => (
                    <Action key={m} label={m === phoneHost ? 'Legacy phone test · ' + m : m}
                      disabled={busy} onPress={() => { choose(m); setPasswordForm(m !== phoneHost); }} />
                  ))}
                </>
              )}
              {testServer ? (
                <View style={{ gap: 8 }}>
                  <Text style={styles.subject}>Legacy test pairing</Text>
                  <Text style={styles.note}>
                    {challenge ? 'Enter the eight digits shown on your PC. The code expires in two minutes.'
                      : 'Show a one-time code on the computer running SET.'}
                  </Text>
                  <TextAction label="Use another server" onPress={() => { setPasswordForm(false); choose(''); }} disabled={busy} />
                  <Action label={busy ? 'Connecting…' : challenge ? 'Show a new code on PC' : 'Show code on PC'}
                    primary={!challenge} onPress={showCode} disabled={busy} />
                </View>
              ) : passwordForm && !cloud && (
                <View style={{ gap: 7 }}>
                  <ServerAddress initial={host} busy={busy} next={() => emailField.current?.focus()}
                    onChange={value => {
                      setHost(value);
                      if (password) passwordField.current?.clear();
                      setPassword('');
                      setError('');
                    }} />
                </View>
              )}
              {(passwordForm || cloud) && !cloudUnavailable && !testServer && (
                <View style={{ gap: 7 }}>
                  <Text style={styles.caption}>Email</Text>
                  <SignInInput ref={emailField} style={styles.field} editable={!busy}
                    accessibilityLabel="Email" autoCapitalize="none" autoComplete="email" autoCorrect={false}
                    keyboardType="email-address" initial={email} returnKeyType="next" submitBehavior="submit"
                    onSubmitEditing={() => passwordField.current?.focus()}
                    onChangeText={(v) => { setEmail(v); setError(''); }} />
                </View>
              )}
              {credentials && (
                <View style={{ gap: 7 }}>
                  <Text style={styles.caption}>{testServer ? 'Pairing code' : 'Password'}</Text>
                  <TextInput ref={passwordField} key={testServer ? 'fixture' : 'password'}
                    style={[styles.field, testServer && { textAlign: 'center', letterSpacing: 5, fontSize: 24,
                      fontVariant: ['tabular-nums'] }]}
                    keyboardType={testServer ? 'number-pad' : 'default'} autoFocus={testServer}
                    maxLength={testServer ? 8 : undefined} autoCapitalize="none"
                    accessibilityLabel={testServer ? 'Pairing code' : 'Password'}
                    secureTextEntry={!testServer} editable={!busy}
                    autoComplete={testServer ? 'off' : 'current-password'}
                    textContentType={testServer ? 'none' : 'password'} value={testServer ? password : undefined} returnKeyType="go"
                    onChangeText={(v) => { setPassword(testServer ? v.replace(/\D/g, '').slice(0, 8) : v); setError(''); }}
                    onSubmitEditing={() => { if (ready) void connect(); }} />
                </View>
              )}
              {!!error && !showPairing && <Notice error>{error}</Notice>}
              {credentials && <Action label={busy ? 'Signing in…' : testServer ? 'Pair and sign in' : 'Sign in'}
                primary disabled={!ready} onPress={() => connect()} />}
              {go && !passwordForm && (
                <TextAction label="Explore demo workspace" disabled={busy} onPress={() => {
                  setError('');
                  setPassword('');
                  setSpaces([demoSpace]);
                  setSpace(demoSpace);
                  setSession({ origin: demoOrigin, token: '' });
                }} />
              )}
            </View>
          </ScrollView>
        </SafeAreaView>
      )}
    </SafeAreaProvider>
  );
}
