import { useId, useLayoutEffect, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';

/**
 * Promise-based confirm replacing window.confirm — bottom action sheet on
 * mobile (consistent with the other sheets), centered dialog on desktop.
 *
 *   if (!(await confirmDialog({ title: 'Delete this capture?', danger: true }))) return;
 *
 * Cancel / backdrop / Escape all resolve false. One dialog at a time; a
 * second request while open resolves false immediately.
 */

export interface ConfirmOptions {
  title: string;
  body?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  /** If present, require an exact, case-sensitive match before enabling confirmation. */
  confirmText?: string;
}

let current: ((v: boolean) => void) | null = null;
let present: ((opts: ConfirmOptions) => void) | null = null;

export function confirmDialog(opts: ConfirmOptions): Promise<boolean> {
  const open = present;
  if (current || !open) return Promise.resolve(false); // one at a time; never queue prompts
  return new Promise<boolean>((resolve) => {
    current = resolve;
    open(opts);
  });
}

export function ConfirmHost() {
  const [opts, setOpts] = useState<ConfirmOptions | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [entry, setEntry] = useState('');
  const id = useId();

  useLayoutEffect(() => {
    present = setOpts;
    return () => {
      present = null;
      current?.(false);
      current = null;
    };
  }, []);

  useLayoutEffect(() => {
    if (opts) dialog.current?.showModal();
  }, [opts]);

  const settle = (v: boolean) => {
    // Close before React detaches the dialog so the browser can restore focus.
    dialog.current?.close();
    setEntry('');
    setOpts(null);
    current?.(v);
    current = null;
  };

  if (!opts) return null;

  return (
    <dialog ref={dialog} aria-labelledby={`${id}-title`} aria-describedby={opts.body ? `${id}-body` : undefined}
      className="set-card fixed inset-x-0 top-auto bottom-[calc(var(--set-safe-bottom)+12px)] mx-auto my-0 w-[calc(100%-1.5rem)] max-w-none max-h-[calc(100dvh-24px)] overflow-y-auto overscroll-contain p-0 text-set-text shadow-pop backdrop:bg-black/60 md:inset-y-0 md:my-auto md:max-w-sm"
      onCancel={event => { event.preventDefault(); settle(false); }}
      onKeyDown={event => event.stopPropagation()}
      onClick={event => { if (event.target === event.currentTarget) settle(false); }}>
      <div className="p-4 md:p-5">
        <div className="flex items-start gap-2.5">
          {opts.danger && <AlertTriangle size={16} aria-hidden className="text-set-warn shrink-0 mt-0.5" />}
          <div className="min-w-0 break-words">
            <h2 id={`${id}-title`} className="text-sm font-semibold">{opts.title}</h2>
            {opts.body && <p id={`${id}-body`} className="text-xs text-set-dim mt-1 leading-relaxed">{opts.body}</p>}
          </div>
        </div>
        {opts.confirmText && <label className="mt-4 block text-sm">
          Type <strong>{opts.confirmText}</strong> to confirm
          <input className="set-input mt-1 min-h-11 max-md:text-base" autoComplete="off" autoCapitalize="off" spellCheck={false}
            value={entry} onChange={e => setEntry(e.target.value)} />
        </label>}
        <div className="flex gap-2 mt-4">
          {/* The first focusable action is safe to activate with Enter. */}
          <button type="button" className="flex-1 set-btn text-sm py-2 max-md:min-h-11" onClick={() => settle(false)}>
            {opts.cancelLabel ?? 'Cancel'}
          </button>
          <button type="button" className={`flex-1 text-sm py-2 rounded-xl transition-colors max-md:min-h-11 ${opts.danger ? 'border border-set-err/40 text-set-err hover:bg-set-err/10' : 'set-btn-primary'}`} disabled={!!opts.confirmText && entry !== opts.confirmText}
            onClick={() => settle(true)}>
            {opts.confirmLabel ?? 'Confirm'}
          </button>
        </div>
      </div>
    </dialog>
  );
}
