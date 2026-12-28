import { one } from '../db.js';

// Billing status belongs to the deployment, independent of credit balances,
// workspace settings and credentials presented by a client.
export const isCloud = () => process.env.SET_DEPLOYMENT_MODE === 'cloud';

export async function invoiced(spaceId: string) {
  return isCloud() && !!(await one('SELECT 1 FROM cloud_subscriptions WHERE space_id=$1 AND enterprise_id IS NOT NULL', [spaceId]));
}

// For joins, background tasks and capability URLs that have no interactive
// member. Accept only server-defined column references, never request data.
type SpaceColumn = 'space_id' | 's.id' | 'p.space_id' | 'a.space_id' | 'm.space_id' | 'n.space_id';
export function activeSpaceSql(column: SpaceColumn): string {
  return isCloud() ? `${column} IN (SELECT space_id FROM public.cloud_active_spaces)` : 'TRUE';
}

export async function spaceActive(spaceId: string): Promise<boolean> {
  return !isCloud() || !!(await one('SELECT 1 FROM public.cloud_active_spaces WHERE space_id = $1', [spaceId]));
}
