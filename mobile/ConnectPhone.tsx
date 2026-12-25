import { useRef, useState } from 'react';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { Alert, Modal, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { dashboardCode, manual, pair, readQR } from './connect';
import { useTheme, type Session } from './session';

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
      Alert.alert('Pair this iPhone?', address + '\nOnly accept an invitation from your own SET dashboard.', [
        { text: 'Cancel' },
        { text: 'Pair', onPress: () => void finish(() => pair(ticket)) },
      ]);
    } catch {
      fail('Open Connect iPhone on your dashboard and scan the new QR code.');
    }
  }
  return (
    <View style={{ gap: 6 }}>
      <Pressable
        accessibilityRole="button"
        disabled={disabled || busy}
        onPress={start}
        style={[style.field, { alignItems: 'center' }]}
      >
        <Text style={[style.action, { paddingVertical: 0 }]}>{busy ? 'Pairing…' : 'Scan dashboard QR'}</Text>
      </Pressable>
      <Pressable accessibilityRole="button" disabled={disabled || busy}
        onPress={() => { fail(''); toggle(true); }}>
        <Text style={style.action}>Use dashboard code</Text>
      </Pressable>
      {!!error && !enter && <Text accessibilityRole="alert" style={style.note}>{error}</Text>}
      {enter && <CodeEntry host={host} busy={busy || disabled} error={error} clear={() => fail('')}
        cancel={() => { fail(''); toggle(false); }}
        submit={(address, value) => void finish(() => manual(address, value))} />}
      <Modal visible={scan} onRequestClose={() => show(false)}>
        <SafeAreaView style={[style.screen, { padding: 20, gap: 20 }]}>
          <Pressable accessibilityRole="button" onPress={() => show(false)}>
            <Text style={style.action}>Cancel</Text>
          </Pressable>
          <Text style={style.title}>Scan your dashboard</Text>
          <Text style={style.body}>On Home, open Connect iPhone and select Show QR and code.</Text>
          {scan && (
            <CameraView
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
  const digits = dashboardCode(code);
  const ready = !busy && !!address.trim() && !!digits;
  return <Modal visible presentationStyle="pageSheet" onRequestClose={() => { if (!busy) cancel(); }}>
    <SafeAreaView style={style.screen}>
      <ScrollView automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: 20, gap: 14 }}>
        <Pressable accessibilityRole="button" onPress={cancel} disabled={busy}>
          <Text style={style.action}>Cancel</Text>
        </Pressable>
        <Text accessibilityRole="header" style={style.title}>Pair with a code</Text>
        <Text style={style.body}>On your SET dashboard, open Connect iPhone and choose Show QR and code.</Text>
        <Text style={style.note}>Use your own dashboard and a trusted HTTPS address. Relay pairing needs the QR code.</Text>
        <Text style={style.body}>Server address</Text>
        <TextInput accessibilityLabel="Server address" value={address} editable={!busy} keyboardType="url"
          autoComplete="off" autoCapitalize="none" autoCorrect={false} placeholder="https://set.example.org"
          onChangeText={value => { edit(value); setCode(''); clear(); }} style={style.field} />
        <Text style={style.body}>Eight-digit code</Text>
        <TextInput accessibilityLabel="Eight-digit code" value={code} editable={!busy} keyboardType="number-pad"
          autoComplete="off" onChangeText={value => { setCode(value); clear(); }}
          placeholder="0000 0000" style={[style.field, { fontVariant: ['tabular-nums'] }]} />
        {!!code && !digits && code.trim().length >= 8 && !error &&
          <Text accessibilityRole="alert" style={style.note}>Enter the eight digits shown on your dashboard.</Text>}
        {!!error && <Text accessibilityRole="alert" style={style.note}>{error}</Text>}
        <Pressable accessibilityRole="button" accessibilityState={{ disabled: !ready, busy }}
          disabled={!ready} onPress={() => submit(address, digits)}
          style={[style.field, { alignItems: 'center', opacity: ready || busy ? 1 : 0.55 }]}>
          <Text style={[style.action, { paddingVertical: 0 }]}>{busy ? 'Pairing…' : 'Pair this iPhone'}</Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  </Modal>;
}
