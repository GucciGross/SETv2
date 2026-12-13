import { createContext, useContext, useState, type ReactNode } from 'react';
import { useControlHints } from './useControlHints';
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
    <button type="button" aria-label={title} data-hint="" aria-pressed={active} tabIndex={useContext(TabStop) === title ? 0 : -1}
      onMouseDown={e => e.preventDefault()} onClick={action}
      className="set-format-button relative grid size-7 shrink-0 place-items-center rounded-md text-set-dim hover:text-set-text aria-pressed:text-set-text">
      <Icon size={16} aria-hidden="true" />
    </button>
  );
}

export default function EditorToolbar({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState('Bold');
  const { events, hide, hint } = useControlHints();

  return (
    <div role="toolbar" aria-label="Text formatting" {...events}
      className="set-format-bar sticky top-0 z-10 -mx-2 flex flex-wrap items-center gap-px border-b border-set-border bg-set-bg px-2 py-1.5"
      onFocus={event => {
        if (event.target instanceof HTMLButtonElement) setCurrent(event.target.getAttribute('aria-label')!);
        events.onFocus?.(event);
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
      {hint}
    </div>
  );
}
