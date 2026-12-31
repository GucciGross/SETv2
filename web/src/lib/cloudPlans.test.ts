import { describe, expect, it } from 'vitest';
import type { CloudSubscription, Space } from '../stores/app';
import { workspaceCoverage, workspaceCreation } from './cloudPlans';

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

  it('waits for a local edition before offering a first workspace', () => {
    expect(workspaceCreation(undefined, [])).toBeNull();
    expect(workspaceCreation(undefined, [], false, 'cloud')).toBeNull();
    expect(workspaceCreation(undefined, [], false, 'self-hosted')).toBe('local');
    expect(workspaceCreation(undefined, [], false, 'unconfigured')).toBe('local');
  });

  it('keeps local creation and existing entitlements, even if a stale server advertises checkout', () => {
    const local = { ...ready, cloud: undefined };
    expect(workspaceCreation(local, [local])).toBe('local');
    expect(workspaceCreation(ready, [ready])).toBeNull();
    expect(workspaceCreation(linked, [primary, linked])).toBe('multi');
    expect(workspaceCreation(linked, [workspace('full', { ...paid, used: 3 }), linked])).toBeNull();
    expect(workspaceCreation(linked, [workspace('viewer', paid, 'viewer'), linked])).toBeNull();
    expect(workspaceCreation(linked, [workspace('past-due', { ...paid, active: false }), linked])).toBeNull();
  });

  it('only lets an active enterprise owner create workspaces on a company address', () => {
    const sponsor = workspace('company', { active: true, plan: 'enterprise' });
    expect(workspaceCreation(sponsor, [sponsor], true)).toBe('enterprise');
    expect(workspaceCreation({ ...sponsor, role: 'viewer' }, [primary], true)).toBeNull();
    expect(workspaceCreation(workspace('paused', { plan: 'enterprise' }), [primary], true)).toBeNull();
  });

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
