import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MessageSquarePlus, PanelRightClose, PanelRightOpen } from 'lucide-react';
import {
  CopilotPopup,
  CopilotChatUserMessage,
  CopilotChatAssistantMessage,
  useAgent,
  UseAgentUpdate,
  useCopilotChatConfiguration,
} from '@copilotkit/react-core/v2';
import { useApp } from '../stores/app';
import { GuideTools } from './copilot/GuideTools';
import { SetToolRenderers } from './copilot/ToolRenderers';
import { ApprovalProvider, RecentActions, SetToolCallsView } from './copilot/ApprovalWatcher';
import { askAgent, GUIDE_AGENT } from '../lib/copilot';
import { closeSetCopilot, openSetCopilot } from '../lib/copilotLauncher';
import { CopilotModeControls, useCopilotInteraction } from './copilot/CopilotDock';
import CopilotVoiceSurface from './copilot/CopilotVoiceSurface';
import AIConnectionButton from './copilot/AIConnectionButton';
import Mascot, { DEFAULT_MASCOT } from './Mascot';
import { BotButton, customizeBot } from './BotCustomizer';
import { startTour } from '../lib/tour';
import { Link, useLocation } from 'react-router-dom';
import { assistantStarters, welcome } from '../lib/assistant';
import { useHomeShortcut } from '../lib/homeShortcut';

/**
 * THE SET copilot — one overlay and one thread on every view. The application
 * dock and the in-chat controls share voice/text state; the stock toggle remains
 * the compatibility bridge for tours and programmatic opening. It's the onboarding
 * companion and the workspace assistant in one: it sees the current screen,
 * writes into the open note, spotlights UI, runs the tour, navigates — and has
 * the full server toolkit (pages, notebooks, decks) with approvals.
 *
 * Thread handling: we never pass a `threadId` prop. CopilotKit keeps an
 * uncontrolled thread per mount, which is exactly right — the id is stable for
 * the component's life, so messages survive open/close, and the welcome screen
 * shows whenever the thread is empty. (Passing a threadId that flips from
 * undefined to a stored id after the first message made CopilotKit treat it as
 * a thread switch and clear the thread mid-run — the "first message vanishes"
 * bug. This CopilotKit release doesn't restore server-side history on reload,
 * so persisting the id bought nothing.)
 */

/** Launcher icons for the built-in toggle (props-object slot: keeps the
 * vendor's click handler while giving the button SET's identity). */
function CopilotOpenIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden className="text-set-accent">
      {/* dithered compass needle: 2×2 pixel blocks instead of a smooth glyph */}
      {[
        [7, 1], [8, 1], [7, 2], [8, 2],
        [5, 3], [6, 3], [7, 3], [8, 3], [9, 3], [10, 3],
        [4, 4], [5, 4], [10, 4], [11, 4],
        [3, 5], [4, 5], [11, 5], [12, 5],
        [2, 6], [3, 6], [12, 6], [13, 6],
        [2, 7], [13, 7], [2, 8], [13, 8],
        [2, 9], [3, 9], [12, 9], [13, 9],
        [3, 10], [4, 10], [11, 10], [12, 10],
        [4, 11], [5, 11], [10, 11], [11, 11],
        [7, 12], [8, 12], [7, 13], [8, 13],
      ].map(([x, y], i) => (
        <rect key={i} x={x} y={y} width="1" height="1" fill="currentColor" />
      ))}
      <rect x="7" y="7" width="2" height="2" fill="currentColor" />
    </svg>
  );
}
function CopilotCloseIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden className="text-set-text">
      {[[2, 2], [3, 3], [4, 4], [5, 5], [6, 6], [7, 7], [8, 8], [9, 9], [10, 10], [10, 2], [9, 3], [3, 9], [2, 10], [4, 8], [8, 4], [5, 7], [7, 5], [6, 6]].map(([x, y], i) => (
        <rect key={i} x={x} y={y} width="1.4" height="1.4" fill="currentColor" />
      ))}
    </svg>
  );
}

/** Welcome screen: the user's own mascot introduces the copilot. Starter
 * pills are rendered directly (sending through the agent on click) — the
 * vendor's auto-suggestion pipeline never mounted them reliably, and a welcome
 * without its starters is exactly the "boring empty box" we're fixing.
 * On mobile the whole thing must fit the compact sheet with no scrolling,
 * so every block carries a hook that the mobile CSS in index.css tightens. */
function SetWelcomeScreen({ input }: { input?: React.ReactNode; suggestionView?: React.ReactNode }) {
  const user = useApp((s) => s.user);
  const style = user?.mascot?.assistant;
  const path = useLocation().pathname;
  const starters = assistantStarters(path, style);
  const current = useApp(s => s.currentSpaceId);
  const link = useHomeShortcut(s => s.link);
  const shortcut = link && link.userId === user?.id && link.spaceId === current && path.replace(/\/$/, '') === '/app/space/' + current ? link : null;
  const mascot = user?.mascot ?? DEFAULT_MASCOT;
  const { agent } = useAgent({ agentId: GUIDE_AGENT });
  const isMobile = useIsMobileViewport();
  return (
    <div className={`set-welcome${isMobile ? ' set-welcome-m' : ''}`}>
      <div className="set-welcome-plate">
        <BotButton mood="talking" size={isMobile ? 54 : 76} />
      </div>
      <div>
        <div className="set-welcome-name text-base font-semibold text-set-text">{mascot.name}</div>
        <div className="set-welcome-blurb text-xs text-set-dim mt-1 max-w-[280px] mx-auto leading-relaxed">
          {welcome[style?.tone ?? 'friendly']}
        </div>
      </div>
      <div className="set-welcome-starters">
        {shortcut && <Link className="set-suggestion-pill flex items-center gap-2" to={shortcut.url}
          onClick={closeSetCopilot} title={shortcut.label}>
          <span className="truncate font-medium">{shortcut.label}</span><span aria-hidden className="ml-auto text-set-accent">→</span>
        </Link>}
        {starters.slice(shortcut ? 1 : 0).map((s) => (
          <button key={s.title} className="set-suggestion-pill" onClick={() => s.message ? void askAgent(agent, s.message) : startTour()}>
            {s.title}
          </button>
        ))}
      </div>
      {input && <div className="set-welcome-input">{input}</div>}
      <RecentActions />
    </div>
  );
}

/** Desktop panel preference: docked = full-height right rail (VS Code style),
 * undocked = the floating window. One body class drives all of the styling in
 * index.css; the choice persists across sessions. */
export function setCopilotDocked(docked: boolean) {
  document.body.classList.toggle('copilot-docked', docked);
  localStorage.setItem('set_copilot_docked', docked ? '1' : '0');
}

/** Chat header with "new chat" via CopilotKit's own
 * startNewThread (rotates the thread id and clears messages in one call).
 * The runtime value carries it in this release even though the public
 * interface doesn't declare it — hence the defensive access. */
function SetChatHeader({ titleContent, closeButton }: { titleContent?: React.ReactNode; closeButton?: React.ReactNode }) {
  const config = useCopilotChatConfiguration();
  const startNewThread = (config as any)?.startNewThread as (() => void) | undefined;
  const [docked, setDocked] = useState(() => document.body.classList.contains('copilot-docked'));
  return (
    <div className="set-chat-header">
      <div className="truncate font-semibold text-set-text">{titleContent}</div>
      <button
        className="ml-auto inline-flex gap-1 text-xs"
        aria-label="Start a new chat" title="Start a new chat"
        onClick={() => { window.dispatchEvent(new Event('set:copilot-reset-input')); startNewThread?.(); }}
      >
        <MessageSquarePlus size={17} aria-hidden />
        <span className="hidden sm:inline">New chat</span>
      </button>
      <button
        className="hidden md:inline-flex"
        title={docked ? 'Undock — floating window' : 'Dock to right panel'}
        onClick={() => {
          const next = !docked;
          setDocked(next);
          setCopilotDocked(next);
        }}
      >
        {docked ? <PanelRightClose size={17} aria-hidden /> : <PanelRightOpen size={17} aria-hidden />}
      </button>
      <AIConnectionButton compact />
      <CopilotModeControls compact />
      {closeButton}
    </div>
  );
}

/** The header must be passed in its object form: a component-type header slot
 * is invoked with NO props (renderSlot({})), so the vendor-bound title and
 * close button only exist through this children render-prop. ChatBottomPinner
 * rides along because it needs the chat configuration context, which only
 * exists inside the popup's subtree. */
const SET_HEADER = {
  children: ({ titleContent, closeButton }: any) => (
    <>
      <ChatBottomPinner />
      <SheetDragZone>
        <SetChatHeader titleContent={titleContent} closeButton={closeButton} />
      </SheetDragZone>
    </>
  ),
};

/** Mobile swipe-to-dismiss. The header bar is the grab zone (plus the visible
 * grabber pill in index.css): dragging translates the whole sheet through
 * --set-dy while the scrim fades through --set-drag-p; releasing past a
 * distance/velocity threshold slides the sheet out and closes it, anything
 * less springs back. Pointer Events cover real fingers (pointerType 'touch')
 * and, on mobile-width viewports only, a mouse drag. Buttons in the bar still
 * tap normally — a drag only starts after 8px of movement, and the click a
 * release would synthesize is swallowed. Desktop never sees the listeners. */
function SheetDragZone({ children }: { children: React.ReactNode }) {
  const config = useCopilotChatConfiguration();
  const zoneRef = useRef<HTMLDivElement>(null);
  const isOpen = !!config?.isModalOpen;
  // via ref so the listener effect below depends only on isOpen — a rebind
  // mid-gesture would cancel an in-progress drag
  const closeRef = useRef(() => (config as any)?.setModalOpen?.(false));
  closeRef.current = () => (config as any)?.setModalOpen?.(false);

  // any (re)open starts from a clean drag state — this also covers a fast
  // reopen while the close-out timers at the bottom are still pending
  useEffect(() => {
    resetSheetDragState();
  }, [isOpen]);

  useEffect(() => {
    const el = zoneRef.current;
    if (!el || !window.matchMedia('(max-width: 767px)').matches) return;
    const root = document.documentElement;
    let pointerId = -1;
    let startY = 0, startT = 0, dy = 0;
    let prevY = 0, prevT = 0, lastY = 0, lastT = 0;
    let active = false;
    let dragging = false;
    let closeTimer: number | undefined;
    let settleTimer: number | undefined;
    let clickTimer: number | undefined;

    // a completed drag must not synthesize a click on whatever header button
    // it started on (touch usually suppresses it; mouse pointers don't)
    const swallowClick = (e: Event) => {
      e.stopPropagation();
      e.preventDefault();
    };
    const swallowNextClick = () => {
      window.addEventListener('click', swallowClick, { capture: true, once: true });
      clickTimer = window.setTimeout(() => {
        window.removeEventListener('click', swallowClick, { capture: true });
      }, 400);
    };

    const onPointerDown = (e: PointerEvent) => {
      if (!isOpen || active || e.button !== 0 || document.body.classList.contains('set-sheet-closing')) return;
      pointerId = e.pointerId;
      startY = prevY = lastY = e.clientY;
      startT = prevT = lastT = performance.now();
      dy = 0;
      active = true;
      dragging = false;
      window.clearTimeout(clickTimer);
      window.removeEventListener('click', swallowClick, { capture: true });
      window.clearTimeout(settleTimer);
      document.body.classList.remove('set-sheet-release');
      // no setPointerCapture here: capturing on down would retarget the
      // synthesized click away from the header buttons (New chat / close).
      // Touch pointers are implicitly captured anyway; mouse gets captured
      // below, once the gesture is provably a drag.
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!active || e.pointerId !== pointerId) return;
      dy = Math.max(0, e.clientY - startY);
      prevY = lastY; prevT = lastT;
      lastY = e.clientY; lastT = performance.now();
      if (!dragging && dy > 8) {
        dragging = true;
        document.body.classList.add('set-sheet-dragging');
        try { el.setPointerCapture(e.pointerId); } catch { /* released */ }
      }
      if (!dragging) return;
      e.preventDefault();
      // Add resistance progressively without moving the dismissal threshold.
      const travel = dy / (1 + dy / (2 * window.innerHeight));
      root.style.setProperty('--set-dy', `${travel}px`);
      root.style.setProperty('--set-drag-p', String(Math.min(1, travel / 260)));
    };
    const onPointerUp = (e: PointerEvent) => {
      if (!active || e.pointerId !== pointerId) return;
      active = false;
      if (!dragging) return;
      document.body.classList.remove('set-sheet-dragging');
      document.body.classList.add('set-sheet-release');
      // flick detection: velocity of the last gesture segment, falling back
      // to the whole-gesture average when the release is a dead stop
      const segDt = Math.max(1, lastT - prevT);
      const segVel = (lastY - prevY) / segDt;
      const avgVel = dy / Math.max(1, lastT - startT);
      const vel = segDt < 120 ? segVel : avgVel;
      const sheetH = document.querySelector<HTMLElement>('[data-copilot-popup]')?.offsetHeight ?? 480;
      const shouldClose = e.type !== 'pointercancel' && (dy > Math.max(120, sheetH * 0.32) || vel > 0.55);
      if (shouldClose) {
        document.body.classList.add('set-sheet-closing');
        root.style.setProperty('--set-dy', `${window.innerHeight + 160}px`);
        root.style.setProperty('--set-drag-p', '1');
        // let the slide-out finish before the vendor's unmount animation runs
        const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        closeTimer = window.setTimeout(() => closeRef.current(), reduce ? 0 : 300);
        settleTimer = window.setTimeout(resetSheetDragState, 640);
      } else {
        root.style.setProperty('--set-dy', '0px');
        root.style.setProperty('--set-drag-p', '0');
        settleTimer = window.setTimeout(() => {
          document.body.classList.remove('set-sheet-release');
          window.removeEventListener('click', swallowClick, { capture: true });
        }, 500);
      }
      if (e.type !== 'pointercancel') swallowNextClick();
    };
    el.addEventListener('pointerdown', onPointerDown);
    el.addEventListener('pointermove', onPointerMove, { passive: false });
    el.addEventListener('pointerup', onPointerUp);
    el.addEventListener('pointercancel', onPointerUp);
    return () => {
      el.removeEventListener('pointerdown', onPointerDown);
      el.removeEventListener('pointermove', onPointerMove);
      el.removeEventListener('pointerup', onPointerUp);
      el.removeEventListener('pointercancel', onPointerUp);
      window.clearTimeout(closeTimer);
      window.clearTimeout(settleTimer);
      window.clearTimeout(clickTimer);
      window.removeEventListener('click', swallowClick, { capture: true });
      if (dragging) resetSheetDragState();
    };
  }, [isOpen]);

  return (
    <div ref={zoneRef} className="set-drag-zone relative w-full">
      <div className="set-sheet-grabber" aria-hidden />
      {children}
    </div>
  );
}

/** Back to rest: sheet seated, scrim fully on, no transition classes left. */
function resetSheetDragState() {
  document.body.classList.remove('set-sheet-dragging', 'set-sheet-release', 'set-sheet-closing');
  document.documentElement.style.setProperty('--set-dy', '0px');
  document.documentElement.style.setProperty('--set-drag-p', '0');
}

/** Watches the guide thread and flips body.set-chat-live once the user has
 * sent their first message: the mobile sheet then sits full screen (CSS in
 * index.css) instead of compact. "New chat" empties the thread → the class
 * drops and the sheet glides back down to the welcome size. Lives outside
 * the popup's render tree so streaming re-renders stay local to this noop. */
function SheetModeWatcher() {
  const { agent } = useAgent({
    agentId: GUIDE_AGENT,
    updates: [UseAgentUpdate.OnMessagesChanged],
    throttleMs: 250,
  });
  const live = !!agent.messages?.some((m: any) => m?.role === 'user');
  useEffect(() => {
    document.body.classList.toggle('set-chat-live', live);
    return () => document.body.classList.remove('set-chat-live');
  }, [live]);
  return null;
}

/** Keeps the newest messages on screen. Covers three moments: the keyboard
 * opening/closing (the sheet resizes and browser scroll clamping strands the
 * feed mid-history), streaming growth (the scroller's box doesn't change when
 * content grows, so only the content wrapper's resize reveals it), and the
 * vendor's stick-to-bottom giving up after a scroll jolt. Auto-scroll is on
 * unless the user scrolls up to read — scrolling back to the very bottom
 * re-engages it. */
function ChatBottomPinner() {
  const config = useCopilotChatConfiguration();
  const voiceMode = useCopilotInteraction()?.mode === 'voice';
  const isOpen = !!config?.isModalOpen && !voiceMode;
  useEffect(() => {
    if (!isOpen || !window.matchMedia('(max-width: 767px)').matches) return;
    const root = document.documentElement;
    let list: HTMLElement | null = null;
    let popup: Element | null = null;
    let wasNearBottom = true;
    let detached = false;
    let prevPopupH = 0;
    let raf = 0;
    let sheetResized = false;
    // the vendor's stick-to-bottom lib wraps the message list in ANOTHER div
    // that is the real scroll container — [data-testid='copilot-message-list']
    // itself never scrolls, so pinning it was a no-op. Walk up to the first
    // element that actually scrolls.
    const findScroller = (start: Element | null): HTMLElement | null => {
      let cur: HTMLElement | null = start ? start.parentElement : null;
      while (cur && cur !== document.body) {
        const o = getComputedStyle(cur).overflowY;
        if (o === "auto" || o === "scroll" || o === "overlay") return cur;
        cur = cur.parentElement;
      }
      return null;
    };
    const onScroll = () => {
      if (!list) return;
      const dist = list.scrollHeight - list.scrollTop - list.clientHeight;
      if (dist > 60) detached = true;
      else if (detached && dist < 4) {
        detached = false;
        list.scrollTop = list.scrollHeight;
      }
      wasNearBottom = !detached;
    };
    const rebind = () => {
      const listEl = document.querySelector("[data-testid='copilot-message-list']");
      const scroller = findScroller(listEl);
      if (scroller && scroller !== list) {
        list?.removeEventListener('scroll', onScroll);
        list = scroller;
        list.addEventListener('scroll', onScroll, { passive: true });
      }
      if (!popup) {
        popup = document.querySelector('[data-copilot-popup]');
        if (popup) ro.observe(popup);
      }
      if (list && !bound.has(list)) {
        bound.add(list);
        ro.observe(list);
      }
      // the padded content div inside the scroller grows as messages stream —
      // observing it is what keeps auto-scroll alive while the keyboard is
      // open (the scroller's own box never changes then)
      const scrollContent = document.querySelector('[data-testid="copilot-scroll-content"]');
      if (scrollContent && !bound.has(scrollContent)) {
        bound.add(scrollContent);
        ro.observe(scrollContent);
      }
      // publish the floating composer's height so the feed's scroll padding
      // (inline composerHeight + 32 from the vendor) can be overridden with
      // just the real height + a hair — see index.css
      const composer = document.querySelector<HTMLElement>('[data-testid="copilot-input-overlay"]');
      if (composer) {
        root.style.setProperty('--set-composer-h', `${Math.round(composer.getBoundingClientRect().height)}px`);
      }
    };
    const ro = new ResizeObserver((entries) => {
      // a sheet-height change is the keyboard opening/closing (or rotation):
      // that is not the user scrolling, so re-engage auto-scroll — the feed
      // must show the bottom of the conversation when the keyboard is up
      const popupEntry = entries.find((e) => e.target === popup);
      if (popupEntry) {
        const h = popupEntry.borderBoxSize?.[0]?.blockSize ?? popupEntry.contentRect.height;
        if (prevPopupH && Math.abs(h - prevPopupH) > 2) sheetResized = true;
        prevPopupH = h;
      }
      // run after layout settles so scrollHeight reflects the new geometry
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        rebind();
        // consumed here rather than in the RO callback: scroll events fired
        // during the resize (scroll clamping marks the feed "detached") must
        // not override the re-engage
        if (sheetResized) {
          sheetResized = false;
          detached = false;
          wasNearBottom = true;
        }
        if (wasNearBottom && list) list.scrollTop = list.scrollHeight;
      });
    });
    const bound = new WeakSet<Element>();
    rebind();
    // the list mounts after the welcome → messages swap; catch it lazily
    const iv = window.setInterval(rebind, 400);
    return () => {
      ro.disconnect();
      window.clearInterval(iv);
      window.cancelAnimationFrame(raf);
      list?.removeEventListener('scroll', onScroll);
    };
  }, [isOpen]);
  return null;
}

function SetUserMessage(props: React.ComponentProps<typeof CopilotChatUserMessage>) {
  const summary = useCopilotInteraction()?.promptSummary(props.message.id, props.message.content);
  if (!summary) return <CopilotChatUserMessage {...props}/>;
  return <CopilotChatUserMessage {...props} messageRenderer={({ content }) => (
    <div className="max-w-[85%] rounded-[18px] px-4 pt-3 [overflow-wrap:anywhere]">
      <p className="whitespace-pre-wrap">{summary}</p>
      <details>
        <summary className="min-h-11 cursor-pointer py-3 text-xs font-medium underline underline-offset-4">Full prompt</summary>
        <p className="pb-3 text-xs leading-relaxed whitespace-pre-wrap">{content}</p>
      </details>
    </div>
  )}/>;
}
const UserMessageView = Object.assign(SetUserMessage, CopilotChatUserMessage);

/**
 * Assistant messages: keep ALL of CopilotKit's message machinery (markdown,
 * tool-call view, hover toolbar) by composing the stock component with its
 * children render-prop — we only add the chrome around it: the user's mascot
 * on a dithered plate and a mono name label, like an operator console.
 */
function SetAssistantMessage({ children, message, messages, isRunning, ...props }: any) {
  const user = useApp((s) => s.user);
  const mascot = user?.mascot ?? DEFAULT_MASCOT;
  // the mascot leans in only while THIS message is the one streaming
  const isLatest = messages?.[messages.length - 1]?.id === message?.id;
  const streaming = !!isRunning && isLatest;
  return (
    <CopilotChatAssistantMessage {...props} message={message} messages={messages} isRunning={isRunning} toolCallsView={SetToolCallsView}>
      {(slots: any) => (
        <div className="set-chat-assistant flex gap-2.5 fadein">
          {mascot.enabled !== false && <button type="button" aria-label="Customize bot" title="Customize bot" aria-haspopup="dialog"
            className="shrink-0 self-start rounded-md p-0.5 hover:bg-set-panel2" onClick={customizeBot}>
            <Mascot config={mascot} mood={streaming ? 'thinking' : 'idle'} size={26} />
          </button>}
          <div className="min-w-0 flex-1">
            <div className="text-xs font-medium text-set-dim mb-1">{mascot.name}</div>
            {slots.markdownRenderer}
            {slots.toolCallsView}
            {slots.toolbarVisible !== false && slots.toolbar}
          </div>
        </div>
      )}
    </CopilotChatAssistantMessage>
  );
}

/** Tracks the phone breakpoint (same 767px split CopilotKit uses) so the
 * popup can behave differently per form factor. */
function useIsMobileViewport() {
  const [mobile, setMobile] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches,
  );
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)');
    const onChange = () => setMobile(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return mobile;
}

// A stable render function: only the chat body changes, never the thread owner.
const renderVoiceBody = () => <CopilotVoiceSurface />;

export default function GuideFab({ editingBot }: { editingBot: boolean }) {
  const voiceMode = useCopilotInteraction()?.mode === 'voice';
  const user = useApp((s) => s.user);
  const mascotEnabled = user?.mascot?.enabled !== false;
  const { agent } = useAgent({ agentId: GUIDE_AGENT });
  // tap-outside-to-close is a phone behavior: on a phone the sheet dims the
  // page, so tapping the page should dismiss it; on desktop the popup floats
  // beside the work and closing on any outside click would be maddening.
  const isMobile = useIsMobileViewport();

  // Strict Mode replays the popup's effects. Its parent starts open by
  // default and would otherwise reopen the popup and steal editor focus.
  const setModalOpen = useCopilotChatConfiguration()?.setModalOpen;
  const [popupReady, setPopupReady] = useState(!import.meta.env.DEV);
  useLayoutEffect(() => {
    if (popupReady) return;
    setModalOpen?.(false);
    setPopupReady(true);
  }, [popupReady, setModalOpen]);

  // restore the desktop panel preference (docked vs floating)
  useEffect(() => {
    document.body.classList.toggle('copilot-docked', localStorage.getItem('set_copilot_docked') === '1');
  }, []);

  // first-run: gently pulse the launcher until the copilot is opened once
  useEffect(() => {
    if (!mascotEnabled) return;
    if (!localStorage.getItem('set_guide_opened')) document.body.classList.add('set-guide-intro');
    const onDocClick = (e: Event) => {
      if ((e.target as Element)?.closest?.("[data-slot='chat-toggle-button']")) {
        localStorage.setItem('set_guide_opened', '1');
        document.body.classList.remove('set-guide-intro');
      }
    };
    document.addEventListener('click', onDocClick, true);
    return () => document.removeEventListener('click', onDocClick, true);
  }, [mascotEnabled]);

  // external ask triggers (e.g. "Explain this actuator" in the 3D viewer):
  // open the overlay and send the message through the guide agent
  useEffect(() => {
    const handler = (e: Event) => {
      const text = (e as CustomEvent).detail as string;
      if (!text) return;
      openSetCopilot();
      if (agent) void askAgent(agent, text);
    };
    window.addEventListener('set:ask-copilot', handler);
    return () => window.removeEventListener('set:ask-copilot', handler);
  }, [agent]);

  return (
    <ApprovalProvider>
      <GuideTools />
      <SetToolRenderers />
      <SheetModeWatcher />
      {popupReady && <CopilotPopup
        agentId={GUIDE_AGENT}
        // CopilotPopup's defaultOpen defaults to TRUE — must start closed.
        defaultOpen={false}
        clickOutsideToClose={isMobile && !editingBot}
        labels={{
          modalHeaderTitle: 'Copilot',
          welcomeMessageText: 'Your on-screen guide — ask anything, or pick a starter:',
          chatInputPlaceholder: 'Ask Copilot…',
          chatDisclaimerText: '',
          chatToggleOpenLabel: 'Open the SET copilot',
          chatToggleCloseLabel: 'Close the SET copilot',
        }}
        width={400}
        header={SET_HEADER}
        welcomeScreen={voiceMode ? false : SetWelcomeScreen}
        children={voiceMode ? renderVoiceBody : undefined}
        messageView={{ userMessage: UserMessageView, assistantMessage: SetAssistantMessage as any }}
        toggleButton={{ openIcon: CopilotOpenIcon, closeIcon: CopilotCloseIcon }}
      />}
    </ApprovalProvider>
  );
}
