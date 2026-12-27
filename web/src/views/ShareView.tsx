import { Link, useParams } from 'react-router-dom';
import { ApiError } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';
import SetMark, { SetWordmark } from '../components/SetMark';
import { sharedPageBody } from '../components/TrainingPreview';

type SharedPage = { title: string; icon?: string; markdown?: string; updated_at: string };

export default function ShareView() {
  const { token } = useParams();
  const { data, error, reload } = useApiResource<{ page: SharedPage }>(token ? '/share/' + encodeURIComponent(token) : null);
  const unavailable = error instanceof ApiError && [403, 404, 410].includes(error.status);
  const page = data?.page;

  return <main className="mx-auto max-w-[46rem] px-5 pb-16 pt-6 [overflow-wrap:anywhere] sm:px-8 sm:pt-10">
    <header className="mb-8 flex items-center justify-between gap-3 border-b border-set-border pb-4 sm:mb-12">
      <Link to="/" aria-label="SET" className="inline-flex min-h-11 items-center gap-2">
        <SetMark size={28}/><SetWordmark height={16}/>
      </Link>
      <span className="text-sm text-set-dim">Read only</span>
    </header>
    {error ? <section role="alert">
      <h1 className="set-display text-3xl">{unavailable ? 'This link is no longer available' : 'Couldn’t load the shared page'}</h1>
      {unavailable ? <p className="mt-3 text-set-dim">Ask the person who shared this page for a new link.</p> :
        <button type="button" className="set-btn mt-5 min-h-11" onClick={reload}>Retry</button>}
    </section> : !page ? <p className="text-set-dim" role="status">Loading shared page…</p> :
      <article>
        <h1 className="set-display text-4xl sm:text-5xl">
          {page.icon && <span aria-hidden className="mr-3">{page.icon}</span>}{page.title || 'Untitled'}
        </h1>
        <p className="mb-8 mt-3 text-sm text-set-dim">Updated <time dateTime={page.updated_at}>
          {new Date(page.updated_at).toLocaleDateString(undefined, { dateStyle: 'long' })}
        </time></p>
        <div className="prose-set max-w-none text-base leading-relaxed">{sharedPageBody(page.markdown ?? '')}</div>
      </article>}
  </main>;
}
