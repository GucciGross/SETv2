import { useEffect, useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, CircleAlert, Info } from 'lucide-react';

/**
 * Minimal toast system — replaces window.alert for non-blocking feedback
 * (errors, confirmations). `toast(msg)` from anywhere; <Toasts /> mounted
 * once in the shell renders them under the top bar with auto-dismiss.
 */

interface ToastItem {
  id: number;
  msg: string;
  kind: 'error' | 'ok' | 'info';
}

let listeners: ((t: ToastItem) => void)[] = [];
let nextId = 1;

export function toast(msg: string, kind: ToastItem['kind'] = 'info') {
  const item = { id: nextId++, msg, kind };
  for (const l of listeners) l(item);
}

// The browser makes the rest of the document inert during showModal().
// Follow the focused dialog, including a search opened over the command palette.
function useToastDialog(visible: boolean) {
  const [host, setHost] = useState<HTMLDialogElement | null>(null);
  useLayoutEffect(() => {
    if (!visible) { setHost(null); return; }
    const sync = () => {
      const focused = document.activeElement?.closest<HTMLDialogElement>('dialog[open]');
      const dialogs = document.querySelectorAll<HTMLDialogElement>('dialog[open]');
      setHost(focused ?? dialogs[dialogs.length - 1] ?? null);
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.body, { subtree: true, attributeFilter: ['open'] });
    document.addEventListener('focusin', sync);
    return () => {
      observer.disconnect();
      document.removeEventListener('focusin', sync);
    };
  }, [visible]);
  return host;
}

const icons = { error: CircleAlert, ok: CheckCircle2, info: Info };

export function Toasts() {
  const [items, setItems] = useState<ToastItem[]>([]);
  const dialog = useToastDialog(items.length > 0);

  useEffect(() => {
    const on = (t: ToastItem) => {
      setItems((cur) => [...cur.slice(-2), t]); // keep at most 3 stacked
      setTimeout(() => setItems((cur) => cur.filter((x) => x.id !== t.id)), 3800);
    };
    listeners.push(on);
    return () => {
      listeners = listeners.filter((l) => l !== on);
    };
  }, []);

  if (!items.length) return null;
  const notices = (
    <div className={`fixed inset-x-3 z-[100] mx-auto flex max-w-md flex-col gap-1.5 pointer-events-none ${
      dialog ? 'top-[max(.125rem,env(safe-area-inset-top))] sm:top-3 items-center' : 'top-16'
    }`}>
      {items.map((t) => {
        const Icon = icons[t.kind];
        return <div
          key={t.id}
          role={t.kind === 'error' ? 'alert' : 'status'}
          className={`set-card max-w-full flex items-start gap-2 px-4 text-sm shadow-md [overflow-wrap:anywhere] ${
            dialog ? 'py-1 sm:py-2' : 'py-3 sheet-in pointer-events-auto'
          } ${
            t.kind === 'error'
              ? 'border-set-err/40 text-set-err'
              : t.kind === 'ok'
                ? 'border-set-ok/40 text-set-ok'
                : 'text-set-text'
          }`}
        >
          {dialog && <Icon size={16} className="mt-0.5 shrink-0" aria-hidden/>}
          <span>{t.msg}</span>
        </div>;
      })}
    </div>
  );
  return dialog ? createPortal(notices, dialog) : notices;
}
