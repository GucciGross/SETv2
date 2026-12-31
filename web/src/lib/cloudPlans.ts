import type { CloudPlanId, Space } from '../stores/app';

export const planName = (id: CloudPlanId | 'enterprise') =>
  id === 'enterprise' ? 'Enterprise' : id === 'multi' ? 'Multi-workspace' : 'Team';

export function canAddWorkspace({ role, cloud }: Space) {
  return role === 'owner' && cloud?.canManage && cloud.active && !cloud.covered &&
    cloud.plan === 'multi' && cloud.used < cloud.workspaceLimit;
}

// Creating a workspace must not lead to a new subscription. Existing
// customers can still use capacity their account already includes.
export function workspaceCreation(current: Space | undefined, spaces: Space[], companyAddress = false, edition?: string) {
  if (current?.role === 'owner' && current.cloud?.active && current.cloud.plan === 'enterprise') return 'enterprise';
  if (companyAddress) return null;
  if (!spaces.length) return edition === 'self-hosted' || edition === 'unconfigured' ? 'local' : null;
  if (!spaces.some(s => s.cloud)) return 'local';
  return spaces.some(canAddWorkspace) ? 'multi' : null;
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
