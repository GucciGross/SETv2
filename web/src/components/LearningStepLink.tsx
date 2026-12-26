import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, BookOpen, Repeat2 } from 'lucide-react';
import { useApp } from '../stores/app';
import { Landscape, useHomeScene } from './scenery/Landscape';
import { dueInfo } from '../lib/learningCalendar';
import { parseLearningStep } from '../lib/learningStep';

function LearningScene({ spaceId, progress, children }: { spaceId: string; progress?: [number, number]; children: ReactNode }) {
  const userId = useApp(s => s.user?.id);
  const { scene } = useHomeScene(userId ?? '', spaceId);
  return <div className="set-learning-scene">
    <Landscape scene={scene} progress={progress}>{children}</Landscape>
  </div>;
}

export default function LearningStepLink({ spaceId, result, scenic }: { spaceId: string; result: unknown; scenic?: boolean }) {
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
  const content = <>
    <Icon size={17} aria-hidden className="shrink-0 text-set-accent" />
    <span className="min-w-0 flex-1">
      <span className="block font-semibold underline-offset-4 group-hover:underline">{title}</span>
      <span className="mt-1 block text-set-dim">{detail}</span>
    </span>
    <ArrowRight size={16} aria-hidden className="shrink-0" />
  </>;
  const style = 'flex min-h-11 min-w-0 items-center gap-3 py-1 text-sm [overflow-wrap:anywhere]';
  return <Link to={step.url} className={'group ' + (scenic ? 'block rounded-2xl' : style)}>
    {scenic ? <LearningScene spaceId={spaceId} progress={practice ? undefined : [step.done, step.total]}>
      <div className={style}>{content}</div>
    </LearningScene> : content}
  </Link>;
}
