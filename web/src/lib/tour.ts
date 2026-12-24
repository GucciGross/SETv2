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
    ? 'Choose your team here to see its pages and assignments. SET remembers your choice on this device.'
    : 'This is where you’re working. If you join another workspace, use this menu to switch between them.');
  stop('mode', 'Choose your tools', 'Simple keeps everyday tools in view. Switch to Studio for more tools like Graph and Databases. Your work stays in place.');
  stop('home', 'Start at Home', surfaces.paths
    ? 'Come back here to see what’s due and pick up your next lesson. Select the bot by your greeting to change its look.'
    : 'Come back here for open tasks and recent pages. You can personalize the bot beside your greeting.');
  stop('inbox', 'Catch up in Inbox', 'Open unread mentions and assignments here. Use the envelope to mark an update read or unread.');
  stop('tasks', 'Find your work', surfaces.paths
    ? 'My Tasks brings your assignments and to-do list together. Open an assignment to start or resume it.'
    : 'My Tasks collects your open to-dos. Select a task to jump back to its page.');
  stop('pages', canWrite ? 'Write a page' : 'Read shared pages', canWrite
    ? 'Open Pages, then choose New page. Give your note a title and type your first line. SET saves as you write.'
    : 'Open Pages to read your team’s notes and guides. Use Search workspace to find a specific topic.');
  if (surfaces.paths) {
    stop('paths', editor ? 'Build a learning path' : 'Explore learning paths', editor
      ? 'Use New path to put pages in order, or Import training to turn a document into lessons. Review the path before assigning it.'
      : space?.procedureManager
        ? 'Open Team follow-up to find approved procedures for the groups you manage.'
        : 'A path puts lessons in order. Pick one to see its steps and what you’ve already finished.');
  } else {
    stop('notebooks', 'Find study materials', 'Notebooks group sources and study materials by subject. Open one to read its sources together.');
  }
  stop('connections', 'Connect an app', 'Choose Guided setup for an MCP client. The API tab has keys for scripts. My access lists your connections.');
  stop('guide', 'Come back anytime', 'Open Quick guide to replay the tour, pick a goal or customize your bot. You can also find it beside your greeting on Home.');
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
