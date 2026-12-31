export type PlanId = 'team' | 'multi';
export type CloudPlan = { id: PlanId; priceId: string; workspaceLimit: number };

// Existing accounts still need their plan IDs for signed event reconciliation.
// No environment setting, configured price or saved checkout reopens enrollment.
export const hostedEnrollmentOpen = false;

const stripePriceId = /^price_[a-zA-Z0-9]+$/;

export function cloudPlans(env: Record<string, string | undefined> = process.env): CloudPlan[] {
  if (env.SET_DEPLOYMENT_MODE && env.SET_DEPLOYMENT_MODE !== 'cloud') return [];
  const team = env.SET_CLOUD_PRICE_ID;
  const multi = env.SET_CLOUD_MULTI_PRICE_ID;
  const rawLimit = env.SET_CLOUD_MULTI_WORKSPACE_LIMIT || '5';
  const workspaceLimit = Number(rawLimit);
  if (!/^\d+$/.test(rawLimit) || !Number.isSafeInteger(workspaceLimit) || workspaceLimit < 2) {
    throw new Error('SET_CLOUD_MULTI_WORKSPACE_LIMIT must be a safe integer of at least 2 including the primary workspace');
  }
  if (multi && (!team || !stripePriceId.test(multi) || multi === team)) {
    throw new Error('SET_CLOUD_MULTI_PRICE_ID requires a distinct Stripe price alongside SET_CLOUD_PRICE_ID');
  }
  if (!team) return [];
  if (!stripePriceId.test(team)) throw new Error('SET_CLOUD_PRICE_ID must be a Stripe price ID');
  const plans: CloudPlan[] = [{ id: 'team', priceId: team, workspaceLimit: 1 }];
  if (multi) plans.push({ id: 'multi', priceId: multi, workspaceLimit });
  return plans;
}
