import { Activity, Ban, CircleCheck, CircleX, Clock3, MailOpen } from 'lucide-react';
import { states, type Work } from './useAssignments';

const styles = {
  pending: [Clock3, 'text-set-warn'],
  accepted: [MailOpen, 'text-set-accent2'],
  running: [Activity, 'text-set-live'],
  completed: [CircleCheck, 'text-set-ok'],
  declined: [CircleX, 'text-set-err'],
  cancelled: [Ban, 'text-set-dim'],
} as const;

export default function WorkState({ state, pickup, backgroundRun }: Pick<Work, 'state' | 'pickup' | 'backgroundRun'>) {
  const [Icon, color] = styles[state];
  const title = pickup === 'interrupted' || (backgroundRun && state === 'pending') ? 'Needs attention' : pickup === 'background' ? 'Queued' :
    backgroundRun && state === 'accepted' ? 'In progress' : states[state];
  return <span className={'inline-flex items-center gap-1.5 align-middle font-semibold ' + color}>
    <Icon size={16} className="shrink-0" aria-hidden/>{title}
  </span>;
}
