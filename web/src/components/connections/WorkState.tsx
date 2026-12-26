import { Activity, Ban, BellOff, CircleAlert, CircleCheck, CircleX, Clock3, MailOpen, Radar } from 'lucide-react';
import { states, type Work } from './useAssignments';

const styles = {
  pending: [Clock3, 'text-set-warn'],
  accepted: [MailOpen, 'text-set-accent2'],
  running: [Activity, 'text-set-live'],
  completed: [CircleCheck, 'text-set-ok'],
  declined: [CircleX, 'text-set-err'],
  cancelled: [Ban, 'text-set-dim'],
} as const;

export default function WorkState({ state, pickup, backgroundRun, overdue, watching, watchStopped, watchUpdate }:
  Pick<Work, 'state' | 'pickup' | 'backgroundRun' | 'overdue' | 'watching' | 'watchStopped' | 'watchUpdate'>) {
  if (watchStopped) return <span className="inline-flex items-center gap-1.5 align-middle text-set-dim">
    <BellOff size={16} aria-hidden/>Watch stopped
  </span>;
  if (state === 'completed' && (watching || watchUpdate)) return <span className="inline-flex items-center gap-1.5 align-middle font-semibold text-set-accent">
    <Radar size={16} aria-hidden/>{watchUpdate ? 'Watch update' : 'Watching'}
  </span>;
  const stopped = pickup === 'interrupted' || (backgroundRun && state === 'pending');
  const [Icon, color] = stopped || overdue ? [CircleAlert, 'text-set-warn'] as const : styles[state];
  const title = stopped ? 'Needs attention' : overdue ? 'Overdue' : pickup === 'background' ? 'Queued' :
    backgroundRun && state === 'accepted' ? 'In progress' : states[state];
  return <span className={'inline-flex items-center gap-1.5 align-middle font-semibold ' + color}>
    <Icon size={16} className="shrink-0" aria-hidden/>{title}
  </span>;
}
