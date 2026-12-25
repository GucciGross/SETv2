import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, X } from 'lucide-react';
import { activeBot, type MascotConfig } from '../lib/botLooks';
import { type TaskList } from '../lib/learningCalendar';
import { nextLearningTask } from '../lib/nextLearningTask';
import { useProcedureSchedule, useScheduleRefresh } from '../lib/procedureSchedule';
import { useApiResource } from '../lib/useApiResource';
import { useApp } from '../stores/app';
import Mascot from './Mascot';
import MilestoneStamp, { type StampKind } from './bot/MilestoneStamp';

function useLearningBot(spaceId: string) {
  return useApp(s => {
    const bot = activeBot(s);
    return s.user && s.currentSpaceId === spaceId && s.surfaces.paths &&
      bot.enabled !== false && bot.milestones !== false ? bot : null;
  });
}

function Cheer({ bot, size }: { bot: MascotConfig; size: number }) {
  const [still, setStill] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setStill(true), 1800);
    return () => clearTimeout(timer);
  }, []);
  return <span className="shrink-0" aria-hidden>
    <Mascot config={bot} size={size} mood="celebrating" still={still}/>
  </span>;
}

// Mid-path, keep the learner's existing next-lesson link and skip both reads.
export function LessonCheer({ spaceId }: { spaceId: string }) {
  const bot = useLearningBot(spaceId);
  return bot && <Cheer bot={bot} size={40}/>;
}

type Suggestions = { spaceId: string; finishedId?: string; actionUrl?: string };

function SuggestNext({ spaceId, finishedId, actionUrl }: Suggestions) {
  const tasks = useApiResource<TaskList>(`/spaces/${spaceId}/mytasks`);
  useScheduleRefresh(tasks.reload);
  const schedule = useProcedureSchedule(spaceId);
  if (tasks.loading || schedule.loading) return <span className="text-set-dim">Checking your tasks…</span>;
  if (tasks.error || schedule.error || !tasks.data || !Array.isArray(tasks.data.paths) ||
      !schedule.data || !Array.isArray(schedule.data.tasks)) {
    return <span className="text-set-dim">Couldn’t check your tasks.{' '}
      <button type="button" className="min-h-11 font-medium underline underline-offset-4"
        onClick={() => { tasks.reload(); schedule.reload(); }}>Try again</button>
    </span>;
  }
  const next = nextLearningTask(spaceId, tasks.data, schedule.data.tasks, finishedId);
  if (!next) return <span className="text-set-dim">No more tasks due right now.</span>;
  // A daily round already has its own Continue practice action. A path-
  // scoped practice link can be a different destination, even on this screen.
  if (next.url === actionUrl) return <span className="text-set-dim">Up next · {next.title}</span>;
  return <Link className="group inline-flex min-h-11 max-w-full flex-wrap items-center gap-x-3 py-1" to={next.url}>
    <span className="text-set-dim">Up next · {next.title}</span>
    <span className="inline-flex min-w-0 items-center gap-1 font-semibold text-set-accent underline-offset-4 group-hover:underline">
      {next.action}<ArrowRight size={15} className="shrink-0" aria-hidden/>
    </span>
  </Link>;
}

export function PathMilestone({ spaceId, pathId, count }: { spaceId: string; pathId: string; count: number }) {
  const message = count === 1 ? 'You finished the path!' :
    count === 2 ? 'You finished both lessons!' : `You finished all ${count} lessons!`;
  return <LearningMilestone kind="path" spaceId={spaceId} finishedId={pathId} message={message}/>;
}

// Mount only after a confirmed save. No global listener or persisted event can
// replay a celebration when the learner opens an old receipt or changes spaces.
export default function LearningMilestone({ spaceId, message, finishedId, kind, actionUrl }: Suggestions & {
  kind: StampKind; message: string;
}) {
  const bot = useLearningBot(spaceId);
  const [dismissed, setDismissed] = useState(false);
  if (!bot || dismissed) return null;
  return <aside aria-label="Learning milestone" className="set-milestone">
    <div className="set-milestone-body" data-kind={kind} data-cheer={bot.animate !== false}>
      <MilestoneStamp bot={bot} kind={kind}/>
      <div className="contents" aria-live="polite">
        <p className="set-milestone-text"><span className="text-set-dim">{bot.name} · </span>{message}</p>
        <div className="set-milestone-next">
          <SuggestNext spaceId={spaceId} finishedId={finishedId} actionUrl={actionUrl}/>
        </div>
      </div>
      <button type="button" className="set-milestone-close set-btn-ghost grid size-11 place-items-center"
        aria-label="Dismiss milestone" onClick={() => setDismissed(true)}><X size={16}/></button>
    </div>
  </aside>;
}
