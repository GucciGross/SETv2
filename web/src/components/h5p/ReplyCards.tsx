import { ArrowLeft } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Link, useBlocker, useNavigate } from 'react-router-dom';
import { z } from 'zod';
import { cardTargets } from '../../lib/cardTargets';
import { useApiResource } from '../../lib/useApiResource';
import type { Work } from '../connections/useAssignments';
import { SourceCards } from './SourceCards';

export default function ReplyCards({ spaceId, request }: { spaceId: string; request: string }) {
  const navigate = useNavigate();
  const leaveWarning = useRef('');
  const blocker = useBlocker(() => !!leaveWarning.current);
  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    if (!leaveWarning.current || confirm(leaveWarning.current)) blocker.proceed();
    else blocker.reset();
  }, [blocker]);
  const id = z.uuid().safeParse(request).data;
  const base = '/app/space/' + spaceId;
  const inbox = base + '/inbox?view=agents' + (id ? '&requestId=' + id : '');
  const { data, error, loading, reload } = useApiResource<{ items: Work[] }>(
    id ? '/spaces/' + spaceId + '/mcp/mine/handoffs?requestId=' + id : null);
  const choices = cardTargets(spaceId, data?.items.find(item => item.requestId === id));

  return <section className="mx-auto max-w-5xl px-4 py-5 md:p-8" aria-labelledby="cards-from-reply">
    <Link to={inbox} className="mb-2 inline-flex min-h-11 items-center gap-2 text-sm text-set-dim hover:underline">
      <ArrowLeft size={16} aria-hidden/>Back to agent work
    </Link>
    <h1 id="cards-from-reply" className="set-display mb-5 text-3xl">Make recall cards</h1>
    {loading && id ? <p role="status">Checking sources…</p> : error ? <p role="alert">
      Couldn’t check the original search. <button type="button" className="set-btn" onClick={reload}>Retry</button>
    </p> : !choices.length ? <p role="status">
      No current sources. <Link className="text-set-accent underline" to={inbox}>Review the search in Inbox</Link>
    </p> : <SourceCards spaceId={spaceId} choices={choices} leaveWarning={leaveWarning} onCancel={() => navigate(inbox)}/>}
  </section>;
}
