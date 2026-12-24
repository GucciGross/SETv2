import { Link } from 'react-router-dom';
import { ArrowRight, BookOpen, Repeat2 } from 'lucide-react';
import { dueInfo } from '../lib/learningCalendar';
import { parseLearningStep } from '../lib/learningStep';

export default function LearningStepLink({ spaceId, result }: { spaceId: string; result: unknown }) {
  const data = parseLearningStep(spaceId, result);
  const step = data?.step;
  if (!step) return <p className="text-sm text-set-dim">
    {data ? 'No lesson or practice is ready for this agent.' : 'This suggestion is unavailable.'}{' '}
    <Link to={'/app/space/' + spaceId + '/tasks'} className="font-medium text-set-accent underline">Check My Tasks</Link>
  </p>;
  const practice = step.kind === 'practice';
  const Icon = practice ? Repeat2 : BookOpen;
  const title = practice ? 'Open practice' : step.lesson || step.title || 'Open lesson';
  const detail = practice ? step.due + (step.due === 1 ? ' review due' : ' reviews due') : [
    step.title !== title && step.title,
    step.kind === 'assigned_edition' ? 'Edition ' + step.editionNumber : step.kind === 'self_study' ? 'At your own pace' : 'Assigned',
    step.done + '/' + step.total + ' complete',
    'dueDate' in step && step.dueDate && dueInfo(step.dueDate, true).label,
  ].filter(Boolean).join(' · ');
  return <Link to={step.url} className="group flex min-h-11 min-w-0 items-center gap-3 py-1 text-sm [overflow-wrap:anywhere]">
    <Icon size={17} aria-hidden className="shrink-0 text-set-accent" />
    <span className="min-w-0 flex-1">
      <span className="block font-semibold underline-offset-4 group-hover:underline">{title}</span>
      <span className="mt-1 block text-set-dim">{detail}</span>
    </span>
    <ArrowRight size={16} aria-hidden className="shrink-0" />
  </Link>;
}
