import { useEffect, useRef, useState } from 'react';
import { ArrowRight, ArrowUpRight, LogOut, RefreshCw } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import { canAddWorkspace, loadCloudPlans, planCapacity, planName, planPrice, workspaceCoverage, type CloudPlan } from '../lib/cloudPlans';
import { useApp, type CloudPlanId, type CloudSubscription, type Space } from '../stores/app';
import { AuthFrame } from '../views/PublicEntry';
import { confirmDialog, ConfirmHost } from './Confirm';

type Props = { space: Space; cloud: CloudSubscription };
type Action = 'checkout' | 'portal' | 'change' | 'link' | 'unlink';

function CheckoutPlans({ pending, busy, action, onReview, onChange }: {
  pending: CloudPlanId | null; busy: boolean; action: Action | null;
  onReview: (plan: CloudPlanId) => void; onChange: (plan: CloudPlanId) => void;
}) {
  const [plans, setPlans] = useState<CloudPlan[] | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [choice, setChoice] = useState<CloudPlanId | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setPlans(null);
    loadCloudPlans(controller.signal).then(result => {
      if (!controller.signal.aborted) setPlans(result);
    }).catch(() => {
      if (!controller.signal.aborted) setPlans([]);
    });
    return () => controller.abort();
  }, [attempt]);
  if (!plans) return <p role="status" className="text-set-dim">Loading plans…</p>;
  if (!plans.length && !pending) return <div>
    <p role="alert">Couldn’t load subscription prices.</p>
    <button className="set-btn mt-2 min-h-11" onClick={() => setAttempt(n => n + 1)}>Retry prices</button>
  </div>;

  // An open Checkout belongs to one specific plan, even after a canceled return.
  const selected = pending ?? choice ?? plans[0].id;
  const price = plans.find(plan => plan.id === selected);
  return <div className="space-y-3">
    {pending || plans.length === 1 ? <div>
      <p className="font-semibold">{planName(selected)}{pending && ' checkout'}</p>
      {price && <p className="text-set-dim">{planCapacity(price)} · {planPrice(price)}</p>}
      {pending && plans.some(plan => plan.id !== pending) && <div className="flex flex-wrap items-center gap-x-2">
        <button className="min-h-11 font-medium underline underline-offset-4" disabled={busy} onClick={() => onChange(pending)}>
          {action === 'change' ? 'Closing checkout…' : 'Change plan'}
        </button>
        <span className="text-xs text-set-dim">This closes the current checkout.</span>
      </div>}
    </div> : <fieldset disabled={busy} className="min-w-0 space-y-2">
      <legend className="font-semibold">Choose a plan</legend>
      {plans.map(plan => <label key={plan.id} className={`flex min-h-12 cursor-pointer items-start gap-3 rounded-lg border p-3
        ${selected === plan.id ? 'border-set-accent bg-set-accent/5' : 'border-set-border'}`}>
        <input type="radio" name="cloud-plan" value={plan.id} checked={selected === plan.id}
          onChange={() => setChoice(plan.id)} className="mt-0.5 size-4 shrink-0 accent-set-accent" />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap justify-between gap-x-2 font-medium">
            <span>{planName(plan.id)}</span>
            <span className="tabular-nums">{planPrice(plan)}</span>
          </span>
          <span className="mt-0.5 block text-set-dim">{planCapacity(plan)}</span>
        </span>
      </label>)}
    </fieldset>}
    <p className="text-set-dim">Review the price and recurring billing terms on Stripe before confirming.</p>
    <button className="set-btn-primary inline-flex min-h-11 w-full items-center justify-center gap-2"
      disabled={busy} onClick={() => onReview(selected)}>
      {action === 'checkout' ? 'Opening Stripe…' : 'Review subscription on Stripe'} <ArrowUpRight size={16} aria-hidden />
    </button>
  </div>;
}

function PlanWorkspaces({ space, cloud, linked, eligible, busy, onAdd, onRemove }: Props & {
  linked: Space[]; eligible: Space[]; busy: boolean; onAdd: (target: Space) => void; onRemove: (target: Space) => void;
}) {
  const [selection, setSelection] = useState('');
  const target = eligible.find(s => s.id === selection);
  return <section className="space-y-3 border-t border-set-border pt-4">
    <div className="flex flex-wrap justify-between gap-x-3 gap-y-1">
      <h4 className="font-semibold">Workspaces on this plan</h4>
      {cloud.plan === 'multi' && <span className="tabular-nums text-set-dim">{cloud.used} of {cloud.workspaceLimit} workspaces</span>}
    </div>
    <ul className="divide-y divide-set-border border-y border-set-border">
      <li className="flex min-h-12 items-center justify-between gap-3 py-1">
        <span className="min-w-0 [overflow-wrap:anywhere]">{space.name}</span>
        <span className="text-set-dim">Primary</span>
      </li>
      {linked.map(other => <li key={other.id} className="flex min-h-12 items-center justify-between gap-3 py-1">
        <span className="min-w-0 [overflow-wrap:anywhere]">{other.name}
          {!other.cloud?.active && <span className="block text-xs text-set-dim">Paused</span>}
        </span>
        <button className="min-h-11 shrink-0 font-medium text-set-err" aria-label={`Remove ${other.name}`}
          disabled={busy} onClick={() => onRemove(other)}>Remove</button>
      </li>)}
    </ul>
    {cloud.used > linked.length + 1 && <p className="text-set-dim">Only workspaces you own are listed.</p>}
    {canAddWorkspace(space) ? <>
      {eligible.length > 0 && <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Workspace to add" className="set-input min-h-11 min-w-0 flex-[1_1_13rem] truncate"
          value={target?.id ?? ''} onChange={e => setSelection(e.target.value)} disabled={busy}>
          <option value="">Choose a workspace</option>
          {eligible.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        <button className="set-btn min-h-11 max-sm:w-full" disabled={busy || !target}
          onClick={() => { if (target) onAdd(target); }}>Add workspace</button>
      </div>}
      <p className="leading-relaxed text-set-dim">
        Add an unsubscribed workspace you own. To create one, use the plus button beside the workspace menu and choose this plan.
        Pages and members stay separate.
      </p>
    </> : <p className="text-set-dim">{cloud.active && cloud.plan === 'multi'
      ? 'All workspace slots are in use.' : 'Additional workspaces need an active Multi-workspace plan.'}</p>}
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
    default: return 'A subscription gives everyone in this workspace access to SET Cloud.';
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

  return (
    <div className="space-y-4 text-sm [overflow-wrap:anywhere]">
      <div className="space-y-2 leading-relaxed text-set-dim">
        {cloud.canManage && <p>
          {cloud.plan && !canPay && <strong className="font-semibold text-set-text">{planName(cloud.plan)} · </strong>}
          {accessSummary(cloud)}
        </p>}
        {cloud.covered ? <>
          <p>{cloud.active ? 'Covered by a Multi-workspace plan.' : 'The linked plan no longer covers access to this workspace.'}</p>
          {billingSpace
            ? <Link className="inline-flex min-h-11 items-center text-set-text underline underline-offset-4"
                to={`/app/space/${billingSpace.id}/settings?tab=billing`}>Manage plan in {billingSpace.name}</Link>
            : <p>{cloud.active ? 'The plan owner manages billing.' : 'Ask the plan owner to restore access.'}</p>}
        </> : !cloud.canManage && <p>{cloud.active ? 'Active. The workspace owner manages billing.' : 'Ask the workspace owner to restore access. Only the owner can manage this subscription.'}</p>}
        {!cloud.active && cloud.canManage && !canPay && !canManage && cloud.status !== 'checking' &&
          <p>Checkout is unavailable. Contact support for help with this workspace.</p>}
        {cloud.canManage && !cloud.active && returned === 'cancel' && <p>Checkout was canceled.</p>}
        {cloud.canManage && !cloud.active && returned === 'success' && !notice && !error &&
          <p role="status">Waiting for SET to verify access. This can take a moment.</p>}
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
      <div className="flex flex-wrap items-center gap-2">
        {canManage && <button className={`${canPay ? 'set-btn' : 'set-btn-primary'} inline-flex min-h-11 items-center justify-center gap-2 max-sm:w-full`}
          disabled={busy} onClick={() => open('portal')}>
          {action === 'portal' ? 'Opening Stripe…' : 'Manage subscription'} <ArrowUpRight size={16} aria-hidden />
        </button>}
        <button className="set-btn inline-flex min-h-11 items-center justify-center gap-2 max-sm:w-full"
          disabled={busy} onClick={refresh}>
          <RefreshCw size={15} aria-hidden className={checking ? 'motion-safe:animate-spin' : ''} />
          {checking ? 'Checking…' : 'Refresh access'}
        </button>
      </div>
      {cloud.canManage && (cloud.plan === 'multi' || linked.length > 0) && <PlanWorkspaces
        space={space} cloud={cloud} linked={linked} eligible={eligible} busy={busy}
        onAdd={other => add(space, other)} onRemove={remove} />}
      {notice && <p role="status" className="text-set-dim">{notice}</p>}
      {error && <p role="alert" className="text-set-err">{error}</p>}
    </div>
  );
}

export function CloudBilling({ spaceId }: { spaceId: string }) {
  const space = useApp(s => s.spaces.find(item => item.id === spaceId));
  if (!space?.cloud) return null;
  return (
    <section className="set-card mb-4 space-y-3 p-4">
      <h3 className="font-semibold">SET Cloud subscription</h3>
      <SubscriptionControls key={space.id} space={space} cloud={space.cloud} />
    </section>
  );
}

export function WorkspaceAccess({ space, cloud }: Props) {
  const spaces = useApp(s => s.spaces);
  const logout = useApp(s => s.logout);
  const others = spaces.filter(s => s.id !== space.id).sort((a, b) => Number(!!b.cloud?.active) - Number(!!a.cloud?.active));
  return (
    <AuthFrame>
      <ConfirmHost />
      <p className="mb-3 text-center text-sm font-semibold text-set-dim [overflow-wrap:anywhere]">{space.name}</p>
      <h1 className="set-display mb-6 text-balance text-center text-[clamp(2rem,10vw,2.6rem)]">Workspace subscription required</h1>
      <SubscriptionControls space={space} cloud={cloud} />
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
      <button className="set-btn-ghost mx-auto mt-5 flex min-h-11 items-center gap-2" onClick={logout}>
        <LogOut size={15} aria-hidden /> Sign out
      </button>
    </AuthFrame>
  );
}
