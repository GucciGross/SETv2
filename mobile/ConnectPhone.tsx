import { useRef, useState } from 'react';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { Alert, Modal, Pressable, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { manual, pair, readQR } from './connect';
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
    [code, setCode] = useState(''),
    [enter, toggle] = useState(false);
  const scanned = useRef(false);
  async function start() {
    fail('');
    if (!permission?.granted && !(await ask()).granted) {
      fail('Allow camera access in Settings or use the eight-digit code.');
      return;
    }
    scanned.current = false;
    show(true);
  }
  async function finish(call: () => Promise<Session>) {
    lock(true);
    fail('');
    try {
      await accept(await call());
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Pairing failed.');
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
      fail('Scan the SET Connect code on your dashboard.');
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
      {host.startsWith('https://') && (
        <Pressable disabled={disabled || busy} onPress={() => toggle(!enter)}>
          <Text style={[style.action, { paddingVertical: 6 }]}>
            {enter ? 'Hide code entry' : 'Use dashboard code'}
          </Text>
        </Pressable>
      )}
      {enter && host.startsWith('https://') && (
        <View>
          <TextInput
            value={code}
            onChangeText={(s) => setCode(s.replace(/\D/g, '').slice(0, 8))}
            autoComplete="off"
            keyboardType="number-pad"
            maxLength={8}
            placeholder="Eight-digit code"
            style={style.field}
          />
          <Pressable
            disabled={disabled || busy || code.length !== 8}
            onPress={() => void finish(() => manual(host, code))}
          >
            <Text style={style.action}>Pair this iPhone</Text>
          </Pressable>
        </View>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={style.note}>
          {error}
        </Text>
      )}
      <Modal visible={scan} onRequestClose={() => show(false)}>
        <SafeAreaView style={[style.screen, { padding: 20, gap: 20 }]}>
          <Pressable onPress={() => show(false)}>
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
