import { go } from './demo';

import Constants from 'expo-constants';
const lan = Constants.expoConfig?.hostUri?.split(':')[0] || '';
export const phoneHost =
  __DEV__ && go && /^192\.168\.\d{1,3}\.\d{1,3}$/.test(lan) ? 'http://' + lan + ':47962' : '';
function configuredCloud(raw?: string) {
  if (!raw) return '';
  try {
    return httpsOrigin(raw);
  } catch {
    return '';
  }
}
export const cloudHost = configuredCloud(process.env.EXPO_PUBLIC_SET_CLOUD_URL);
export const configuredHost = process.env.EXPO_PUBLIC_SET_SERVER_URL?.trim() || '';
function httpsOrigin(raw: string, allowFixture = false) {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw Error('Enter a server address starting with https://.');
  }
  const test = allowFixture && phoneHost && url.origin === phoneHost;
  if (
    (!test && url.protocol !== 'https:') ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  )
    throw Error('Enter the HTTPS address without a path or credentials.');
  return url.origin;
}
export function serverOrigin(raw: string, cloud: boolean) {
  if (!cloud) return httpsOrigin(raw, true);
  if (!cloudHost || httpsOrigin(raw) !== cloudHost)
    throw Error('SET Cloud is unavailable in this build.');
  return cloudHost;
}
export async function checkServer(raw: string, cloud: boolean) {
  const origin = serverOrigin(raw, cloud);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(origin + '/api/meta', {
      credentials: 'omit',
      redirect: 'error',
      signal: controller.signal,
    });
    if (!res.ok || !res.headers.get('content-type')?.includes('application/json')) throw Error();
    const info = await res.json();
    if (
      typeof info.version !== 'string' ||
      typeof info.registrationOpen !== 'boolean' ||
      !['cloud', 'self-hosted', 'unconfigured'].includes(info.deployment?.edition)
    )
      throw Error();
    if (origin === phoneHost && info.phoneFixture !== true) throw Error();
    if ((info.deployment.edition === 'cloud') !== cloud)
      throw new RangeError(cloud ? 'This is a self-hosted server.' : 'Choose SET Cloud for this server.');
    return origin;
  } catch (e) {
    if (e instanceof RangeError) throw e;
    if (cloud) throw Error('Could not reach SET Cloud. Check your connection and try again.');
    throw Error('Could not verify SET. Check the address, network and certificate.');
  } finally {
    clearTimeout(timer);
  }
}
export async function discover(nearby:string[]=[]) {
  const hosts = [...new Set([phoneHost, configuredHost, 'https://set.local',...nearby.filter(v=>/^https:\/\/[a-z0-9.-]+\.local(:[0-9]+)?$/i.test(v)).slice(0,10)].filter(Boolean))];
  const results = await Promise.allSettled(hosts.map((host) => checkServer(host, false)));
  return results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
}
