import { driver, type DriveStep } from 'driver.js';
import { flushSync } from 'react-dom';
import 'driver.js/dist/driver.css';
import { api } from './api';
import { useApp } from '../stores/app';
import { COPILOT_TOGGLE_SELECTOR, isSetCopilotOpen } from './copilotLauncher';

let active: ReturnType<typeof driver> | undefined;

export function stopTour() {
  active?.destroy();
}

function revealSidebar(detail: boolean) {
  window.dispatchEvent(new CustomEvent('set:tour-sidebar', { detail }));
}

/** Keep every stop on a real, reachable control. Studio groups can be collapsed
 * and Learning Paths is optional. No account or workspace text goes into driver HTML. */
function visibleSteps(sidebar: HTMLElement): DriveStep[] {
  const { currentSpaceId, spaces, surfaces } = useApp.getState();
  const space = spaces.find(s => s.id === currentSpaceId);
  const editor = space?.role === 'owner' || space?.role === 'editor';
  const canWrite = editor || space?.permissions?.includes('pages');
  const steps: DriveStep[] = [];
  function stop(id: string, title: string, description: string) {
    const element = sidebar.querySelector<HTMLElement>('[data-tour="' + id + '"]');
    if (!element?.getClientRects().length) return;
    steps.push({ element, popover: { title, description, side: 'right', align: 'center' } });
  }

  stop('space-switcher', 'Check your workspace', spaces.length > 1
    ? 'Switch teams to see their pages and assignments. SET remembers your choice on this device.'
    : 'If you join another workspace, switch here.');
  stop('mode', 'Choose your tools', 'Switch from Simple to Studio for Graph, Databases and more.');
  stop('home', 'Start at Home', surfaces.paths
    ? 'Resume a lesson or check deadlines. Select your bot to customize it.'
    : 'Find open tasks and recent pages. Select your bot to customize it.');
  stop('inbox', 'Catch up in Inbox', 'Check mentions and assignments. Mark an update unread to save it for later.');
  stop('tasks', 'Find your work', surfaces.paths
    ? 'My Tasks lists assignments and to-dos. Open a lesson to resume it.'
    : 'Select a task to open its page.');
  stop('pages', canWrite ? 'Write a page' : 'Read shared pages', canWrite
    ? 'Choose New page. SET saves as you write.'
    : 'Browse team guides or search for a topic.');
  if (surfaces.paths) {
    stop('paths', editor ? 'Build a learning path' : 'Explore learning paths', editor
      ? 'Order pages with New path or turn a document into lessons with Import training. Review before you assign.'
      : space?.procedureManager
        ? 'Check Team follow-up for your groups’ approved procedures.'
        : 'Open a path to see completed lessons and your next step.');
  } else {
    stop('notebooks', 'Find study materials', 'Each notebook groups sources for one subject.');
  }
  stop('connections', 'Connect an app', 'Connect an agent, create an API key or review access.');
  stop('guide', 'Come back anytime', 'Quick guide lets you replay the tour, try a goal or customize your bot.');
  return steps;
}

/** The guide, checklist and Copilot all run this tour locally. */
export function startTour(): { started: boolean; steps: number; error?: string } {
  const sidebar = document.querySelector<HTMLElement>('[data-tour-sidebar]');
  if (!sidebar || document.querySelector('dialog[open]')) {
    return { started: false, steps: 0, error: 'Open a workspace and close any dialog before starting the tour.' };
  }
  stopTour();
  const user = useApp.getState().user;
  const scroll = sidebar.querySelector<HTMLElement>('.set-sidebar-scroll');
  const previousTop = scroll?.scrollTop ?? 0;
  const previousFocus = document.activeElement;
  const restore = () => {
    active = undefined;
    revealSidebar(false);
    requestAnimationFrame(() => {
      if (active) return;
      if (scroll) scroll.scrollTop = previousTop;
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected && previousFocus !== document.body) {
        previousFocus.focus({ preventScroll: true });
      }
    });
  };
  try {
    const toggle = document.querySelector<HTMLButtonElement>(COPILOT_TOGGLE_SELECTOR);
    if (toggle && isSetCopilotOpen(toggle)) toggle.click();
    // Measure after React renders the expanded rail or phone drawer.
    flushSync(() => revealSidebar(true));
    const steps = visibleSteps(sidebar);
    if (!steps.length) throw new Error('No tour controls found on this screen.');
    active = driver({
      showProgress: true, progressText: '{{current}} of {{total}}',
      nextBtnText: 'Next', prevBtnText: 'Back', doneBtnText: 'Done',
      allowClose: true, disableActiveInteraction: true, overlayClickBehavior: 'close',
      animate: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      duration: 180, stagePadding: 4, stageRadius: 10,
      overlayColor: 'rgb(4, 6, 12)', overlayOpacity: .7,
      popoverClass: 'set-tour-popover',
      onHighlightStarted: element => {
        if (element && scroll?.contains(element)) element.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      },
      onPopoverRender: popover => {
        popover.closeButton.setAttribute('aria-label', 'Exit tour');
        popover.wrapper.setAttribute('aria-live', 'polite');
        // Driver focuses the first DOM button (Close) after this hook. Let
        // Enter advance the tour and keep Escape and Tab available throughout.
        queueMicrotask(() => popover.nextButton.focus({ preventScroll: true }));
      },
      onDoneClick: (_, __, { driver }) => {
        driver.destroy();
        if (!user || user.onboarding?.tourDone || useApp.getState().user?.id !== user.id) return;
        void api.put('/users/onboarding', { tourDone: true }).then(() => {
          useApp.setState(s => s.user?.id === user.id
            ? { user: { ...s.user, onboarding: { ...s.user.onboarding, tourDone: true } } } : s);
        }).catch(() => { /* A missing completion flag never blocks replay. */ });
      },
      onDestroyed: restore,
      steps,
    });
    active.drive();
    return { started: true, steps: steps.length };
  } catch (error) {
    if (active?.isActive()) stopTour();
    else restore();
    return { started: false, steps: 0, error: error instanceof Error ? error.message : String(error) };
  }
}
