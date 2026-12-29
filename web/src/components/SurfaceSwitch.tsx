import { createContext, useContext, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { BookOpen, NotebookPen, PenTool, Columns3 } from 'lucide-react';
import { backToSurface, chooseSurface, type Surface } from '../lib/surfaces';

export const SidebarSlot = createContext<HTMLElement | null>(null);

export function SurfaceSidebar({ children }: { children: ReactNode }) {
  const slot = useContext(SidebarSlot);
  return slot && createPortal(children, slot);
}

const choices = [
  ['set', 'SET', BookOpen, 'Knowledge and learning'],
  ['notes', 'Notes', NotebookPen, 'Your private notes'],
  ['canvas', 'Canvas', PenTool, 'Shared canvas'],
  ['work', 'Work', Columns3, 'Issues and projects'],
] as const;

export default function SurfaceSwitch({
  user,
  space,
  current,
  canvas,
  manage,
  close,
}: {
  user: string;
  space: string;
  current: Surface;
  canvas: boolean;
  manage: boolean;
  close: () => void;
}) {
  return (
    <nav className="set-surfaces" aria-label="Work surfaces">
      {choices.map(([id, label, Icon, hint]) => {
        const setup = id === 'canvas' && !canvas;
        if (setup && !manage) return null;
        return (
          <Link
            key={id}
            to={setup ? `/app/space/${space}/settings?tab=surfaces` : backToSurface(user, space, id)}
            aria-current={id === current ? 'page' : undefined}
            aria-label={setup ? 'Set up Canvas' : label}
            data-hint={setup ? 'Enable Canvas in Settings' : hint}
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
              if (!setup) chooseSurface(user, space, id);
              close();
            }}
          >
            <Icon size={17} aria-hidden />
            <span>{label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
