import { useEffect, useLayoutEffect, useRef, useState, type HTMLAttributes } from 'react';
import { createPortal } from 'react-dom';

type HintState = { anchor: HTMLElement; motion: 'open' | 'move' | 'none' };

function Hint({ anchor, motion }: HintState) {
  const tip = useRef<HTMLDivElement>(null);
  const previous = useRef<{ x: number; y: number }>();
  useLayoutEffect(() => {
    const el = tip.current!;
    const { top, left, width, bottom, right, height } = anchor.getBoundingClientRect();
    const center = left + width / 2;
    const above = top > el.offsetHeight + 14;
    const side = anchor.dataset.hintSide === 'right' && right + el.offsetWidth + 14 < innerWidth;
    const x = side ? right + 6 : Math.max(8, Math.min(innerWidth - el.offsetWidth - 8, center - el.offsetWidth / 2));
    const y = side ? top + (height - el.offsetHeight) / 2 : above ? top - el.offsetHeight - 6 : bottom + 6;
    el.style.left = x + 'px';
    el.style.top = Math.max(6, Math.min(y, innerHeight - el.offsetHeight - 6)) + 'px';
    el.style.transformOrigin = side ? 'left center' : `${center - x}px ${above ? 'bottom' : 'top'}`;
    // Follow short moves within a row or column. Jump directly across groups.
    const start = previous.current;
    const end = { x: center, y: top + height / 2 };
    previous.current = end;
    if (motion !== 'move' || !start || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const dx = start.x - end.x;
    const dy = start.y - end.y;
    if (Math.hypot(dx, dy) > 96 || (Math.abs(dx) > 2 && Math.abs(dy) > 2)) return;
    const slide = el.animate([{ transform: `translate(${dx}px,${dy}px)` }, { transform: 'none' }],
      { duration: 120, easing: 'cubic-bezier(.23, 1, .32, 1)' });
    return () => slide.cancel();
  }, [anchor, motion]);
  return createPortal(
    <div ref={tip} role="tooltip" data-animate={motion === 'open' || undefined}
      className="set-format-hint pointer-events-none fixed z-[65] max-w-[min(16rem,calc(100vw-16px))] rounded-md border border-set-border bg-set-panel2 px-2.5 py-1.5 text-xs text-set-text shadow-pop">
      {anchor.dataset.hint || anchor.getAttribute('aria-label')}
    </div>, document.body);
}

/** A delegated group shares one timer. Once a hint is open, adjacent controls
 * respond immediately. Each target still has its own accessible name. */
export function useControlHints() {
  const [hint, setHint] = useState<HintState>();
  const timer = useRef<number>();
  const warmUntil = useRef(0);
  const pending = useRef<HTMLElement>();

  function hide() {
    window.clearTimeout(timer.current);
    pending.current = undefined;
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

  const events: HTMLAttributes<HTMLElement> = {
    onPointerOver(event) {
      if (event.pointerType !== 'mouse' || event.buttons) return;
      const el = (event.target as Element).closest<HTMLElement>('[data-hint]');
      if (!el || (event.relatedTarget instanceof Node && el.contains(event.relatedTarget))) return;
      window.clearTimeout(timer.current);
      pending.current = el;
      if (hint?.anchor === el) return;
      if (hint) setHint({ anchor: el, motion: 'move' });
      else if (performance.now() < warmUntil.current) setHint({ anchor: el, motion: 'none' });
      else timer.current = window.setTimeout(() => {
        if (el.isConnected && el.hasAttribute('data-hint')) setHint({ anchor: el, motion: 'open' });
      }, 400);
    },
    onPointerOut(event) {
      const from = pending.current;
      const to = event.relatedTarget instanceof Node ? event.relatedTarget : null;
      if (!from || from.contains(to)) return;
      // Bridge the gap between adjacent buttons without delaying a real exit.
      if (hint && event.currentTarget.contains(to)) {
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(hide, 70);
      } else hide();
    },
    onFocus(event) {
      const el = event.target;
      if (!el.hasAttribute('data-hint') || !el.matches(':focus-visible')) return;
      window.clearTimeout(timer.current);
      setHint({ anchor: el, motion: 'none' });
    },
    onBlur: hide,
    onPointerDown: hide,
    onKeyDown(event) { if (event.key === 'Escape') hide(); },
  };
  return { events, hide, hint: hint && <Hint {...hint} /> };
}
