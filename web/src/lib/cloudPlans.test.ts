import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CloudSubscription, Space } from '../stores/app';
import { api } from './api';
import { loadCloudPlans, planCapacity, planPrice, workspaceCoverage } from './cloudPlans';

vi.mock('./api', () => ({ api: { get: vi.fn() } }));
afterEach(() => { vi.resetAllMocks(); });

const price = { amount: '12.50', currency: 'USD', interval: 'month', count: 1 };
const team = { ...price, id: 'team', workspaceLimit: 1 } as const;
const multi = { ...price, id: 'multi', workspaceLimit: 7, count: 3, amount: '84.00' } as const;

describe('Cloud pricing', () => {
  it('shows the published total for each plan, preserving the configured interval and workspace limit', async () => {
    vi.mocked(api.get).mockResolvedValueOnce({ plan: price, plans: [team, multi] });
    const [first, second] = await loadCloudPlans();
    expect(planPrice(first)).toBe('USD 12.50 per month');
    expect(planPrice(second)).toBe('USD 84.00 every 3 months');
    expect(planCapacity(second)).toBe('Up to 7 workspaces');
  });

  it('honors an empty catalog and supports older Team servers after a retry', async () => {
    vi.mocked(api.get).mockResolvedValueOnce({ plan: price, plans: [] }).mockResolvedValueOnce({ plan: price });
    expect(await loadCloudPlans()).toEqual([]);
    const plans = await loadCloudPlans();
    expect(plans).toEqual([team]);
    expect(planPrice(plans[0], true)).toBe('USD 12.50 per workspace per month');
  });
});

function workspace(id: string, cloud: Partial<CloudSubscription> = {}, role = 'owner'): Space {
  return {
    id, name: id, icon: '', kind: 'team', role,
    cloud: {
      active: false, status: 'unsubscribed', paidThrough: null, cancelAtPeriodEnd: false,
      canManage: role === 'owner', hasCustomer: false, checkoutEnabled: role === 'owner',
      plan: null, checkoutPlan: null, covered: false, workspaceLimit: 1, used: 1, canLink: role === 'owner', ...cloud,
    },
  };
}

describe('Cloud workspace choices', () => {
  const paid = { active: true, canLink: false, plan: 'multi' as const, workspaceLimit: 3, used: 2 };
  const primary = workspace('primary', paid);
  const ready = workspace('ready');
  const child = { covered: true, canManage: false, canLink: false, billingSpaceId: primary.id };
  const linked = workspace('linked', child);

  it('offers only eligible owned workspaces, from either the primary or a newly created workspace', () => {
    const spaces = [primary, ready, linked, workspace('canceled', { canLink: false }),
      workspace('pending', { checkoutPlan: 'team' }), workspace('viewer', {}, 'viewer'),
      workspace('other', { ...child, billingSpaceId: 'another' }), workspace('full', { ...paid, used: 3 })];
    expect(workspaceCoverage(primary, spaces)).toMatchObject({ eligible: [ready], linked: [linked] });
    expect(workspaceCoverage(ready, spaces).providers).toEqual([primary]);
    expect(workspaceCoverage(linked, spaces).billingSpace).toBe(primary);
  });

  it.each([{ active: false }, { plan: 'team' as const }, { used: 3 }])(
    'allows removal but no additional links after a refresh (%o)', overrides => {
      const changed = workspace(primary.id, { ...paid, ...overrides });
      const spaces = [changed, ready, linked];
      expect(workspaceCoverage(changed, spaces)).toMatchObject({ eligible: [], linked: [linked] });
      expect(workspaceCoverage(ready, spaces).providers).toEqual([]);
    });

  it('keeps billing actions and the paying workspace private without ownership of both', () => {
    const member = workspace(primary.id, { ...paid, canManage: false }, 'viewer');
    const invited = workspace('invited', { ...child, billingSpaceId: undefined }, 'editor');
    const spaces = [member, linked, invited, ready];
    expect(workspaceCoverage(member, spaces)).toMatchObject({ eligible: [], linked: [] });
    expect(workspaceCoverage(ready, spaces).providers).toEqual([]);
    expect(workspaceCoverage(linked, spaces).billingSpace).toBeUndefined();
    expect(workspaceCoverage(invited, [primary, invited]).billingSpace).toBeUndefined();
  });
});
