import Constants from 'expo-constants';
import * as Crypto from 'expo-crypto';
import * as Device from 'expo-device';
import * as Secure from 'expo-secure-store';
import { Platform } from 'react-native';
import { request, type Session } from './session';

async function deviceKey(s: Session) {
  return 'set.push.' + await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, s.origin + '|' + s.userId);
}

const projectId = Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId;
export type PushState = 'unavailable' | 'on' | 'off' | 'unconfirmed';

export async function pushState(s: Session): Promise<PushState> {
  if (s.connection) return 'unavailable';
  const saved = await Secure.getItemAsync(await deviceKey(s));
  if (saved) return saved.startsWith('?') ? 'unconfirmed' : 'on';
  return projectId && (Platform.OS === 'ios' || Device.isDevice) ? 'off' : 'unavailable';
}

export async function enable(s: Session) {
  if (await pushState(s) !== 'off') throw Error('Notifications unavailable.');
  if ((await request(s, '/meta')).mobilePush === false) return 'disabled';
  const notifications = await import('expo-notifications');
  if (!(await notifications.requestPermissionsAsync()).granted) return 'denied';
  const { data: token } = await notifications.getExpoPushTokenAsync({ projectId });
  const key = await deviceKey(s);
  const options = { keychainAccessible: Secure.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
  // A lost response can still leave a server registration. Persist a
  // revocable token first. Confirmed tokens keep their original format.
  await Secure.setItemAsync(key, '?' + token, options);
  try {
    await request(s, '/mobile/device', { token, enable: true });
  } catch (e) {
    if ((e as { status?: number }).status !== 409) throw e;
    await Secure.deleteItemAsync(key);
    return 'disabled';
  }
  await Secure.setItemAsync(key, token, options);
  return 'enabled';
}

export async function disable(s: Session) {
  if (s.connection) return;
  const key = await deviceKey(s);
  const saved = await Secure.getItemAsync(key);
  if (saved) {
    await request(s, '/mobile/device', { token: saved.replace(/^\?/, ''), enable: false });
    await Secure.deleteItemAsync(key);
  }
}
