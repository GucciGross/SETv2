import { useRef, useState } from 'react';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { Alert, Keyboard, Modal, ScrollView, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { dashboardCode, manual, pair, pairingDevice, readQR } from './connect';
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
}: {
  host: string;
  accept: (s: Session) => Promise<void>;
  disabled: boolean;
}) {
  const style = useTheme(),
    [permission, ask] = useCameraPermissions();
  const [scan, show] = useState(false),
    [busy, lock] = useState(false),
    [error, fail] = useState(''),
    [enter, toggle] = useState(false);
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
    lock(true);
    fail('');
    try {
      const session = await call();
      toggle(false);
      await accept(session);
    } catch (e) {
      fail(e instanceof Error && !(e instanceof TypeError) && e.name !== 'AbortError' ? e.message
        : 'Pairing unconfirmed. Check Trusted devices on your dashboard before trying again.');
    } finally {
      lock(false);
    }
  }
  function read(data: string) {
    if (scanned.current) return;
    scanned.current = true;
    show(false);
    try {
      const ticket = readQR(data);
      const address = ticket.remote || ticket.local || new URL(ticket.relay).origin;
      Alert.alert(pairLabel + '?', address + '\nOnly accept an invitation from your own SET dashboard.', [
        { text: 'Cancel' },
        { text: 'Pair', onPress: () => void finish(() => pair(ticket)) },
      ]);
    } catch {
      fail('Open Connect iPhone on your dashboard and scan the new QR code.');
    }
  }
  return (
    <View style={{ gap: 12 }}>
      <Action label={busy ? 'Pairing…' : 'Scan dashboard QR'} primary icon="qrcode.viewfinder"
        disabled={disabled || busy} onPress={start} />
      <Action label="Use dashboard code" icon="keyboard" disabled={disabled || busy}
        onPress={() => { fail(''); toggle(true); }} />
      {!!error && !enter && <Notice error>{error}</Notice>}
      {enter && <CodeEntry host={host} busy={busy || disabled} error={error} clear={() => fail('')}
        cancel={() => { fail(''); toggle(false); }}
        submit={(address, value) => void finish(() => manual(address, value))} />}
      <Modal visible={scan} onRequestClose={() => show(false)}>
        <SafeAreaView style={[style.screen, { padding: 20, gap: 20 }]}>
          <TextAction label="Cancel" onPress={() => show(false)} />
          <Text accessibilityRole="header" style={style.title}>Scan your dashboard</Text>
          <Text style={style.body}>On Home, open Connect iPhone and select Show QR and code.</Text>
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
  const ready = !busy && !!address.trim() && !!digits;
  return <Modal visible presentationStyle="pageSheet" onRequestClose={() => { if (!busy) cancel(); }}>
    <SafeAreaView style={style.screen}>
      <ScrollView automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled"
        contentContainerStyle={[style.column, { paddingVertical: 12, maxWidth: 500, gap: 12 }]}>
        <TextAction label="Cancel" onPress={cancel} disabled={busy} />
        <Text accessibilityRole="header" style={style.heading}>Pair with a code</Text>
        <Text style={style.body}>On your SET dashboard, open Connect iPhone and choose Show QR and code.</Text>
        <ServerAddress initial={address} busy={busy} next={() => codeField.current?.focus()}
          onChange={value => {
            edit(value);
            if (code) codeField.current?.clear();
            setCode('');
            clear();
          }} />
        <Text style={style.caption}>Eight-digit code</Text>
        <TextInput ref={codeField} accessibilityLabel="Eight-digit code" editable={!busy} keyboardType="number-pad"
          autoComplete="off" onChangeText={value => { setCode(value); clear(); }}
          placeholder="0000 0000" placeholderTextColor={style.note.color}
          style={[style.field, { fontVariant: ['tabular-nums'], letterSpacing: 2 }]} />
        <Text style={style.note}>Use only your own dashboard and a trusted HTTPS address. For Relay, scan the QR code.</Text>
        {!!code && !digits && code.trim().length >= 8 && !error &&
          <Notice error>Enter the eight digits shown on your dashboard.</Notice>}
        {!!error && <Notice error>{error}</Notice>}
        <Action label={busy ? 'Pairing…' : pairLabel} primary disabled={!ready}
          onPress={() => submit(address, digits)} />
      </ScrollView>
    </SafeAreaView>
  </Modal>;
}
