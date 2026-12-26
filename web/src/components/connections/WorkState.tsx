import { Activity, Ban, CircleAlert, CircleCheck, CircleX, Clock3, MailOpen } from 'lucide-react';
import { states, type Work } from './useAssignments';

const styles = {
  pending: [Clock3, 'text-set-warn'],
  accepted: [MailOpen, 'text-set-accent2'],
  running: [Activity, 'text-set-live'],
  completed: [CircleCheck, 'text-set-ok'],
  declined: [CircleX, 'text-set-err'],
  cancelled: [Ban, 'text-set-dim'],
} as const;

export default function WorkState({ state, pickup, backgroundRun, overdue }: Pick<Work, 'state' | 'pickup' | 'backgroundRun' | 'overdue'>) {
  const stopped = pickup === 'interrupted' || (backgroundRun && state === 'pending');
  const [Icon, color] = stopped || overdue ? [CircleAlert, 'text-set-warn'] as const : styles[state];
  const title = stopped ? 'Needs attention' : overdue ? 'Overdue' : pickup === 'background' ? 'Queued' :
    backgroundRun && state === 'accepted' ? 'In progress' : states[state];
  return <span className={'inline-flex items-center gap-1.5 align-middle font-semibold ' + color}>
    <Icon size={16} className="shrink-0" aria-hidden/>{title}
  </span>;
}
