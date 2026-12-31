import RemoteAccess from './RemoteAccess';
import { useEffect, useRef, useState } from 'react';
import { ArrowRight, ArrowUpRight, LogOut, RefreshCw } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import { canAddWorkspace, loadCloudPlans, planCapacity, planName, planPrice, workspaceCoverage, type CloudPlan } from '../lib/cloudPlans';
import { useApp, type CloudPlanId, type CloudSubscription, type Space } from '../stores/app';
import { AuthFrame } from '../views/PublicEntry';
import { confirmDialog, ConfirmHost } from './Confirm';
import AccountSecurity from './AccountSecurity';
import './cloudSubscription.css';

type Props = { space: Space; cloud: CloudSubscription };
type Action = 'checkout' | 'portal' | 'change' | 'link' | 'unlink';

// One field guide for Team, a small collection for Multi-workspace.
function PlanMark({ plan }: { plan: NonNullable<CloudSubscription['plan']> }) {
  return <svg className="cloud-plan-mark" viewBox="0 0 48 48" width="48" height="48" aria-hidden="true">
    {plan === 'multi' && <>
      <rect x="2" y="3" width="28" height="36" rx="3" fill="currentColor" />
      <rect x="8" y="6" width="29" height="36" rx="3" fill="rgb(var(--set-bg))" stroke="currentColor" strokeWidth="2" />
    </>}
    <g transform={plan === 'multi' ? 'translate(14 9)' : 'translate(8 6)'}>
      <rect width="32" height="36" rx="3" fill="rgb(var(--set-accent))" />
      <path d="M5 0v36" stroke="rgb(var(--set-on-accent))" strokeOpacity=".55" strokeWidth="1.4" />
      <path d="M11 10l6 2.5V21l-6-2.5zm8 2.5 6-2.5v2l-6 2.5zm0 3.3 6-2.5v2l-6 2.5zm0 3.3 6-2.5v2l-6 2.5z" fill="rgb(var(--set-on-accent))" />
    </g>
  </svg>;
}

export function CloudPlanDetails({ plan, publicPage = false }: { plan: CloudPlan; publicPage?: boolean }) {
  const Frame = publicPage ? 'div' : 'span';
  const Name = publicPage ? 'h2' : 'span';
  return <Frame className="cloud-plan-details">
    <PlanMark plan={plan.id} />
    <Frame className="min-w-0">
      <Name className="cloud-plan-name">{planName(plan.id)}</Name>
      <span className="block text-sm text-set-dim">{planCapacity(plan)}</span>
    </Frame>
    <span className="cloud-plan-price">{planPrice(plan)}</span>
  </Frame>;
}

export function useCloudPlans(enabled = true) {
  const [plans, setPlans] = useState<CloudPlan[] | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setPlans(null);
    loadCloudPlans(controller.signal).then(result => {
      if (!controller.signal.aborted) setPlans(result);
    }).catch(() => {
      if (!controller.signal.aborted) setPlans([]);
    });
    return () => controller.abort();
  }, [enabled, attempt]);
  return { plans, retry: () => setAttempt(n => n + 1) };
}

function CheckoutPlans({ pending, busy, action, onReview, onChange }: {
  pending: CloudPlanId | null; busy: boolean; action: Action | null;
  onReview: (plan: CloudPlanId) => void; onChange: (plan: CloudPlanId) => void;
}) {
  const { plans, retry } = useCloudPlans();
  const [choice, setChoice] = useState<CloudPlanId | null>(null);
  if (!plans) return <p role="status" className="text-set-dim">Loading plans…</p>;
  if (!plans.length && !pending) return <div>
    <p role="alert">Couldn’t load subscription prices.</p>
    <button className="set-btn mt-2 min-h-11" onClick={retry}>Retry prices</button>
  </div>;

  // An open Checkout belongs to one specific plan, even after a canceled return.
  const selected = pending ?? choice ?? plans[0].id;
  const price = plans.find(plan => plan.id === selected);
  return <div className="cloud-checkout">
    {pending || plans.length === 1 ? <div className="border-y border-set-border py-4">
      {pending ? <>
        <p className="font-semibold">{planName(selected)} checkout</p>
        {price && <p className="mt-1 text-set-dim">{planCapacity(price)} · {planPrice(price)}</p>}
      </> : price && <CloudPlanDetails plan={price} />}
      {pending && plans.some(plan => plan.id !== pending) && <div className="flex flex-wrap items-center gap-x-2">
        <button className="min-h-11 font-medium underline underline-offset-4" disabled={busy} onClick={() => onChange(pending)}>
          {action === 'change' ? 'Closing checkout…' : 'Change plan'}
        </button>
        <span className="text-xs text-set-dim">This closes the current checkout.</span>
      </div>}
    </div> : <fieldset disabled={busy} className="min-w-0">
      <legend className="mb-2 text-base font-semibold">Choose a plan</legend>
      {plans.map(plan => <label key={plan.id} className="cloud-plan-choice">
        <input type="radio" name="cloud-plan" value={plan.id} checked={selected === plan.id}
          onChange={() => setChoice(plan.id)} className="size-4 shrink-0 accent-set-accent" />
        <CloudPlanDetails plan={plan} />
      </label>)}
    </fieldset>}
    <p className="my-4 text-pretty text-set-dim">Review the price and recurring terms on Stripe before you pay.</p>
    <button className="set-btn-primary inline-flex min-h-12 w-full items-center justify-center gap-2"
      disabled={busy} onClick={() => onReview(selected)}>
      {action === 'checkout' ? 'Opening Stripe…' : 'Review subscription on Stripe'} <ArrowUpRight size={16} aria-hidden />
    </button>
  </div>;
}

function PlanWorkspaces({ space, cloud, linked, eligible, busy, adding, onAdd, onRemove }: Props & {
  linked: Space[]; eligible: Space[]; busy: boolean; adding: boolean; onAdd: (target: Space) => void; onRemove: (target: Space) => void;
}) {
  const [selection, setSelection] = useState('');
  const target = eligible.find(s => s.id === selection);
  const remaining = cloud.workspaceLimit - cloud.used;
  return <section className="cloud-coverage">
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
      <h4 className="text-lg font-semibold tracking-tight">Workspaces on this plan</h4>
      {cloud.plan === 'multi' && <span className="cloud-capacity">
        {cloud.workspaceLimit <= 10 && <span className="cloud-places" aria-hidden>
          {Array.from({ length: cloud.workspaceLimit }, (_, i) =>
            <span key={i} className={i < cloud.used ? 'bg-set-accent' : 'bg-set-border'} />)}
        </span>}
        <span>{cloud.used} of {cloud.workspaceLimit} workspaces</span>
      </span>}
    </div>
    <ul className="cloud-workspaces">
      <li>
        <strong className="font-semibold">{space.name}</strong>
        <span className="text-sm text-set-dim">Primary workspace · Billing managed here</span>
      </li>
      {linked.map(other => <li key={other.id}>
        <span className="min-w-0">{other.name}
          {!other.cloud?.active && <span className="ml-2 text-sm text-set-dim">Paused</span>}
        </span>
        <button className="cloud-remove set-btn-ghost" aria-label={`Remove ${other.name}`}
          disabled={busy} onClick={() => onRemove(other)}>Remove</button>
      </li>)}
    </ul>
    {cloud.used > linked.length + 1 && <p className="text-set-dim">Only workspaces you own are listed.</p>}
    {canAddWorkspace(space) ? <>
      {eligible.length ? <div className="cloud-add">
        <label className="min-w-0 font-semibold">
          Workspace to add
          <select className="set-input mt-2 min-h-11 w-full truncate text-base font-normal"
            value={target?.id ?? ''} onChange={e => setSelection(e.target.value)} disabled={busy}>
            <option value="">Choose a workspace</option>
            {eligible.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <button className={`${target ? 'set-btn-primary' : 'set-btn'} min-h-11`} disabled={busy || !target}
          onClick={() => { if (target) onAdd(target); }}>{adding ? 'Adding…' : 'Add workspace'}</button>
      </div> : <p className="font-medium">You can add {remaining} more {remaining === 1 ? 'workspace' : 'workspaces'}.</p>}
      <p className="cloud-guidance">{eligible.length ? 'Only unsubscribed workspaces you own are listed. ' : ''}
        To create a workspace, use the plus button beside the workspace menu and choose this plan. Pages and members stay separate.</p>
    </> : <p className="cloud-guidance">{cloud.active && cloud.plan === 'multi'
      ? 'All workspace slots are in use. Remove a workspace to make room for another.'
      : 'Additional workspaces need an active Multi-workspace plan.'}</p>}
  </section>;
}

function accessSummary(cloud: CloudSubscription) {
  if (cloud.active) {
    const date = cloud.paidThrough && new Date(cloud.paidThrough);
    if (date && Number.isFinite(date.getTime())) {
      const day = date.toLocaleDateString(undefined, { dateStyle: 'long' });
      return cloud.cancelAtPeriodEnd ? `Access ends on ${day}. Renewal is off.` : `Active · Paid through ${day}`;
    }
    return cloud.cancelAtPeriodEnd ? 'Access ends after the current billing period.' : 'Active';
  }
  switch (cloud.status) {
    case 'checking': return 'Workspace access needs to be verified.';
    case 'past_due':
    case 'unpaid': return 'Payment is overdue. Update the payment details to restore access.';
    case 'pending':
    case 'pending_payment':
    case 'incomplete': return 'The subscription is awaiting confirmation.';
    case 'review': return 'Contact support to review the subscription for this workspace.';
    case 'paused': return 'The subscription is paused. Review it on Stripe to resume access.';
    case 'canceled':
    case 'expired':
    case 'incomplete_expired': return 'The subscription has ended.';
    default: return 'One subscription covers everyone in this workspace.';
  }
}

function SubscriptionControls({ space, cloud }: Props) {
  const [search] = useSearchParams();
  const returned = search.get('subscription');
  const [action, setAction] = useState<Action | null>(null);
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [automatic, setAutomatic] = useState(true);
  const endpoint = `/spaces/${space.id}/subscription`;
  const update = useApp(s => s.updateSubscription);
  const spaces = useApp(s => s.spaces);
  const loadSpaces = useApp(s => s.loadSpaces);
  const { billingSpace, providers, eligible, linked } = workspaceCoverage(space, spaces);
  const pending = useRef<AbortController | null>(null);
  const busy = !!action || checking;
  const canPay = !cloud.active && cloud.canManage && cloud.checkoutEnabled;
  const canManage = cloud.canManage && cloud.hasCustomer;

  useEffect(() => {
    // The return URL only schedules a bounded recheck. SET verifies access.
    const controller = new AbortController();
    let timer: number | undefined;
    const repeat = !cloud.active && cloud.canManage && (returned === 'success' || returned === 'portal');
    async function check(attempt: number) {
      try {
        const data = await api.get<{ cloud: CloudSubscription }>(endpoint, controller.signal);
        if (controller.signal.aborted) return;
        update(space.id, data.cloud);
        if (repeat && !data.cloud.active && attempt < 4) {
          timer = window.setTimeout(() => check(attempt + 1), 1500 * (attempt + 1));
        } else if (!data.cloud.active) setNotice('Access is still paused. You can check again in a moment.');
      } catch {
        if (!controller.signal.aborted) setError('Couldn’t check access. Check your connection and try again.');
      }
    }
    if (automatic && (repeat || cloud.status === 'checking')) void check(0);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [automatic, cloud.active, cloud.canManage, cloud.status === 'checking', returned, endpoint, space.id, update]);

  useEffect(() => () => pending.current?.abort(), []);

  async function refresh() {
    setAutomatic(false);
    setChecking(true);
    setError('');
    setNotice('');
    const controller = new AbortController();
    pending.current = controller;
    try {
      const data = await api.get<{ cloud: CloudSubscription }>(endpoint, controller.signal);
      if (controller.signal.aborted) return;
      update(space.id, data.cloud);
      if (cloud.canManage || cloud.covered) await loadSpaces();
      setNotice(data.cloud.active ? 'Access is active.' : 'Access is still paused. You can check again in a moment.');
    } catch {
      if (!controller.signal.aborted) setError('Couldn’t check access. Check your connection and try again.');
    } finally {
      setChecking(false);
    }
  }

  async function open(kind: 'checkout' | 'portal', plan?: CloudPlanId) {
    setAction(kind);
    setAutomatic(false);
    setError('');
    setNotice('');
    const controller = new AbortController();
    pending.current = controller;
    try {
      const { url } = await api.post<{ url: string }>(`${endpoint}/${kind}`, plan ? { plan } : {});
      if (controller.signal.aborted) return;
      const destination = new URL(url);
      if (destination.origin !== (kind === 'checkout' ? 'https://checkout.stripe.com' : 'https://billing.stripe.com')) {
        throw new Error('Invalid billing destination');
      }
      window.location.assign(destination.href);
    } catch {
      if (controller.signal.aborted) return;
      setError('Couldn’t open Stripe. Refresh access and try again, or contact support.');
      setAction(null);
    }
  }

  async function change(kind: 'link' | 'unlink' | 'change', request: () => Promise<unknown>, message: string) {
    setAction(kind);
    setAutomatic(false);
    setNotice('');
    setError('');
    // Reconcile both workspaces even after a lost response. A retry must use
    // the latest capacity, checkout and ownership information.
    let saved = false;
    try {
      await request();
      saved = true;
    } catch {
      setError('Couldn’t confirm the change. Check the workspace list and try again if needed.');
    }
    try {
      await loadSpaces();
      if (saved) setNotice(message);
    } catch {
      setError('Couldn’t reload your workspaces. Refresh access before trying again.');
    } finally {
      setAction(null);
    }
  }

  function add(primary: Space, target: Space) {
    return change('link', () => api.post(`/spaces/${primary.id}/subscription/workspaces`, { spaceId: target.id }),
      `Added ${target.name} to the plan.`);
  }

  async function remove(target: Space) {
    if (!await confirmDialog({
      title: 'Remove workspace from this plan?',
      body: `${target.name} will need its own plan or a new link for access. Its pages and members will stay in place.`,
      confirmLabel: 'Remove workspace', danger: true,
    })) return;
    await change('unlink', () => api.del(`${endpoint}/workspaces/${target.id}`), `Removed ${target.name} from the plan.`);
  }

  const refreshButton = <button className="set-btn-ghost cloud-refresh" disabled={busy} onClick={refresh}>
    <RefreshCw size={15} aria-hidden className={checking ? 'motion-safe:animate-spin' : ''} />
    {checking ? 'Checking…' : 'Refresh access'}
  </button>;
  const manageButton = canManage && <button className={`${canPay ? 'set-btn' : 'set-btn-primary'} cloud-manage`}
    disabled={busy} onClick={() => open('portal')}>
    {action === 'portal' ? 'Opening Stripe…' : 'Manage subscription'} <ArrowUpRight size={16} aria-hidden />
  </button>;
  return (
    <div className="cloud-controls">
      {cloud.active && <div className="cloud-heading">
        <h3 className="font-semibold">SET Cloud subscription</h3>
        {refreshButton}
      </div>}
      <div className="cloud-summary">
        {cloud.plan && !canPay && <PlanMark plan={cloud.plan} />}
        <div className="min-w-0 flex-1 space-y-1 text-set-dim">
          {cloud.plan && !canPay && <p className="set-display cloud-plan-title text-set-text">{planName(cloud.plan)}</p>}
          {cloud.canManage && <p>{accessSummary(cloud)}</p>}
          {cloud.canManage && cloud.active && cloud.plan === 'team' && <p>This plan covers {space.name} only.</p>}
          {cloud.covered ? <>
            <p>{cloud.active ? 'Covered by a Multi-workspace plan.' : 'The linked plan no longer covers access to this workspace.'}</p>
            {billingSpace
              ? <Link className="inline-flex min-h-11 items-center font-medium text-set-accent underline underline-offset-4"
                  to={`/app/space/${billingSpace.id}/settings?tab=billing`}>Manage plan in {billingSpace.name}</Link>
              : <p>{cloud.active ? 'The plan owner manages billing.' : 'Ask the plan owner to restore access.'}</p>}
          </> : !cloud.canManage && <p>{cloud.active ? 'Active. The workspace owner manages billing.' : 'Ask the workspace owner to restore access. Only the owner can manage this subscription.'}</p>}
          {!cloud.active && cloud.canManage && !canPay && !canManage && cloud.status !== 'checking' &&
            <p>Checkout is unavailable. Contact support for help with this workspace.</p>}
          {cloud.canManage && !cloud.active && returned === 'cancel' && <p>Checkout was canceled.</p>}
          {cloud.canManage && !cloud.active && returned === 'success' && !notice && !error &&
            <p role="status">Waiting for SET to verify access. This can take a moment.</p>}
        </div>
        {cloud.active && manageButton}
      </div>
      {providers.length > 0 && <section className="space-y-2 border-b border-set-border pb-4">
        <h2 className="font-semibold">Use an existing plan</h2>
        <p className="text-set-dim">Add this workspace at no extra charge. Its pages and members stay separate.</p>
        {providers.map(primary => <button key={primary.id} className="set-btn min-h-11 w-full"
          disabled={busy} onClick={() => add(primary, space)}>Use plan from {primary.name}</button>)}
      </section>}
      {canPay && <CheckoutPlans key={cloud.checkoutPlan ?? 'choose'} pending={cloud.checkoutPlan} busy={busy} action={action}
        onReview={plan => open('checkout', plan)}
        onChange={plan => change('change', () => api.post(`${endpoint}/cancel-checkout`, { plan }), 'Checkout closed. Choose a plan to continue.')} />}
      {!cloud.active && <div className="flex flex-wrap items-center justify-center gap-2">
        {manageButton}
        {refreshButton}
      </div>}
      {cloud.canManage && (cloud.plan === 'multi' || linked.length > 0) && <PlanWorkspaces
        space={space} cloud={cloud} linked={linked} eligible={eligible} busy={busy} adding={action === 'link'}
        onAdd={other => add(space, other)} onRemove={remove} />}
      {notice && <p role="status" className="text-set-dim">{notice}</p>}
      {error && <p role="alert" className="text-set-err">{error}</p>}
    </div>
  );
}

export function CloudBilling({ spaceId }: { spaceId: string }) {
  const space = useApp(s => s.spaces.find(item => item.id === spaceId));
  if (!space?.cloud) return null;
  if (space.cloud.plan === 'enterprise') return <section className="mb-7">
    <h3 className="set-display text-xl font-semibold">Enterprise</h3>
    <p className="mt-2 text-sm text-set-dim">Your organization receives an invoice for usage, including managed AI.</p>
    {space.cloud.companyUrl && <a className="mt-1 inline-flex min-h-11 items-center break-all text-sm underline underline-offset-4" href={space.cloud.companyUrl}>
      {space.cloud.companyUrl.replace('https://', '')}
    </a>}
  </section>;
  return (
    <section className="cloud-billing mb-7">
      {!space.cloud.active && <h3 className="mb-4 font-semibold">SET Cloud subscription</h3>}
      <SubscriptionControls key={space.id} space={space} cloud={space.cloud} />
    </section>
  );
}

export function WorkspaceAccess({ space, cloud }: Props) {
  const operator = useApp(s => s.user?.enterpriseOperator);
  const spaces = useApp(s => s.spaces);
  const logout = useApp(s => s.logout);
  const others = spaces.filter(s => s.id !== space.id).sort((a, b) => Number(!!b.cloud?.active) - Number(!!a.cloud?.active));
  return (
    <AuthFrame>
      <ConfirmHost />
      <h1 className="set-display mb-3 text-balance text-center text-[clamp(2rem,10vw,2.6rem)]">Workspace subscription required</h1>
      <p className="text-center text-base font-semibold [overflow-wrap:anywhere]">{space.name}</p>
      <SubscriptionControls space={space} cloud={cloud} />
      {operator && <Link className="set-btn mt-5 flex min-h-11 items-center justify-center" to="/enterprise">Enterprise accounts</Link>}
      {!!others.length && <nav aria-label="Switch workspace" className="mt-7 border-t border-set-border pt-5">
        <h2 className="mb-2 text-sm font-semibold">Switch workspace</h2>
        {others.map(other => (
          <Link key={other.id} to={`/app/space/${other.id}`} aria-label={other.name}
            className="flex min-h-12 items-center gap-2 rounded-lg py-2 text-sm hover:text-set-accent">
            <span className="flex-1 [overflow-wrap:anywhere]">{other.name}</span>
            {other.cloud && !other.cloud.active && <span className="text-xs text-set-dim">Paused</span>}
            <ArrowRight size={16} aria-hidden />
          </Link>
        ))}
      </nav>}
      <details className="mt-5">
        <summary className="cursor-pointer py-3 text-sm font-semibold">SET Cloud Relay · Free</summary>
        <RemoteAccess />
      </details>
      <details className="mt-5">
        <summary className="cursor-pointer py-3 text-sm font-semibold">Account security</summary>
        <AccountSecurity />
      </details>
      <button className="set-btn-ghost mx-auto mt-5 flex min-h-11 items-center gap-2" onClick={logout}>
        <LogOut size={15} aria-hidden /> Sign out
      </button>
    </AuthFrame>
  );
}
