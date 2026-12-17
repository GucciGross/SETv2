import { AESEncryptionKey, AESSealedData, aesDecryptAsync, aesEncryptAsync, randomUUID } from 'expo-crypto';
import { phoneHost } from './servers';
const bytes = (s: string) => new TextEncoder().encode(s);
export async function paired(
  origin: string,
  code: string,
  path: string,
  method: string,
  body: unknown,
  signal: AbortSignal,
) {
  if (!__DEV__ || !phoneHost || origin !== phoneHost || !/^([a-f0-9]{32})$/i.test(code))
    throw Error('Request a new code from your PC.');
  const key = await AESEncryptionKey.import(code, 'hex');
  const id = randomUUID();
  const box = await aesEncryptAsync(
    bytes(JSON.stringify({ id, time: Date.now(), path, method, body })),
    key,
    { additionalData: bytes('request') },
  );
  const r = await fetch(origin + '/paired', {
    method: 'POST',
    redirect: 'error',
    credentials: 'omit',
    body: await box.combined('base64'),
    signal,
  });
  if (!r.ok) throw Error('Pairing failed. Check the code and the clock on both devices.');
  const response = AESSealedData.fromCombined(await r.text(), { ivLength: 12, tagLength: 16 });
  const { status, data } = JSON.parse(
    new TextDecoder().decode(
      await aesDecryptAsync(response, key, { additionalData: bytes('response:' + id) }),
    ),
  );
  if (status >= 400)
    throw Object.assign(Error(data?.error || 'SET could not complete this request.'), { status });
  return data;
}
