import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import './workspaceSheet.css';

export function Sheet({
  title,
  close,
  children,
  busy = false,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  busy?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-label={title}
      className="set-sheet"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <header>
        <h2 className="set-display text-xl">{title}</h2>
        <button type="button" className="set-btn-ghost" aria-label="Close" disabled={busy} onClick={close}>
          <X size={18} />
        </button>
      </header>
      {children}
    </dialog>
  );
}
