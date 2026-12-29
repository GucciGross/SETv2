import { BookOpen, Bot, Check, ChevronRight, Compass, Files, KeyRound, Plug, NotebookPen, Settings2, X } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApp, type Space, type User } from '../../stores/app';
import { activeBot } from '../../lib/botLooks';
import { rememberWorkspace, savedWorkspace } from '../../lib/workspaceNavigation';
import { chooseSurface } from '../../lib/surfaces';
import { guideGoals, type GuideGoal } from '../../lib/guideGoals';
import GuideMark from './GuideMark';
import { BotButton, customizeBot } from '../BotCustomizer';

export function openGuide() {
  useApp.setState(s => ({ guideOpenFor: s.user ? { userId: s.user.id } : null }));
}

interface Props {
  user: User;
  space: Space;
  guided: boolean;
  setGuided: (enabled: boolean) => void;
  onSetup: () => void;
  onStarter?: () => void;
  onFinish: (destination?: string, goal?: GuideGoal['id']) => void;
}

export default function QuickGuide({ user, space, guided, setGuided, onSetup, onStarter, onFinish }: Props) {
  const spaces = useApp(s => s.spaces);
  const botHidden = useApp(s => activeBot(s).enabled === false);
  const paths = useApp(s => s.surfaces.paths);
  const navigate = useNavigate();
  const first = !user.onboarding?.welcomed;
  const [saved, setSaved] = useState(() => savedWorkspace(user.id));
  const [storageError, setStorageError] = useState(false);
  function choose(id: string) {
    const ok = rememberWorkspace(user.id, id);
    if (ok) setSaved(id);
    setStorageError(!ok);
  }
  const role = space.roleNames?.[0]?.name || (space.procedureManager ? 'Manager' : space.role);
  const goals = guideGoals(space, paths);
  const connections = goals.filter(g => g.id === 'agent' || g.id === 'api');
  const start = (goal: GuideGoal) => onFinish(goal.steps[0].to, guided ? goal.id : undefined);

  return <>
    <div className="set-guide-heading">
      <BotButton size={46} />
      <div className="min-w-0 flex-1">
        <h2 id="welcome-heading" tabIndex={-1} className="set-display text-[clamp(1.25rem,5.4vw,1.875rem)] focus:outline-none">
          {first ? 'Welcome to SET' : 'Quick guide'}
        </h2>
      </div>
      <button type="button" aria-label="Close guide" onClick={() => onFinish()}
        className="set-btn-ghost -mr-2 grid size-11 shrink-0 place-items-center p-0"><X size={19} /></button>
    </div>
    <div className="mt-3">
      <div className="mb-1.5 flex items-baseline justify-between gap-2 text-sm">
        {spaces.length > 1 ? <label htmlFor="guide-workspace" className="shrink-0 font-semibold">Workspace</label>
          : <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">{space.name}</span>}
        <span className="truncate text-[13px] capitalize text-set-dim">{role}</span>
      </div>
      {spaces.length > 1 && <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <select id="guide-workspace" className="set-input min-h-11 min-w-0 flex-[1_1_12rem] truncate pr-6 text-base font-medium sm:text-sm"
          aria-label="Choose workspace" value={space.id} onChange={e => {
            choose(e.target.value);
            navigate('/app/space/' + e.target.value);
          }}>
          {spaces.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        {saved === space.id
          ? <span role="status" className="text-center text-[.8125rem] leading-tight text-set-dim">
            <span className="min-[360px]:block"><Check size={15} aria-hidden className="mr-1 inline align-text-bottom"/>Default</span> on this device
          </span>
          : <button type="button" className="min-h-11 text-[.8125rem] leading-tight text-set-accent hover:underline"
            onClick={() => choose(space.id)}>
            <span className="min-[360px]:block font-medium">Make default</span> on this device
          </button>}
      </div>}
      {storageError && <p className="mt-2 text-sm text-set-warn" role="alert">This browser couldn’t save your choice.</p>}
    </div>

    <div className="set-guide-start mb-1 mt-3 flex flex-wrap items-center gap-2 sm:mb-3 sm:mt-4 sm:gap-3">
      {(space.role === 'owner' || space.role === 'editor' || space.permissions?.includes('drafts')) &&
        <button type="button" className="set-btn-primary inline-flex min-h-11 w-full items-center justify-center gap-2 px-2"
          aria-label="Write a private note" onClick={() => { chooseSurface(user.id, space.id, 'notes'); onFinish('/notes/new'); }}>
          <NotebookPen size={18} aria-hidden /><span><span className="set-guide-long">Write a </span>private note</span>
        </button>}
      <button type="button" className="set-btn inline-flex min-h-11 flex-1 items-center justify-center gap-2 whitespace-nowrap px-2"
        aria-label={first ? 'Take the tour' : 'Replay tour'} onClick={() => onFinish('tour')}>
        <Compass size={18} aria-hidden /><span><span className="set-guide-long">{first ? 'Take the ' : 'Replay '}</span>tour</span>
      </button>
      <button type="button" className="set-btn-ghost min-h-11 px-2" aria-label={first ? 'Skip for now' : 'Close'} onClick={() => onFinish()}>
        {first ? <>Skip<span className="set-guide-long"> for now</span></> : 'Close'}
      </button>
    </div>
    <div className="mb-1 flex flex-wrap items-center justify-between gap-x-3">
      <h3 className="text-base font-semibold">Choose a goal</h3>
      <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
        <input type="checkbox" className="size-4 accent-set-accent" checked={guided} onChange={e => setGuided(e.target.checked)}/>
        Show steps as I go
      </label>
    </div>
    <div className="divide-y divide-set-border border-y border-set-border">
      {goals.filter(g => !connections.includes(g)).map(goal => (
        <button key={goal.id} type="button" className="set-guide-choice" aria-label={goal.label}
          aria-describedby={goal.id === 'assign' ? 'set-agent-location' : undefined} onClick={() => start(goal)}>
          <GuideMark goal={goal.id}/>
          <span className="min-w-0 flex-1 text-sm font-semibold">{goal.label}
            {goal.id === 'assign' && <span id="set-agent-location" className="block text-xs font-normal text-set-dim [@media(max-height:44rem)]:sr-only">
              Get replies with your browser closed
            </span>}
          </span>
          <ChevronRight size={16} className="shrink-0 text-set-dim" aria-hidden />
        </button>
      ))}
      {!!connections.length && <div className="set-guide-connections" role="group" aria-label="Connect an app or script">
        {connections.map(goal => {
          const Icon = goal.id === 'agent' ? Plug : KeyRound;
          return <button key={goal.id} type="button" onClick={() => start(goal)}>
            <Icon size={17} aria-hidden/>{goal.label}
          </button>;
        })}
      </div>}
    </div>
    <div className="set-guide-tools -mb-2 mt-2 text-[.8125rem] font-medium text-set-dim">
      {onStarter && <button type="button" onClick={onStarter}>
        <Files size={16} aria-hidden /> Starter pages
      </button>}
      {botHidden && <button type="button" onClick={customizeBot} aria-haspopup="dialog">
        <Bot size={16} aria-hidden /> Customize bot
      </button>}
      <button type="button" onClick={() => onFinish('/docs')}>
        <BookOpen size={16} aria-hidden /> Search help
      </button>
      <button type="button" onClick={onSetup}>
        <Settings2 size={16} aria-hidden /> AI setup
      </button>
    </div>
  </>;
}
