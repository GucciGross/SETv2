import { useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import WatchSummary from './WatchSummary';
import TaskBriefMark from './TaskBriefMark';
import GuideMark from '../onboarding/GuideMark';
import { AgentMark, agentLabel } from './AgentMark';
import { SaveAssignment } from './WorkMarks';
import WatchResult from './WatchResult';
import type { InboxWork } from './useAssignments';

const kinds = {
  search: ['Search', 'read'], sources: ['Source changes', 'notebooks'],
  lesson: ['Next lesson', 'study'], priorities: ['Task priorities', 'tasks'], brief: ['Task brief', 'tasks'],
} as const;

type Props = { items: InboxWork[]; spaceId: string; offset: number; refresh: () => void; scope?: string };

export default function WatchList({ items, spaceId, offset, refresh, scope = '' }: Props) {
  const [stopped, report] = useState<Pick<InboxWork, 'requestId' | 'summary'>>();
  const notice = useRef<HTMLParagraphElement>(null);
  const root = '/app/space/' + spaceId + '/inbox?view=agents&requestId=';
  useLayoutEffect(() => {
    if (stopped) notice.current?.focus({ preventScroll: true });
  }, [stopped]);

  return <>
    {stopped && <p role="status" tabIndex={-1} ref={notice}
      className="mt-3 flex flex-wrap items-center gap-x-3 rounded text-sm [overflow-wrap:anywhere]">
      Stopped watching “{stopped.summary}”.
      <Link className="inline-flex min-h-11 items-center font-medium text-set-accent hover:underline"
        to={root + stopped.requestId + scope}>Open reply</Link>
    </p>}
    {!!items.length && <section aria-label="Recent assignments" className="set-watch-list">
      <ul className="divide-y divide-set-border">
        {items.map(item => {
          const control = item.watchControl;
          const [kind, goal] = control?.kind ? kinds[control.kind] : ['Watch', 'agent'] as const;
          const url = root + item.requestId + '&filter=watching' + scope + (offset ? '&offset=' + offset : '');
          // Updates replace the latest reply, but the control and keyboard
          // focus stay on the same watch. Never mount a read receipt here.
          return <li key={control?.generation || item.id} className="set-watch-item">
            <Link className="group flex min-w-0 flex-1 items-center gap-3 py-2 [overflow-wrap:anywhere]" to={url}>
              <AgentMark look={scope ? undefined : item.agentLook} fallback={control?.kind === 'brief' ? <TaskBriefMark/> : <GuideMark goal={goal}/>}/>
              <span className="min-w-0">
                <span className={'block leading-snug group-hover:underline ' + (item.unread ? 'font-semibold' : 'font-medium')}>
                  {item.unread && <span className="mr-2 inline-block size-2 rounded-full bg-set-accent align-middle">
                    <span className="sr-only">Unread </span>
                  </span>}
                  {item.summary}
                </span>
                <WatchSummary changes={item.changes}/>
                <span className="mt-1 block text-sm text-set-dim">{!scope && agentLabel(item.agentName, item.agentLook) + ' · '}{kind}</span>
              </span>
            </Link>
            <SaveAssignment compact item={item} spaceId={spaceId} refresh={refresh} key={item.id}/>
            {control && <WatchResult panel item={item} spaceId={spaceId} refresh={refresh}
              stopped={value => report({ requestId: value.requestId, summary: value.summary })}/>}
          </li>;
        })}
      </ul>
    </section>}
  </>;
}
