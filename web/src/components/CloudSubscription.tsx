import { useEffect, useRef, useState } from 'react';
import { ArrowRight, ArrowUpRight, LogOut, RefreshCw } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import { useApp, type CloudSubscription, type Space } from '../stores/app';
import { AuthFrame } from '../views/PublicEntry';

type Props = { space: Space; cloud: CloudSubscription };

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
  const [action, setAction] = useState<'portal' | 'checkout' | null>(null);
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [automatic, setAutomatic] = useState(true);
  const endpoint = `/spaces/${space.id}/subscription`;
  const update = useApp(s => s.updateSubscription);
  const pending = useRef<AbortController | null>(null);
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
      setNotice(data.cloud.active ? 'Access is active.' : 'Access is still paused. You can check again in a moment.');
    } catch {
      if (!controller.signal.aborted) setError('Couldn’t check access. Check your connection and try again.');
    } finally {
      setChecking(false);
    }
  }

  async function open(kind: 'checkout' | 'portal') {
    setAction(kind);
    setAutomatic(false);
    setError('');
    setNotice('');
    const controller = new AbortController();
    pending.current = controller;
    try {
      const { url } = await api.post<{ url: string }>(`${endpoint}/${kind}`, {});
      if (controller.signal.aborted) return;
      const destination = new URL(url);
      if (destination.origin !== (kind === 'checkout' ? 'https://checkout.stripe.com' : 'https://billing.stripe.com')) {
        throw new Error('Invalid billing destination');
      }
      window.location.assign(destination.href);
    } catch {
      setError('Couldn’t open Stripe. Refresh access and try again, or contact support.');
      setAction(null);
    }
  }

  return (
    <div className="space-y-4 text-sm">
      <div className="space-y-2 leading-relaxed text-set-dim">
        {cloud.canManage && <p>{accessSummary(cloud)}</p>}
        {!cloud.canManage && <p>{cloud.active ? 'Active. The workspace owner manages billing.' : 'Ask the workspace owner to restore access. Only the owner can manage this subscription.'}</p>}
        {canPay && <p>Review the price and recurring billing terms on Stripe before confirming.</p>}
        {!cloud.active && cloud.canManage && !canPay && !canManage && cloud.status !== 'checking' &&
          <p>Checkout is unavailable. Contact support for help with this workspace.</p>}
        {cloud.canManage && !cloud.active && returned === 'cancel' && <p>Checkout was canceled.</p>}
        {cloud.canManage && !cloud.active && returned === 'success' && !notice && !error &&
          <p role="status">Waiting for SET to verify access. This can take a moment.</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {canPay && <button className="set-btn-primary inline-flex min-h-11 items-center justify-center gap-2 max-sm:w-full"
          disabled={!!action || checking} onClick={() => open('checkout')}>
          {action === 'checkout' ? 'Opening Stripe…' : 'Review subscription on Stripe'} <ArrowUpRight size={16} aria-hidden />
        </button>}
        {canManage && <button className={`${canPay ? 'set-btn' : 'set-btn-primary'} inline-flex min-h-11 items-center justify-center gap-2 max-sm:w-full`}
          disabled={!!action || checking} onClick={() => open('portal')}>
          {action === 'portal' ? 'Opening Stripe…' : 'Manage subscription'} <ArrowUpRight size={16} aria-hidden />
        </button>}
        <button className="set-btn inline-flex min-h-11 items-center justify-center gap-2 max-sm:w-full"
          disabled={!!action || checking} onClick={refresh}>
          <RefreshCw size={15} aria-hidden className={checking ? 'motion-safe:animate-spin' : ''} />
          {checking ? 'Checking…' : 'Refresh access'}
        </button>
      </div>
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
