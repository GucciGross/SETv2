import { ArrowRight, BookOpen, Bot, ChevronRight, Compass, FileText, GraduationCap, ListChecks, Plug, Settings2, Users, X } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApp, type Space, type User } from '../../stores/app';
import { rememberWorkspace, savedWorkspace } from '../../lib/workspaceNavigation';
import { BotButton, customizeBot } from '../BotCustomizer';

export function openGuide() {
  useApp.setState(s => ({ guideOpenFor: s.user?.id ?? null }));
}

interface Props {
  user: User;
  space: Space;
  onSetup: () => void;
  onFinish: (destination?: string) => void;
}

export default function QuickGuide({ user, space, onSetup, onFinish }: Props) {
  const spaces = useApp(s => s.spaces);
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
  const editor = space.role === 'owner' || space.role === 'editor';
  const write = editor || space.permissions?.includes('pages');
  const manage = space.role === 'owner' || space.permissions?.includes('surfaces');
  const role = space.roleNames?.[0]?.name || (space.procedureManager ? 'Manager' : space.role);
  const personal = space.kind === 'personal';
  const teamAvailable = personal && spaces.some(s => s.kind === 'team');
  const shortcuts = [
    { icon: ListChecks, title: 'Find my work', to: '/tasks', detail: paths
      ? 'Open My Tasks to see assignments and resume a lesson.'
      : 'Open My Tasks to see your to-do list.' },
    ...(paths && space.procedureManager ? [
      { icon: Users, title: 'Team follow-up', to: '/paths?alignment', detail: 'Find approved procedures for the groups you manage.' },
    ] : []),
    write
      ? { icon: FileText, title: 'Write a page', to: '/pages', detail: 'Choose New page to start a note or a team guide.' }
      : { icon: FileText, title: 'Read a page', to: '/pages', detail: 'Browse the notes and guides shared in this workspace.' },
    ...(paths && !space.procedureManager ? [editor
      ? { icon: GraduationCap, title: 'Create training', to: '/paths?import', detail: 'Import notes, slides or a document to draft lessons.' }
      : { icon: GraduationCap, title: 'Explore learning paths', to: '/paths', detail: 'Browse lessons you can take at your own pace.' }]
      : !paths ? [manage
        ? { icon: GraduationCap, title: 'Set up training', to: '/settings?tab=surfaces', detail: 'Turn on Learning Paths to create and assign lessons.' }
        : { icon: BookOpen, title: 'Explore notebooks', to: '/notebooks', detail: 'Find sources and study materials by subject.' }] : []),
    { icon: Plug, title: 'Connect an agent or script',
      to: '/settings?tab=mcp', detail: 'Set up MCP, test an API key or review your connected apps.' },
  ];

  return <>
    <div className="flex items-center gap-2 sm:gap-3">
      <BotButton size={46} label="Edit bot appearance" />
      <div className="min-w-0 flex-1">
        <h2 id="welcome-heading" tabIndex={-1} className="set-display text-[clamp(1.25rem,6.5vw,2rem)] focus:outline-none">
          {first ? 'Welcome to SET' : 'Quick guide'}
        </h2>
      </div>
      <button type="button" aria-label="Close guide" onClick={() => onFinish()}
        className="set-btn-ghost -mr-2 grid size-11 shrink-0 place-items-center p-0"><X size={19} /></button>
    </div>
    <p className="mt-2 text-sm leading-snug text-set-dim">Each workspace has its own pages, tasks and learning materials.</p>

    <div className="mt-5">
      <div className="mb-1.5 flex items-baseline justify-between gap-2 text-sm">
        <span className="shrink-0 font-semibold">{spaces.length > 1 ? 'Choose workspace' : 'Your workspace'}</span>
        <span className="truncate text-[13px] capitalize text-set-dim">{personal ? 'Personal · ' : ''}{role}</span>
      </div>
      {spaces.length > 1 ? <select className="set-input min-h-11 truncate pr-6 text-base font-medium sm:text-sm"
        aria-label="Choose workspace" value={space.id} onChange={e => {
          choose(e.target.value);
          navigate('/app/space/' + e.target.value);
        }}>
        {spaces.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select> : <p className="text-base font-semibold">{space.name}</p>}
      {teamAvailable && <p className="mt-2 text-sm leading-snug text-set-dim">
        Expecting an assignment? Choose your team above.
      </p>}
      {spaces.length > 1 && <div className="flex min-h-11 items-center text-sm" role="status">
        {storageError ? <span className="text-set-warn">This browser couldn’t save your choice.</span>
          : saved === space.id ? <span className="text-set-dim">This workspace opens after sign-in on this device.</span>
          : <button type="button" className="min-h-11 font-medium text-set-accent hover:underline" onClick={() => choose(space.id)}>
            Open here after sign-in on this device
          </button>}
      </div>}
    </div>

    <div className="my-4 flex flex-wrap items-center gap-1.5 sm:my-5 sm:gap-3">
      <button type="button" className="set-btn-primary inline-flex min-h-11 flex-1 items-center justify-center gap-2 whitespace-nowrap px-2"
        onClick={() => onFinish('tour')}><Compass size={18} aria-hidden /> {first ? 'Take the tour' : 'Replay tour'}</button>
      <button type="button" className="set-btn-ghost min-h-11 px-2" onClick={() => onFinish()}>{first ? 'Skip for now' : 'Close'}</button>
    </div>
    <h3 className="mb-1.5 text-sm font-semibold">Jump straight in</h3>
    <div className="divide-y divide-set-border border-y border-set-border">
      {shortcuts.map(({ icon: Icon, title, to, detail }) => (
        <button key={to} type="button" className="group flex w-full items-center gap-3 py-3 text-left" onClick={() => onFinish(to)}>
          <Icon size={19} className="shrink-0 text-set-accent" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold group-hover:underline">{title}</span>
            <span className="mt-0.5 block text-[13px] leading-snug text-set-dim">{detail}</span>
          </span>
          <ChevronRight size={16} className="shrink-0 text-set-dim group-hover:text-set-text" aria-hidden />
        </button>
      ))}
    </div>
    <div className="-mb-2 mt-2 flex flex-wrap items-center justify-between gap-x-2 text-[13px] font-medium text-set-dim">
      <button type="button" onClick={customizeBot} aria-haspopup="dialog" className="inline-flex min-h-11 items-center gap-1.5 hover:text-set-text">
        <Bot size={16} aria-hidden /> Customize bot
      </button>
      <button type="button" onClick={onSetup} className="inline-flex min-h-11 items-center gap-1.5 hover:text-set-text">
        <Settings2 size={16} aria-hidden />{editor && !user.onboarding?.seededSpaces?.includes(space.id) ? 'Starter pages & AI' : 'AI setup'}
        <ArrowRight size={14} aria-hidden />
      </button>
    </div>
  </>;
}
