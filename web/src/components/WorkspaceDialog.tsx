import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

/** A single focus scope for short workspace actions, including on a phone. */
export default function WorkspaceDialog({ title, close, children, busy = false, wide = false }: {
  title: string; close: () => void; children: ReactNode; busy?: boolean; wide?: boolean;
}) {
  const id = useId();
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('[data-initial-focus]')?.focus({ preventScroll: true });
    return () => dialog.close();
  }, []);

  return <dialog ref={ref} aria-labelledby={id}
    className={(wide ? 'max-w-5xl ' : 'max-w-md ') + 'set-card fixed inset-x-0 top-auto bottom-[calc(var(--set-safe-bottom)+12px)] mx-auto my-0 w-[calc(100%-1.5rem)] max-h-[calc(var(--set-viewport-height,100dvh)-24px)] overflow-y-auto overscroll-contain p-0 text-set-text shadow-pop backdrop:bg-black/50 sm:inset-y-0 sm:my-auto'}
    onCancel={e => { e.preventDefault(); if (!busy) close(); }}
    onKeyDown={e => e.stopPropagation()}
    onClick={e => { if (!busy && e.target === e.currentTarget) close(); }}>
    <div className="p-4 pt-2 sm:p-5 sm:pt-3">
      <header className="mb-2 flex items-center justify-between gap-2">
        <h2 id={id} className="min-w-0 break-words text-base font-semibold">{title}</h2>
        <button type="button" aria-label="Close" disabled={busy}
          className="set-btn-ghost -mr-2 grid size-11 shrink-0 place-items-center p-0" onClick={close}>
          <X size={18} aria-hidden />
        </button>
      </header>
      {children}
    </div>
  </dialog>;
}
