import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, ChevronDown, X } from 'lucide-react';
import GuideMark from './GuideMark';
import { Link, useLocation } from 'react-router-dom';
import { useApp, type Space } from '../../stores/app';
import { activeGuideStep, guideGoals, type GuideGoal } from '../../lib/guideGoals';

const event = 'set:goal-changed';
const keyFor = (user: string, space: string) => 'set-guide:' + user + ':' + space;

export function setGuideGoal(user: string, space: string, id?: GuideGoal['id']) {
  const key = keyFor(user, space);
  try {
    if (id) sessionStorage.setItem(key, id);
    else sessionStorage.removeItem(key);
  } catch { /* In-memory navigation still works. */ }
  window.dispatchEvent(new CustomEvent(event, { detail: { key, id } }));
}

export default function GuideSteps({ space, userId }: { space: Space; userId: string }) {
  const key = keyFor(userId, space.id);
  const [id, setId] = useState(() => { try { return sessionStorage.getItem(key); } catch { return null; } });
  const [collapsed, collapse] = useState(false);
  const paths = useApp(s => s.surfaces.paths);
  const { pathname, search, state } = useLocation();
  const base = '/app/space/' + space.id;
  useEffect(() => {
    const changed = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail?.key !== key) return;
      setId(detail.id ?? null);
      collapse(false);
    };
    window.addEventListener(event, changed);
    return () => window.removeEventListener(event, changed);
  }, [key]);
  useEffect(() => {
    if (id === 'write' && state?.newPage === true && pathname.startsWith(base + '/page/')) {
      setGuideGoal(userId, space.id);
    }
  }, [id, state, pathname, base, userId, space.id]);
  if (!id) return null;
  const goal = guideGoals(space, paths, id).find(item => item.id === id);
  if (!goal) return null;
  const index = activeGuideStep(goal.steps, pathname.slice(base.length).replace(/\/$/, ''), search);
  // Reading a page, taking a lesson, or editing a draft gets the full screen.
  if (index < 0 || (id === 'enable' && index > 0 && !paths)) return null;
  const step = goal.steps[index], next = goal.steps[index + 1], previous = goal.steps[index - 1];
  const stop = () => setGuideGoal(userId, space.id);
  return <aside aria-label="Step-by-step guide" className="max-h-[40dvh] shrink-0 overflow-auto border-b border-set-border bg-set-panel px-4 md:px-7">
    <div className="mx-auto max-w-[68rem]">
      <div className="flex items-center justify-between gap-2">
        <button type="button" aria-expanded={!collapsed} aria-controls="guide-step" onClick={() => collapse(v => !v)}
          className="set-guide-progress inline-flex min-h-11 min-w-0 items-center gap-2 text-left text-sm font-semibold">
          <GuideMark goal={goal.id}/>
          <span className="truncate">{goal.label}</span>
          {goal.steps.length > 1 && <span className="shrink-0 text-xs font-normal text-set-dim">Step {index + 1} of {goal.steps.length}</span>}
          <ChevronDown aria-hidden size={15} className={'shrink-0 ' + (collapsed ? '' : 'rotate-180')}/>
        </button>
        <button type="button" onClick={stop} aria-label="Stop guide" title="Stop guide" className="set-btn-ghost -mr-2 grid size-11 shrink-0 place-items-center p-0">
          <X aria-hidden size={17}/>
        </button>
      </div>
      <div id="guide-step" hidden={collapsed}>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-1 pb-2">
          {step.hint && <p className="min-w-0 flex-1 basis-80 text-sm leading-relaxed text-set-dim" aria-live="polite">
            {step.title !== goal.label && <strong className="font-medium text-set-text">{step.title} · </strong>}{step.hint}
          </p>}
          {/* The form or setting owns navigation until the user finishes it. */}
          {!step.continueInView && <div className="flex flex-wrap items-center gap-x-4 text-sm">
            {previous && !previous.continueInView && <Link className="inline-flex min-h-11 items-center gap-1 hover:underline" to={base + previous.to}>
              <ArrowLeft size={14} aria-hidden/>Back
            </Link>}
            {next ? <Link className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-set-accent hover:underline" to={base + next.to}>
              Next · {next.title}<ArrowRight size={14} aria-hidden/>
            </Link> : <button className="min-h-11 font-semibold text-set-accent hover:underline" type="button" onClick={stop}>Finish guide</button>}
          </div>}
        </div>
      </div>
    </div>
  </aside>;
}
