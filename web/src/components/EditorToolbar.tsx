import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { LucideIcon } from 'lucide-react';

interface ButtonProps {
  icon: LucideIcon;
  action: () => void;
  title: string;
  active?: boolean;
}

const TabStop = createContext('Bold');

/** A stable component keeps keyboard focus across TipTap transactions and save acknowledgements. */
export function ToolbarButton({ icon: Icon, action, title, active }: ButtonProps) {
  return (
    <button type="button" aria-label={title} aria-pressed={active} tabIndex={useContext(TabStop) === title ? 0 : -1}
      onMouseDown={e => e.preventDefault()} onClick={action}
      className="set-format-button relative grid size-7 shrink-0 place-items-center rounded-md text-set-dim hover:text-set-text aria-pressed:text-set-text">
      <Icon size={16} aria-hidden="true" />
    </button>
  );
}

function Hint({ anchor, animate }: { anchor: HTMLButtonElement; animate: boolean }) {
  const tip = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = tip.current!;
    const { top, left, width, bottom } = anchor.getBoundingClientRect();
    const center = left + width / 2;
    const x = Math.max(8, Math.min(innerWidth - el.offsetWidth - 8, center - el.offsetWidth / 2));
    const above = top > el.offsetHeight + 14;
    el.style.left = x + 'px';
    el.style.top = (above ? top - el.offsetHeight - 6 : bottom + 6) + 'px';
    el.style.transformOrigin = `${center - x}px ${above ? 'bottom' : 'top'}`;
  }, [anchor]);

  // Render outside the phone's horizontal scroll container. Each button
  // already exposes the same accessible name, even without a mouse.
  return createPortal(
    <div ref={tip} role="tooltip" data-animate={animate || undefined}
      className="set-format-hint pointer-events-none fixed z-40 max-w-[min(16rem,calc(100vw-16px))] rounded-md border border-set-border bg-set-panel2 px-2 py-1.5 text-xs text-set-text shadow-pop">
      {anchor.getAttribute('aria-label')}
    </div>, document.body);
}

export default function EditorToolbar({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState('Bold');
  const [hint, setHint] = useState<{ anchor: HTMLButtonElement; animate: boolean }>();
  const timer = useRef<number>();
  const warmUntil = useRef(0);

  function hide() {
    window.clearTimeout(timer.current);
    if (hint) warmUntil.current = performance.now() + 350;
    setHint(undefined);
  }

  useEffect(() => {
    if (!hint) return;
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return () => {
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
    };
  }, [hint]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  return (
    <div role="toolbar" aria-label="Text formatting"
      className="set-format-bar sticky top-0 z-10 -mx-2 flex flex-wrap items-center border-b border-set-border/60 bg-set-bg/95 px-2 py-1 backdrop-blur"
      onPointerOver={event => {
        if (event.pointerType !== 'mouse' || event.buttons !== 0) return;
        const anchor = (event.target as Element).closest('button');
        if (!anchor || (event.relatedTarget instanceof Node && anchor.contains(event.relatedTarget))) return;
        window.clearTimeout(timer.current);
        if (performance.now() < warmUntil.current) setHint({ anchor, animate: false });
        else timer.current = window.setTimeout(() => setHint({ anchor, animate: true }), 400);
      }}
      onPointerOut={event => {
        const from = (event.target as Element).closest('button');
        if (from && !(event.relatedTarget instanceof Node && from.contains(event.relatedTarget))) hide();
      }}
      onPointerDown={hide} onBlur={hide}
      onFocus={event => {
        const anchor = event.target;
        if (!(anchor instanceof HTMLButtonElement)) return;
        setCurrent(anchor.getAttribute('aria-label')!);
        window.clearTimeout(timer.current);
        if (anchor.matches(':focus-visible')) setHint({ anchor, animate: false });
      }}
      onKeyDown={event => {
        if (event.key === 'Escape') { hide(); return; }
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const buttons = Array.from(event.currentTarget.querySelectorAll('button'));
        const i = buttons.indexOf(event.target as HTMLButtonElement);
        const to = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
          (i + (event.key === 'ArrowLeft' ? -1 : 1) + buttons.length) % buttons.length;
        buttons[to]?.focus();
      }}>
      <TabStop.Provider value={current}>{children}</TabStop.Provider>
      {hint && <Hint {...hint} />}
    </div>
  );
}
