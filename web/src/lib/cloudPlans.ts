import { api } from './api';
import type { CloudPlanId, Space } from '../stores/app';

type Price = { amount: string; currency: string; interval: string; count: number };
export type CloudPlan = Price & { id: CloudPlanId; workspaceLimit: number };

export async function loadCloudPlans(signal?: AbortSignal) {
  const { plan, plans } = await api.get<{ plan: Price | null; plans?: CloudPlan[] }>('/cloud/plan', signal);
  // Older Cloud servers publish a single Team price.
  return plans ?? (plan ? [{ ...plan, id: 'team' as const, workspaceLimit: 1 }] : []);
}

export const planName = (id: CloudPlanId | 'enterprise') =>
  id === 'enterprise' ? 'Enterprise' : id === 'multi' ? 'Multi-workspace' : 'Team';
export const planCapacity = (plan: CloudPlan) =>
  plan.id === 'multi' ? `Up to ${plan.workspaceLimit} workspaces` : '1 workspace';

export function planPrice({ amount, currency, interval, count }: CloudPlan, perWorkspace = false) {
  const period = count === 1 ? `per ${interval}` : `every ${count} ${interval}s`;
  return `${currency} ${amount}${perWorkspace ? ' per workspace' : ''} ${period}`;
}

export function canAddWorkspace({ role, cloud }: Space) {
  return role === 'owner' && cloud?.canManage && cloud.active && !cloud.covered &&
    cloud.plan === 'multi' && cloud.used < cloud.workspaceLimit;
}

function canJoinPlan({ role, cloud }: Space) {
  return role === 'owner' && cloud?.canLink && !cloud.covered && !cloud.active && !cloud.checkoutPlan;
}

export function workspaceCoverage(current: Space, spaces: Space[]) {
  const others = spaces.filter(s => s.id !== current.id && s.role === 'owner');
  const manages = current.role === 'owner' && current.cloud?.canManage && !current.cloud.covered;
  return {
    billingSpace: current.role === 'owner' && current.cloud?.covered
      ? others.find(s => s.id === current.cloud?.billingSpaceId && s.cloud?.canManage) : undefined,
    providers: canJoinPlan(current) ? others.filter(canAddWorkspace) : [],
    eligible: canAddWorkspace(current) ? others.filter(canJoinPlan) : [],
    linked: manages ? others.filter(s => s.cloud?.covered && s.cloud.billingSpaceId === current.id) : [],
  };
}
