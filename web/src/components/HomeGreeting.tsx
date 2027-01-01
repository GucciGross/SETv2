import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Compass, Pencil } from 'lucide-react';
import { useApp } from '../stores/app';
import { activeBot, DEFAULT_MASCOT } from '../lib/botLooks';
import { customizeBot } from './BotCustomizer';
import { Portrait } from './bot/Portrait';
import { openGuide } from './onboarding/QuickGuide';

export default function HomeGreeting({ today, spaceName, relaySettings, message, thinking, picker, children }: {
  today: Date; spaceName?: string; relaySettings?: string; message?: string; thinking: boolean; picker: ReactNode; children: ReactNode;
}) {
  const user = useApp(s => s.user);
  const bot = useApp(activeBot);
  const visible = bot.enabled !== false;
  const firstName = user?.name?.trim().split(/\s/)[0];
  const greeting = today.getHours() < 12 ? 'Good morning' : today.getHours() < 18 ? 'Good afternoon' : 'Good evening';

  return <header className="mb-5 min-w-0 sm:mb-7">
    <div className={'-mt-2 mb-2 grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 text-sm text-set-dim' +
      (relaySettings ? ' md:grid-cols-[minmax(0,1fr)_auto_auto]' : '')}>
      {relaySettings && <div className="col-span-full flex min-w-0 flex-wrap items-center gap-x-4 md:col-span-1">
        <bdi className="min-w-0 font-semibold text-set-text [overflow-wrap:anywhere]">{spaceName}</bdi>
        <span className="inline-flex flex-wrap items-center gap-x-3">
          Direct sign-in
          <Link to={relaySettings} className="inline-flex min-h-11 items-center underline underline-offset-4 hover:text-set-text">
            Check Relay status
          </Link>
        </span>
      </div>}
      <div className="flex min-w-0 items-center gap-2 md:gap-3">
        {!relaySettings && <>
          <span className="hidden md:inline">{today.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</span>
          <span className="mr-auto line-clamp-2 min-w-0 break-words md:hidden" title={spaceName}>{spaceName}</span>
          <span aria-hidden className="hidden size-1 shrink-0 rounded-full bg-set-field md:block" />
        </>}
        <button type="button" aria-label="Open quick guide" aria-haspopup="dialog" onClick={openGuide}
          className="inline-flex min-h-11 shrink-0 items-center gap-1.5 font-medium text-set-accent hover:underline">
          <Compass size={15} aria-hidden className="max-[360px]:hidden" /> Quick guide
        </button>
      </div>
      {picker}
    </div>
    <div className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-3">
      <div className="flex min-w-0 flex-1 basis-[23rem] items-center gap-3 sm:gap-5">
        {visible && <button type="button" onClick={customizeBot} aria-label="Customize bot" title="Customize bot"
          aria-haspopup="dialog" className="group relative size-[4.25rem] shrink-0 rounded-[22%] sm:size-24">
          <span aria-hidden className="block size-full overflow-hidden rounded-[inherit] [&>svg]:size-full">
            <Portrait bot={bot} mood={thinking ? 'thinking' : 'idle'}/>
          </span>
          <span aria-hidden className="absolute -bottom-1 -right-1 grid size-6 place-items-center rounded-full border border-set-border bg-set-panel text-set-text group-hover:text-set-accent sm:size-7">
            <Pencil size={13} strokeWidth={2.2}/>
          </span>
        </button>}
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <h1 className="set-display text-balance text-[clamp(1.4rem,6.8vw,2.65rem)]">{greeting}{firstName && ', ' + firstName}</h1>
          {visible && <p className="mt-1.5 min-h-5 text-sm leading-snug text-set-dim sm:text-base" aria-live="polite">
            {message && <><span className="font-semibold text-set-text">{bot.name || DEFAULT_MASCOT.name}</span> · {message}</>}
          </p>}
        </div>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">{children}</div>
    </div>
  </header>;
}
