import { getRandomBytes } from 'expo-crypto';
import nacl from 'tweetnacl';
import { phoneHost } from './servers';
const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
function unhex(value: string, size: number) {
  if (typeof value !== 'string' || value.length !== size * 2 || !/^[a-f0-9]+$/.test(value))
    throw Error('Invalid pairing response.');
  return Uint8Array.from(value.match(/../g)!, (s) => parseInt(s, 16));
}
async function send(path: string, body: unknown) {
  if (!__DEV__ || !phoneHost) throw Error('Phone test unavailable.');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(phoneHost + '/pair/' + path, {
      method: 'POST',
      credentials: 'omit',
      redirect: 'error',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (response.status === 429) throw Error('Wait ten seconds before requesting another code.');
    if (response.status === 410) throw Error('This code expired. Request a new one.');
    if (response.status === 403) throw Error('Check the eight digits on your PC and try again.');
    if (!response.ok) throw Error('Could not pair. Check the PC server.');
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}
export async function requestCode() {
  const phone = nacl.box.keyPair.fromSecretKey(getRandomBytes(32));
  const result = await send('start', { publicKey: hex(phone.publicKey) });
  const server = unhex(result.publicKey, 32);
  return async (pin: string) => {
    if (!/^\d{8}$/.test(pin)) throw Error('Enter all eight digits.');
    const nonce = getRandomBytes(24);
    const proof = nacl.box(new TextEncoder().encode(pin), nonce, server, phone.secretKey);
    const reply = await send('finish', { id: result.id, nonce: hex(nonce), proof: hex(proof) });
    const key = nacl.box.open(unhex(reply.box, 32), unhex(reply.nonce, 24), server, phone.secretKey);
    if (!key) throw Error('Could not verify the PC. Request another code.');
    return hex(key);
  };
}
