import type { ReactNode } from 'react';
import { activeBot, type BotLook } from '../../lib/botLooks';
import { useApp } from '../../stores/app';
import { Portrait } from '../bot/Portrait';

// The installation name is always in the text. Hidden bots leave the
// original status marker and the member's private nickname in place.
export function AgentMark({ look, fallback, compact }: {
  look?: BotLook | null; fallback?: ReactNode; compact?: boolean;
}) {
  const visible = useApp(s => activeBot(s).enabled !== false);
  if (!visible || !look) return <>{fallback}</>;
  return <span aria-hidden className={'inline-block shrink-0 overflow-hidden border border-set-border [&>svg]:h-full [&>svg]:w-full '
    + (compact ? 'size-7 rounded-lg' : 'size-11 rounded-xl')}>
    <Portrait bot={look} mood="idle" still/>
  </span>;
}

export function agentLabel(name: string, look?: BotLook | null) {
  return look && look.name !== name ? name + ' · ' + look.name : name;
}
