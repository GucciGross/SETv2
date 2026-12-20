import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';

// The independent relay must not initialize a workspace database, read SET
// application secrets, or depend on a hosted account.
export const hex = z.string().regex(/^[a-f0-9]{64}$/);
export const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export const secret = () => randomBytes(32).toString('hex');
export const domain = process.env.SET_RELAY_DOMAIN || '';
export const isRelayDomain = (name: string) =>
  name.length <= 218 && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(name);
export const validDomain = isRelayDomain(domain);
export const origin = (route: string) => 'https://' + route + '.' + domain;
