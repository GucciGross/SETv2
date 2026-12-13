import { useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * Mobile pull-to-refresh for any view inside the shell's scroll container:
 * pull past 64px (rubber-banded) while at the top → spinner fills, release
 * triggers onRefresh, content rides along partway like a native list.
 * Touch-only, so desktop is untouched.
 *
 * `stretch` makes the content wrapper fill the scroll container's height —
 * needed by full-viewport views (the graph) whose `h-full` children would
 * otherwise collapse to intrinsic height inside this auto-height div.
 */
export function PullToRefresh({ onRefresh, children, stretch = false }: { onRefresh: () => void | Promise<void>; children: ReactNode; stretch?: boolean }) {
  const [pull, setPull] = useState(0);
  const [busy, setBusy] = useState(false);
  const pullRef = useRef(0);
  const busyRef = useRef(false);
  const start = useRef<{ x: number; y: number; pulling: boolean } | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const wrap = wrapRef.current;
    // the shell's scroll container is tagged explicitly — a plain .overflow-y-auto
    // closest() can accidentally bind to an inner scroll area instead
    const scroller = (wrap?.closest('[data-scroll-root]') ?? wrap?.closest('.overflow-y-auto')) as HTMLElement | null;
    if (!scroller) return;

    const setP = (v: number) => {
      pullRef.current = v;
      setPull(v);
    };

    const cancel = () => {
      if (!start.current) return;
      start.current = null;
      setP(0);
    };
    // A graph pan belongs to the canvas for the entire gesture. Ignore
    // overlays outside this view, even when the underlying list is at the top.
    const onTouchStart = (e: TouchEvent) => {
      cancel();
      if (e.touches.length !== 1 || busyRef.current || scroller.scrollTop > 2 ||
          !(e.target instanceof Element) || !wrap?.contains(e.target) || e.target.closest('canvas')) return;
      const { clientX: x, clientY: y } = e.touches[0];
      start.current = { x, y, pulling: false };
    };
    const onTouchMove = (e: TouchEvent) => {
      const drag = start.current;
      if (!drag) return;
      if (e.touches.length !== 1 || scroller.scrollTop > 2) return cancel();
      const dy = e.touches[0].clientY - drag.y;
      if (!drag.pulling) {
        const dx = Math.abs(e.touches[0].clientX - drag.x);
        if (Math.max(dx, Math.abs(dy)) < 10) return;
        // Match the shell's direction threshold so drawer swipes stay horizontal.
        if (dy <= dx * 1.2) return cancel();
        drag.pulling = true;
      }
      setP(Math.min(Math.max(dy, 0) * 0.45, 92));
    };
    const onTouchEnd = async () => {
      if (start.current == null) return;
      start.current = null;
      if (pullRef.current >= 64) {
        setBusy(true);
        busyRef.current = true;
        setP(64); // hold the indicator while refreshing
        try {
          await onRefresh();
        } finally {
          setBusy(false);
          busyRef.current = false;
          setP(0);
        }
      } else {
        setP(0);
      }
    };

    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('touchend', onTouchEnd);
    window.addEventListener('touchcancel', cancel);
    return () => {
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', cancel);
    };
  }, [onRefresh]);

  const radius = 10;
  const circumference = 2 * Math.PI * radius;
  const progress = Math.min(pull / 64, 1);

  return (
    <div ref={wrapRef} className="contents">
      {/* indicator under the top bar */}
      <div
        className="fixed top-[52px] inset-x-0 z-30 flex justify-center pointer-events-none transition-opacity"
        style={{ opacity: pull > 0 || busy ? 1 : 0 }}
      >
        <div
          className={`w-8 h-8 rounded-full bg-set-panel border border-set-border flex items-center justify-center shadow-lg ${busy ? 'ptr-spin' : ''}`}
          style={{ transform: `translateY(${Math.min(pull, 56) * 0.5}px)` }}
        >
          <svg width="22" height="22" viewBox="0 0 24 24" className={busy ? 'ptr-rot' : ''}>
            <circle cx="12" cy="12" r={radius} fill="none" stroke="currentColor" strokeWidth="2" className="text-set-border" />
            <circle
              cx="12" cy="12" r={radius} fill="none" stroke="currentColor" strokeWidth="2" className="text-set-accent"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={circumference * (1 - (busy ? 0.75 : progress))}
              transform="rotate(-90 12 12)"
            />
          </svg>
        </div>
      </div>
      <div
        className={`motion-reduce:!transform-none motion-reduce:!transition-none ${stretch ? 'h-full' : ''}`}
        style={{
          transform: pull > 0 ? `translateY(${pull * 0.4}px)` : undefined,
          transition: start.current == null ? 'transform 0.2s ease-out' : 'none',
        }}
      >
        {children}
      </div>
    </div>
  );
}
