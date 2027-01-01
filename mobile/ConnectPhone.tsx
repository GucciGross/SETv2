import { useRef, useState } from 'react';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { Alert, Keyboard, Modal, ScrollView, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { dashboardCode, manual, pair, pairingDevice, readQR, ServerCheckError } from './connect';
import { connectionProblem, invitationSummary } from './connectionHelp';
import { serverOrigin } from './servers';
import { useTheme, type Session } from './session';
import { Action, Notice, TextAction } from './ui';

const pairLabel = 'Pair this ' + pairingDevice;

// JS needs the latest entry to validate the form, but echoing it back
// into iOS can replace the next keystroke. Seed saved identifiers once.
export function SignInInput({ initial, ...props }: {
  initial: string;
} & Omit<React.ComponentPropsWithRef<typeof TextInput>, 'value' | 'defaultValue'>) {
  const [start] = useState(initial);
  return <TextInput {...props} defaultValue={start} />;
}

export function ServerAddress({ initial, busy, next, onChange }: {
  initial: string;
  busy: boolean;
  next: () => void;
  onChange: (value: string) => void;
}) {
  const style = useTheme();
  return <>
    <Text style={style.caption}>Server address</Text>
    <SignInInput accessibilityLabel="Server address" initial={initial} editable={!busy} keyboardType="url"
      autoComplete="off" autoCapitalize="none" autoCorrect={false} placeholder="https://set.example.org"
      placeholderTextColor={style.note.color} returnKeyType="next" submitBehavior="submit"
      onSubmitEditing={next} onChangeText={onChange} style={style.field} />
  </>;
}

export function ConnectPhone({
  host,
  accept,
  disabled,
  pairing,
  setPairing,
  hasSaved,
  error,
  fail,
}: {
  host: string;
  accept: (s: Session) => Promise<void>;
  disabled: boolean;
  pairing: boolean;
  setPairing: (value: boolean) => void;
  hasSaved: boolean;
  error: string;
  fail: (message: string) => void;
}) {
  const style = useTheme(),
    [permission, ask] = useCameraPermissions();
  const [scan, show] = useState(false), [enter, toggle] = useState(false);
  const scanned = useRef(false);
  async function start() {
    fail('');
    try {
      if (!permission?.granted && !(await ask()).granted) {
        fail('Allow camera access in Settings or use a dashboard code over HTTPS.');
        return;
      }
    } catch {
      fail('Camera unavailable. Use a dashboard code over HTTPS.');
      return;
    }
    scanned.current = false;
    show(true);
  }
  async function finish(call: () => Promise<Session>) {
    Keyboard.dismiss();
    setPairing(true);
    fail('');
    try {
      const session = await call();
      toggle(false);
      await accept(session);
    } catch (e) {
      fail(e instanceof ServerCheckError ? e.message : connectionProblem(e, 'pair'));
    } finally {
      setPairing(false);
    }
  }
  function read(data: string) {
    if (scanned.current) return;
    scanned.current = true;
    show(false);
    try {
      const ticket = readQR(data);
      Alert.alert(pairLabel + '?', invitationSummary(ticket) + '\n\nOnly accept an invitation from your own SET dashboard.', [
        { text: 'Cancel' },
        { text: 'Pair', onPress: () => void finish(() => pair(ticket)) },
      ]);
    } catch {
      fail('SET couldn’t read this QR code. Open Connect iPhone on your dashboard and scan a fresh invitation.');
    }
  }
  return (
    <View style={{ gap: 10 }}>
      {!!error && !enter && <Notice error>{error}</Notice>}
      {hasSaved && <Text accessibilityRole="header" style={style.title}>Pair with an invitation</Text>}
      <Text style={style.body}>Sign in to your local SET server in a browser. Open Home → Connect iPhone.</Text>
      <Text style={style.note}>Keep the server running. Scan for local access, direct HTTPS or Relay when available.</Text>
      <Action label={pairing ? 'Pairing…' : 'Scan dashboard QR'} primary={!hasSaved} icon="qrcode.viewfinder"
        disabled={disabled} onPress={start} />
      <Action label="Use dashboard code" icon="keyboard" disabled={disabled}
        onPress={() => { fail(''); toggle(true); }} />
      <Text style={style.note}>A code needs a trusted direct HTTPS address.</Text>
      {enter && <CodeEntry host={host} busy={disabled} error={error} clear={() => fail('')}
        cancel={() => { fail(''); toggle(false); }}
        submit={(address, value) => void finish(() => manual(address, value))} />}
      <Modal visible={scan} onRequestClose={() => show(false)}>
        <SafeAreaView style={[style.screen, { padding: 20, gap: 20 }]}>
          <TextAction label="Cancel" onPress={() => show(false)} />
          <Text accessibilityRole="header" style={style.title}>Scan your dashboard</Text>
          <Text style={style.body}>Choose Show QR and code in Connect iPhone. For local access, join the server’s network or VPN.</Text>
          {scan && (
            <CameraView
              onMountError={() => { show(false); fail('Camera unavailable. Use a dashboard code over HTTPS.'); }}
              style={{ flex: 1 }}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
              onBarcodeScanned={(e) => read(e.data)}
            />
          )}
        </SafeAreaView>
      </Modal>
    </View>
  );
}

function CodeEntry({ host, busy, error, clear, cancel, submit }: {
  host: string;
  busy: boolean;
  error: string;
  clear: () => void;
  cancel: () => void;
  submit: (host: string, code: string) => void;
}) {
  const style = useTheme();
  const [address, edit] = useState(() => /^https:\/\//i.test(host.trim()) ? host.trim() : '');
  const [code, setCode] = useState('');
  const codeField = useRef<React.ComponentRef<typeof TextInput>>(null);
  const digits = dashboardCode(code);
  let https = false;
  try {
    https = serverOrigin(address, false).startsWith('https://');
  } catch {
    // Keep the native field editable while the user types the address.
  }
  const ready = !busy && https && !!digits;
  return <Modal visible presentationStyle="pageSheet" onRequestClose={() => { if (!busy) cancel(); }}>
    <SafeAreaView style={style.screen}>
      <ScrollView automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled"
        contentContainerStyle={[style.column, { paddingVertical: 12, maxWidth: 500, gap: 12 }]}>
        <TextAction label="Cancel" onPress={cancel} disabled={busy} />
        <Text accessibilityRole="header" style={style.heading}>Pair with a code</Text>
        <Text style={style.body}>Create an invitation in Connect iPhone on your own SET dashboard. For Relay, scan the QR code instead.</Text>
        <ServerAddress initial={address} busy={busy} next={() => codeField.current?.focus()}
          onChange={value => {
            edit(value);
            if (code) codeField.current?.clear();
            setCode('');
            clear();
          }} />
        {!!code && !https && <Notice error>Enter the trusted HTTPS server address without a path or sign-in details.</Notice>}
        <Text style={style.caption}>Eight-digit code</Text>
        <TextInput ref={codeField} accessibilityLabel="Eight-digit code" editable={!busy} keyboardType="number-pad"
          autoComplete="off" onChangeText={value => { setCode(value); clear(); }}
          placeholder="0000 0000" placeholderTextColor={style.note.color}
          style={[style.field, { fontVariant: ['tabular-nums'], letterSpacing: 2 }]} />
        <Text style={style.note}>The code works once and expires after two minutes.</Text>
        {!!code && !digits && code.trim().length >= 8 && !error &&
          <Notice error>Enter the eight digits shown on your dashboard.</Notice>}
        {!!error && <Notice error>{error}</Notice>}
        <Action label={busy ? 'Pairing…' : pairLabel} primary disabled={!ready}
          onPress={() => submit(address, digits)} />
      </ScrollView>
    </SafeAreaView>
  </Modal>;
}
