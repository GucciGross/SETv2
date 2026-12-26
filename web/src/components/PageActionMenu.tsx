import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useSheetDrag } from '../lib/sheetDrag';

interface Props {
  title: string;
  trigger: ReactNode;
  width: 'w-72' | 'w-80';
  open: boolean;
  setOpen: (open: boolean) => void;
  children: ReactNode;
}

/** One copy of the controls, anchored on desktop or modal on a phone. */
export default function PageActionMenu({ title, trigger, width, open, setOpen, children }: Props) {
  const id = useId();
  const container = useRef<HTMLSpanElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [desktop, setDesktop] = useState(() => matchMedia('(min-width: 768px)').matches);
  useEffect(() => {
    const media = matchMedia('(min-width: 768px)');
    const sync = () => setDesktop(media.matches);
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);

  useLayoutEffect(() => {
    const panel = content.current;
    if (!desktop || !open || !panel) return;
    function position() {
      const frame = container.current?.closest('[data-reading-page]')?.getBoundingClientRect();
      const button = triggerRef.current?.getBoundingClientRect();
      if (!frame || !button || !panel) return;
      const left = Math.max(frame.left + 8, Math.min(button.left, frame.right - panel.offsetWidth - 8));
      panel.style.left = left - button.left + 'px';
    }
    position();
    const observer = new ResizeObserver(position);
    const frame = panel.closest('[data-reading-page]');
    if (frame) observer.observe(frame);
    observer.observe(panel);
    window.addEventListener('resize', position);
    return () => { observer.disconnect(); window.removeEventListener('resize', position); };
  }, [desktop, open]);

  useEffect(() => {
    if (!desktop || !open) return;
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !container.current?.contains(event.target) && !document.querySelector('dialog[open]'))
        setOpen(false);
    }
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [desktop, open, setOpen]);

  return <span ref={container} className="relative inline-block" onKeyDown={event => {
    if (open && desktop && event.key === 'Escape' && !document.querySelector('dialog[open]')) {
      event.stopPropagation();
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus({ preventScroll: true });
    }
  }}>
    <button ref={triggerRef} type="button" aria-haspopup="dialog" aria-controls={open ? id : undefined} aria-expanded={open}
      className="set-btn-ghost inline-flex min-h-11 items-center gap-1.5 py-1.5"
      onClick={event => {
        // Some touch browsers do not focus a tapped button before showModal().
        if (!desktop) event.currentTarget.focus({ preventScroll: true });
        setOpen(!open);
      }}>
      {trigger}
    </button>
    {open && (desktop
      ? <div ref={content} id={id} role="dialog" aria-label={title} className={`absolute z-30 mt-1 left-0 ${width} set-card p-2.5 shadow-xl`}>{children}</div>
      : <MobileSheet id={id} title={title} close={() => setOpen(false)}>{children}</MobileSheet>)}
  </span>;
}

function MobileSheet({ id, title, close, children }: {
  id: string; title: string; close: () => void; children: ReactNode;
}) {
  const sheet = useRef<HTMLDialogElement>(null);
  const grip = useSheetDrag(sheet, close);
  useLayoutEffect(() => {
    const el = sheet.current!;
    const opener = document.activeElement;
    const keyboard = opener?.matches(':focus-visible');
    el.showModal();
    if (!keyboard && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      el.animate([{ transform: 'translateY(16px)', opacity: 0 }, { transform: 'none', opacity: 1 }],
        { duration: 180, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' });
    }
    return () => {
      el.close();
      // A secondary confirmation may have temporarily taken focus.
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  return <dialog id={id} ref={sheet} aria-labelledby={`${id}-title`}
    className="fixed inset-x-0 top-auto mx-auto my-0 w-[calc(100%-1.5rem)] max-w-none overflow-hidden rounded-2xl border border-set-border bg-set-panel p-0 text-set-text shadow-pop open:flex flex-col backdrop:bg-black/50 motion-safe:transition-transform motion-safe:duration-200 motion-safe:ease-out"
    style={{
      bottom: 'calc(100dvh - var(--set-viewport-top, 0px) - var(--set-viewport-height, 100dvh) + var(--set-safe-bottom) + 12px)',
      maxHeight: 'calc(var(--set-viewport-height, 100dvh) - var(--set-safe-bottom) - 24px)',
    }}
    onCancel={event => { event.preventDefault(); close(); }}
    onClick={event => { if (event.target === event.currentTarget) close(); }}
    onKeyDown={event => event.stopPropagation()}>
    <header className="relative flex shrink-0 items-center">
      <div {...grip} className="flex min-h-12 flex-1 touch-none select-none items-center pl-4 cursor-grab active:cursor-grabbing">
        <span aria-hidden className="absolute top-2 left-1/2 h-1 w-9 -translate-x-1/2 rounded-full bg-set-dim/60" />
        <h2 id={`${id}-title`} className="text-sm font-semibold">{title}</h2>
      </div>
      <button type="button" aria-label="Close" className="mr-1 grid size-11 place-items-center rounded-xl" onClick={close}>
        <X size={18} aria-hidden />
      </button>
    </header>
    <div className="min-h-0 overflow-y-auto overscroll-contain px-4 pb-4">{children}</div>
  </dialog>;
}
