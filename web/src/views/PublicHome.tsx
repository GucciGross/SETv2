import { Navigate } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { getToken } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';
import Landing from './Landing';
import { textLink } from './PublicEntry';

export default function PublicHome() {
  const { data: meta, loading, error, reload } = useApiResource<{
    deployment?: { edition: string }; privatePreview: boolean; registrationOpen: boolean; companyAddress?: boolean;
  }>('/meta');
  if (loading) return <main role="status" className="p-8 text-center text-set-dim">Loading SET…</main>;
  if (error) return <Landing access={<p role="alert">Couldn’t load sign-in options.{' '}
    <button type="button" className={textLink + ' min-h-11'} onClick={reload}>Try again</button>
  </p>} />;
  if (meta?.companyAddress) return <Navigate to="/app" replace />;
  const edition = meta?.deployment?.edition;
  // Never list a private preview login, or treat an unknown deployment as open.
  if (meta?.privatePreview !== false || (edition !== 'cloud' && edition !== 'self-hosted')) return <Landing />;
  const returning = !!getToken();
  const local = edition === 'self-hosted';
  return <Landing installation={local} access={<>
    <a href={returning ? '/app' : '/login'}
      className={(local ? 'set-btn-primary' : 'set-btn') + ' inline-flex min-h-12 items-center gap-2.5 px-5'}>
      {returning ? 'Open workspace' : 'Sign in'} {local && <ArrowRight size={17} aria-hidden />}
    </a>
    {local && !returning && meta.registrationOpen === true &&
      <a href="/login?signup=1" className="set-btn inline-flex min-h-12 items-center px-4">Create account</a>}
  </>} />;
}
