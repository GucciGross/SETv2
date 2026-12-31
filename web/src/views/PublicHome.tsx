import { Navigate } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { getToken } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';
import { planPrice } from '../lib/cloudPlans';
import { CloudPlanDetails, useCloudPlans } from '../components/CloudSubscription';
import Landing from './Landing';
import { pageWidth, PublicHeader, repository, textLink } from './PublicEntry';
import TrailPreview from './TrailPreview';

export default function PublicHome() {
  const { data: meta, loading, error, reload } = useApiResource<{
    deployment?: { edition: string }; privatePreview: boolean; registrationOpen: boolean; companyAddress?: boolean;
  }>('/meta');
  const cloud = meta?.deployment?.edition === 'cloud' && !meta.privatePreview;
  const open = meta?.registrationOpen === true;
  const { plans, retry } = useCloudPlans(cloud && open);
  if (loading) return <main role="status" className="p-8 text-center text-set-dim">Loading SET…</main>;
  if (error) return <Landing actions={<p role="alert">Couldn’t load sign-in options.{' '}
    <button type="button" className={textLink + ' min-h-11'} onClick={reload}>Try again</button>
  </p>} />;
  if (meta?.companyAddress) return <Navigate to="/app" replace />;
  if (!cloud) {
    // The public preview also runs Community. Keep its private login unlisted.
    if (meta?.deployment?.edition !== 'self-hosted' || meta.privatePreview !== false) return <Landing />;
    const returning = !!getToken();
    return <Landing actions={<>
      <a href={returning ? '/app' : '/login'} className="set-btn-primary inline-flex min-h-12 items-center gap-2.5 px-5">
        {returning ? 'Open workspace' : 'Sign in'} <ArrowRight size={17} aria-hidden />
      </a>
      {!returning && open && <a href="/login?signup=1" className="set-btn inline-flex min-h-12 items-center px-4">Create account</a>}
    </>} />;
  }
  return (
    <div className="min-h-screen bg-set-bg text-set-text">
      <PublicHeader installation />
      <main className={pageWidth + ' grid items-center gap-12 py-10 sm:py-16 lg:grid-cols-[1.06fr_1fr] lg:gap-16 lg:py-24'}>
        <div>
          <p className="mb-4 font-semibold text-set-accent">SET Cloud</p>
          <h1 className="set-display max-w-[13ch] text-[clamp(2.5rem,6vw,4.8rem)] !leading-[1.02]">Teach what your team knows.</h1>
          <p className="mt-6 max-w-[43ch] text-lg leading-relaxed text-set-dim">
            Turn a handbook into lessons, assign a specific edition and see who finished. We host the workspace for your team.
          </p>
          <div className="my-7 border-y border-set-border py-5">
            {!plans?.length ? <h2 className="text-xl font-semibold">Workspace subscriptions</h2>
              : plans.length === 1 && plans[0].id === 'team' ? <h2 className="text-xl font-semibold">{planPrice(plans[0], true)}</h2>
              : <div className="cloud-public-plans">
                {plans.map(plan => <CloudPlanDetails key={plan.id} plan={plan} publicPage />)}
              </div>}
            {open && !plans && <p role="status">Loading prices…</p>}
            {open && plans?.length === 0 && <div className="mt-2">
              <p role="alert">Couldn’t load subscription prices.</p>
              <button type="button" className={textLink + ' min-h-11'} onClick={retry}>Retry prices</button>
            </div>}
            <p className="mt-2 max-w-[48ch] leading-relaxed text-set-dim">The owner pays for the team. Invited learners sign in for free. Optional AI usage costs extra.</p>
            {open && <p className="mt-2 text-sm text-set-dim">Review the total and recurring terms on Stripe before paying.</p>}
          </div>
          <div className="flex flex-wrap gap-3">
            {open && <a href="/login?signup=1" className="set-btn-primary inline-flex min-h-12 items-center gap-2 px-5">
              Create account <ArrowRight size={17} aria-hidden />
            </a>}
            <a href="/login" className="set-btn inline-flex min-h-12 items-center px-5">Sign in</a>
          </div>
          {!open && <p className="mt-4 text-sm text-set-dim">New account registration is closed.</p>}
        </div>
        <div className="min-w-0"><TrailPreview /></div>
      </main>
      <footer className={pageWidth + ' flex flex-wrap justify-between gap-4 border-t border-set-border py-7 text-sm text-set-dim'}>
        <a href="/self-host" className={textLink}>Self-host SET Community for free</a>
        <a href={repository} className={textLink}>Source code · AGPL-3.0</a>
      </footer>
    </div>
  );
}
