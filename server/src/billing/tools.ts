import { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import { config } from '../config.js';
import { isCloud } from '../lib/cloud-access.js';
import { getRole } from '../lib/http.js';
import type { ToolCtx } from '../mcp/tools.js';
import { cachedCloudPlans, connectedSubscription } from './subscriptions.js';

const read = {
  scope: 'mcp:read' as const,
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
};
const empty = z.object({}).strict();
const review = z.object({
  action: z.enum(['subscription', 'portal', 'link', 'unlink']).describe('Which billing decision the owner wants to review in SET'),
}).strict();

async function access(ctx: ToolCtx, ownerOnly = false) {
  if (!isCloud()) throw new Error('Workspace subscriptions are available only in SET Cloud.');
  // Membership may have changed since the MCP request started, including in a batch.
  const role = await getRole(ctx.userId, ctx.spaceId).catch(() => null);
  if (!role || role !== ctx.role) throw new Error('Active workspace membership required.');
  if (ownerOnly && role !== 'owner') throw new Error('Workspace owner access required to review billing.');
  return role;
}

async function current(ctx: ToolCtx, ownerOnly = false) {
  const role = await access(ctx, ownerOnly);
  const cloud = await connectedSubscription(ctx.spaceId, role).catch(() => null);
  if (!cloud?.active) throw new Error('Workspace subscription unavailable.');
  const { active, status, plan, covered, canManage, used, workspaceLimit, paidThrough, cancelAtPeriodEnd } = cloud;
  // A covered workspace's owner may also own its payer. This grant still covers
  // just one workspace, so never return the payer or enumerate linked workspaces.
  return {
    active, status, plan, covered, canManage,
    ...(canManage ? { used, workspaceLimit, remaining: Math.max(0, workspaceLimit - used), paidThrough, cancelAtPeriodEnd } : {}),
  };
}

const steps = {
  subscription: 'Review this workspace’s plan and renewal details in SET.',
  portal: 'Choose Manage subscription in SET to open the billing portal yourself.',
  link: 'Under Workspaces on this plan, choose an eligible workspace you also own and select Add workspace.',
  unlink: 'Under Workspaces on this plan, review the workspace, choose Remove and confirm. Its access will pause.',
};

export const BILLING_TOOLS = !isCloud() ? [] : [
  {
    ...read, name: 'get_cloud_subscription', title: 'Check SET Cloud subscription',
    description: 'Check the connected workspace’s plan and coverage. Owners of the paying workspace also see renewal and workspace counts, including the paying workspace. AI credits are separate.',
    inputSchema: zodToJsonSchema(empty),
    async run(args: unknown, ctx: ToolCtx) {
      if (!empty.safeParse(args).success) throw new Error('This tool takes no arguments.');
      return current(ctx);
    },
  },
  {
    ...read, name: 'list_cloud_plans', title: 'Compare SET Cloud plans',
    description: 'List configured plans and total workspace limits. Prices appear only when recently displayed by SET. Check final pricing in SET before subscribing.',
    inputSchema: zodToJsonSchema(empty),
    async run(args: unknown, ctx: ToolCtx) {
      if (!empty.safeParse(args).success) throw new Error('This tool takes no arguments.');
      await access(ctx);
      return { plans: await cachedCloudPlans() };
    },
  },
  {
    ...read, name: 'review_cloud_billing', title: 'Review billing in SET',
    description: 'For owners, return a link to review the subscription, billing portal or workspace links in SET. No checkout, portal session, charge or change is made. Never supply a workspace ID.',
    inputSchema: zodToJsonSchema(review),
    async run(args: unknown, ctx: ToolCtx) {
      const parsed = review.safeParse(args);
      if (!parsed.success) throw new Error('Choose subscription, portal, link or unlink without additional arguments.');
      const { action } = parsed.data;
      const plan = await current(ctx, true);
      let nextStep = steps[action];
      if (plan.plan === 'enterprise') nextStep = 'Enterprise usage is invoiced separately. No checkout or prepaid credits are needed.';
      else if (plan.covered) nextStep = 'Review coverage in SET. Billing belongs to the paying workspace.';
      else if (action === 'link' && !plan.remaining) nextStep = 'Adding a workspace requires a free place on a Multi-workspace plan.';
      else if (action === 'unlink' && plan.used === 1) nextStep = 'There are no linked workspaces to remove.';
      const origin = new URL(config.appUrl).origin;
      return { action, reviewUrl: origin + '/app/space/' + ctx.spaceId + '/settings?tab=billing', nextStep, changed: false };
    },
  },
];
