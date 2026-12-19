import { lookup } from 'node:dns';
import { isIP, type LookupFunction } from 'node:net';
import ipaddr from 'ipaddr.js';
import { Agent } from 'undici';

export function normalizeBaseUrl(value: string) {
  return value.trim().replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
}

function publicAddress(address: string) {
  const ip = ipaddr.parse(address);
  return ip.range() === 'unicast' && (ip.kind() === 'ipv4' || (ip.toByteArray()[0] & 0xe0) === 0x20);
}

export function allowedEndpoint(value: string, cloud: boolean, gateway?: string) {
  try {
    const url = new URL(value);
    if (url.username || url.password || url.search || url.hash || !['http:', 'https:'].includes(url.protocol)) return false;
    if (!cloud) return true;
    const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
    if (url.protocol !== 'https:' || (gateway && url.origin === new URL(gateway).origin)) return false;
    // Literal addresses bypass the socket's DNS lookup.
    if (isIP(host)) return publicAddress(host);
    return host.includes('.') && !host.endsWith('.localhost') && !host.endsWith('.local');
  } catch {
    return false;
  }
}

// Check the addresses used by the socket itself on every connection. A URL
// preflight alone would allow DNS to change between a test and a later call.
export const publicLookup: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error || !addresses.length || !addresses.every(a => publicAddress(a.address))) {
      callback(error ?? new Error('Public provider address required'), '', 0);
      return;
    }
    if (options.all) callback(null, addresses);
    else callback(null, addresses[0].address, addresses[0].family);
  });
};

export const publicProviderAgent = new Agent({ connect: { lookup: publicLookup } });
