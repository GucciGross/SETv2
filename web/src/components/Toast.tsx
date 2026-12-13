import { useEffect, useState } from 'react';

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

export function Toasts() {
  const [items, setItems] = useState<ToastItem[]>([]);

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

  return (
    <div className="fixed top-16 inset-x-3 z-[100] mx-auto flex max-w-md flex-col gap-1.5 pointer-events-none">
      {items.map((t) => (
        <div
          key={t.id}
          role={t.kind === 'error' ? 'alert' : 'status'}
          className={`set-card px-4 py-3 text-sm shadow-md sheet-in pointer-events-auto ${
            t.kind === 'error'
              ? 'border-set-err/40 text-set-err'
              : t.kind === 'ok'
                ? 'border-set-ok/40 text-set-ok'
                : 'text-set-text'
          }`}
        >
          {t.msg}
        </div>
      ))}
    </div>
  );
}
