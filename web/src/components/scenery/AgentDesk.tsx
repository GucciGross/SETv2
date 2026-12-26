import type { ReactNode } from 'react';
import { Activity, Ban, Check, CircleAlert, Ellipsis, MailOpen, Pause, Plug, Radar, Radio } from 'lucide-react';
import { useApp } from '../../stores/app';
import { activeBot, type BotLook } from '../../lib/botLooks';
import Mascot from '../Mascot';
import GuideMark from '../onboarding/GuideMark';
import './desk.css';

const signals = {
  watching: Radar, listening: Radio, idle: Plug, waiting: Ellipsis, verified: Check, issue: CircleAlert, paused: Pause,
  pending: Ellipsis, accepted: MailOpen, running: Activity, completed: Check, declined: CircleAlert, cancelled: Ban,
} as const;
export type Signal = keyof typeof signals;

/** The screen mirrors the state beside it. A member can customize one
 * installation without changing the guide or the global display settings. */
export function AgentDesk({ signal, preview, children, look }: {
  signal: Signal; preview?: 'read' | 'study' | 'tasks' | 'access'; children: ReactNode; look?: BotLook | null;
}) {
  const personal = useApp(activeBot);
  const bot = look ? { ...personal, ...look } : personal;
  const Symbol = signals[signal];
  const success = signal === 'verified' || signal === 'completed';
  const waiting = signal === 'waiting' || signal === 'pending' || signal === 'running';
  const showBot = bot.enabled !== false && (signal === 'watching' || signal === 'idle' || signal === 'listening' || waiting || success || signal === 'accepted');
  return <div className="set-desk">
    <div className="set-desk-copy">{children}</div>
    <div aria-hidden className="set-desk-view" data-signal={signal} data-motion={bot.animate !== false}>
      <div className="set-desk-print">
        <div key={preview ?? signal} className="set-desk-screen">
          {showBot && <Mascot config={bot} still mood={waiting ? 'thinking' : success ? 'celebrating' : 'idle'}/>}
          {preview ? <GuideMark goal={preview}/> : (!showBot || signal !== 'idle') && <Symbol strokeWidth={3} />}
        </div>
      </div>
    </div>
  </div>;
}
