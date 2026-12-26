import { useState } from 'react';
import { ArrowRight, Layers } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useApiResource } from '../../lib/useApiResource';
import { useInboxRefresh } from '../../lib/useInboxRefresh';
import { studioPath } from '../h5p/api';
import { action } from './useAssignments';

type Review = {
  items: { id: string; title: string; published: boolean; unavailable: boolean }[];
  more: boolean;
};

// Open a saved preview. Nothing from the reply can supply a title, send
// changes to the editor or instruct Studio to publish.
export default function WatchedCards({ spaceId, index, workId, version }: {
  spaceId: string; index: number; workId: string; version: number;
}) {
  const [offset, setOffset] = useState(0);
  const url = '/spaces/' + spaceId + '/mcp/mine/handoffs/' + workId + '/cards/' + index +
    '?version=' + version + '&offset=' + offset;
  const { data, error, loading, reload } = useApiResource<Review>(url);
  useInboxRefresh(true, null, reload);
  if (error) return <p className="basis-full text-set-dim" role="status">
    Couldn’t check linked cards. <button type="button" className={action} onClick={reload}>Retry check</button>
  </p>;
  if (loading || !data) return <span className="basis-full text-set-dim" role="status">Checking linked cards…</span>;
  if (!data.items.length && !data.more && !offset) return null;
  return <div role="group" aria-label="Cards to review" className="mb-2 min-w-0 basis-full border-l-2 border-set-accent pl-3">
    <p className="inline-flex items-center gap-1.5 font-semibold"><Layers size={15} aria-hidden/>Cards to review</p>
    {data.items.map(a => <Link key={a.id} to={studioPath(spaceId, a.id) + '?preview=1'}
      className="flex min-h-11 items-center justify-between gap-2 py-1.5 hover:underline">
      <span className="min-w-0">
        <span className="block font-medium">{a.title}</span>
        <span className="text-xs text-set-dim">
          {a.published ? 'Published' : 'Draft'} · {a.unavailable ? 'Source unavailable' : 'Source changed'}
        </span>
      </span>
      <ArrowRight size={16} className="shrink-0 text-set-accent" aria-hidden/>
    </Link>)}
    {!data.items.length && <p role="status" className="text-set-dim">No changes on this page.</p>}
    <div className="flex flex-wrap gap-x-4">
      {!!offset && <button type="button" className={action} onClick={() => setOffset(offset - 6)}>Newer activities</button>}
      {data.more && <button type="button" className={action} onClick={() => setOffset(offset + 6)}>Older activities</button>}
    </div>
  </div>;
}
