import { useRef } from 'react';
import { Link } from 'react-router-dom';
import { Bell, BellOff, Bookmark, CircleAlert, Clock3, Inbox, Mail, Radar, Search, X } from 'lucide-react';
import { useApp } from '../../stores/app';
import { activeBot } from '../../lib/botLooks';
import { useHomeScene } from '../scenery/Landscape';
import Mascot from '../Mascot';
import WatchRadar from './WatchRadar';
import WatchGauge from './WatchGauge';
import { agentLabel } from './AgentMark';
import delivered from '../scenery/delivered.png';
import mailbox from '../scenery/mailbox.png';
import type { AssignmentFilter, InboxAgent, WorkList } from './useAssignments';
import './agentInbox.css';

const options = {
  all: ['All', Inbox, 'No agent assignments yet'],
  unread: ['Unread', Mail, 'No unread agent updates'],
  attention: ['Needs attention', CircleAlert, 'No assignments need attention'],
  active: ['Active', Clock3, 'No active assignments'],
  saved: ['Saved', Bookmark, 'No saved assignments'],
  watching: ['Watching', Radar, 'No watched replies'],
  stopped: ['Stopped watches', BellOff, 'No stopped watches'],
} as const;

export function assignmentFilter(value: string | null): AssignmentFilter {
  return value && Object.hasOwn(options, value) ? value as AssignmentFilter : 'all';
}

export function noAssignments(filter: AssignmentFilter, query: string) {
  return query ? 'No matching assignments' : options[filter][2];
}

type Props = {
  agent?: InboxAgent; filter: AssignmentFilter; choose: (value: AssignmentFilter) => void;
  text: string; search: (value: string) => void; counts?: WorkList['counts'];
};

export default function AgentInboxTools({ agent, filter, choose, text, search, counts }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const userId = useApp(s => s.user!.id);
  const spaceId = useApp(s => s.currentSpaceId!);
  const { scene } = useHomeScene(userId, spaceId);
  const personal = useApp(activeBot);
  const bot = agent?.look ? { ...personal, ...agent.look } : personal;
  const watching = filter === 'watching';
  const stopped = filter === 'stopped';
  const count = watching || stopped ? counts?.[filter] : counts?.all;
  const noun = text.trim() ? (count === 1 ? ' match' : ' matches') :
    stopped ? (count === 1 ? ' stopped watch' : ' stopped watches') :
    watching ? (count === 1 ? ' watch' : ' watches') : (count === 1 ? ' assignment' : ' assignments');
  function clear() { search(''); input.current?.focus(); }
  const summary = count != null ? count.toLocaleString() + noun : stopped ? 'Stopped watches' : watching ? 'Watching' : 'Assignments';
  return <div className={'set-agent-inbox' + (agent ? '' : ' mt-5')}>
    <div className="set-scenery set-mail-search" data-scene={scene}>
      <div className="set-mail-field">
        <h2 className="set-display text-xl font-semibold tracking-tight [overflow-wrap:anywhere]" aria-live="polite">
          {agent ? agentLabel(agent.name, agent.look) : summary}
        </h2>
        {agent?.usage && <WatchGauge usage={agent.usage}/>}
        {agent && <span className="sr-only" role="status">{summary}</span>}
        <div className="relative mt-2">
          <Search size={16} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-set-dim"/>
          <input ref={input} type="search" maxLength={120} autoComplete="off" aria-label="Search assignments by title or agent"
            className="set-input w-full" value={text} placeholder="Title or agent"
            onChange={e => search(e.currentTarget.value)} onKeyDown={e => {
              if (e.key === 'Escape' && text) { e.preventDefault(); e.stopPropagation(); clear(); }
            }}/>
          {text && <button type="button" aria-label="Clear search" onClick={clear}
            className="absolute inset-y-0 right-0 flex min-w-11 items-center justify-center text-set-dim hover:text-set-text">
            <X size={17} aria-hidden/>
          </button>}
        </div>
      </div>
      {scene !== 'off' && <div className="set-landscape set-mail-scene" aria-hidden data-motion={bot.animate !== false}>
        <div className="set-mail-delivery">
          {bot.enabled !== false && <Mascot config={bot} still
            mood={counts?.active ? 'thinking' : 'idle'}/>}
          {watching || stopped ? <WatchRadar count={watching ? count || 0 : 0}/> :
            <img key={counts?.unread ? 'delivered' : 'waiting'} data-full={!!counts?.unread} alt=""
              width={80} height={52} src={counts?.unread ? delivered : mailbox}/>}
        </div>
      </div>}
    </div>
    <div role="group" aria-label="Filter assignments" className="mt-3 flex flex-wrap gap-1 border-b border-set-border pb-3">
      {(Object.keys(options) as AssignmentFilter[]).map(key => {
        if ((key === 'watching' || key === 'stopped') && filter !== key && !counts?.[key]) return null;
        const [label, Icon] = options[key];
        const current = key === filter;
        return <button type="button" key={key} className={'set-mail-filter ' + (current
          ? 'bg-set-panel2 font-semibold text-set-text' : 'text-set-dim hover:bg-set-panel2/70 hover:text-set-text')}
          onClick={() => choose(key)} aria-pressed={current}>
          <Icon size={16} aria-hidden className={current ? 'text-set-accent' : ''}/>
          {label}{key !== 'stopped' && <span className="sr-only"> assignments</span>}
          {counts && <span className={'tabular-nums ' + (counts[key] && key === 'attention' ? 'text-set-warn'
            : counts[key] && key === 'unread' ? 'text-set-accent' : '')}>{(counts[key] ?? 0).toLocaleString()}</span>}
        </button>;
      })}
      {(watching || filter === 'unread') && <Link className="set-mail-filter text-set-accent hover:underline"
        to={'/app/space/' + spaceId + '/settings?tab=notifications'}>
        <Bell size={16} aria-hidden/>Device alerts
      </Link>}
    </div>
  </div>;
}
