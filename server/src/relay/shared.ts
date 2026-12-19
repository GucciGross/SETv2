import { createHash, createHmac, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { config } from '../config.js';
import { one, q } from '../db.js';
import { hasGrant } from '../spaces/permissions.js';

export const channels = z
  .object({ browser: z.boolean(), mobile: z.boolean(), mcp: z.boolean(), slack: z.boolean() })
  .strict();
export const grants = {
  browser: 'relayBrowser',
  mobile: 'relayMobile',
  mcp: 'relayMcp',
  slack: 'relaySlack',
} as const;
export const hex = z.string().regex(/^[a-f0-9]{64}$/);
export const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export const secret = () => randomBytes(32).toString('hex');
export const connector = (seed: string) =>
  createHmac('sha256', config.jwtSecret)
    .update('SET Cloud Relay v1/' + seed)
    .digest('hex');
export const domain = process.env.SET_RELAY_DOMAIN || '';
export const cloud = process.env.SET_RELAY_CLOUD_URL || '';
export const validDomain =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain) && domain.length <= 218;
export const revoked = new Set<string>();
export const enabled =
  validDomain &&
  /^https:\/\/[a-z0-9.-]+(:\d+)?$/.test(cloud) &&
  URL.canParse(cloud) &&
  new URL(cloud).origin === cloud;
export const origin = (route: string) => 'https://' + route + '.' + domain;
export async function record(space: string, user: string | null, event: string) {
  await q('INSERT INTO relay_events(space_id,user_id,event) VALUES($1,$2,$3)', [space, user, event]);
}
export async function destination(space: string, user: string, kind: 'mobile' | 'slack') {
  if (!enabled) return;
  const link = await one(
    'SELECT route,features FROM relay_settings WHERE space_id=$1 AND domain=$2 AND cloud=$3',
    [space, domain, cloud],
  );
  if (!link?.features[kind] || revoked.has(link.route) || !(await hasGrant(space, user, grants[kind])))
    return;
  if (kind === 'slack' && (!link.features.browser || !(await hasGrant(space, user, 'relayBrowser')))) return;
  return origin(link.route);
}
