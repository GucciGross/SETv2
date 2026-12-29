import { useEffect, useMemo, useRef } from 'react';
import { ChevronRight, Folder, FolderOpen } from 'lucide-react';
import { createViewState } from '../lib/useViewState';

const useExpanded = createViewState(() => new Set<string>());
const parent = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')));

type Props = { space: string; folders: string[]; current?: string; select: (path: string) => void };

export default function Folders({ space, folders, current, select }: Props) {
  const [expanded, setExpanded] = useExpanded(space);
  const controls = useRef(new Map<string, HTMLButtonElement>());
  const children = useMemo(() => {
    const rows = new Map<string, string[]>();
    for (const path of folders) {
      const root = parent(path);
      if (!rows.has(root)) rows.set(root, []);
      rows.get(root)!.push(path);
    }
    return rows;
  }, [folders]);

  useEffect(() => {
    if (!current) return;
    setExpanded((previous) => {
      const next = new Set(previous);
      for (let path = parent(current); path; path = parent(path)) next.add(path);
      return next.size === previous.size ? previous : next;
    });
  }, [current, setExpanded]);

  function expand(path: string, open: boolean) {
    setExpanded((previous) => {
      const next = new Set(previous);
      if (open) next.add(path);
      else next.delete(path);
      return next;
    });
  }

  function branch(root: string, level: number): React.ReactNode {
    return children.get(root)?.map((path) => {
      const group = children.has(path);
      const open = group && expanded.has(path);
      const active = current === path;
      const label = path.slice(path.lastIndexOf('/') + 1);
      const Icon = open || active ? FolderOpen : Folder;
      return (
        <li key={path}>
          <div className="note-folder" style={{ paddingInlineStart: Math.min(level, 5) * 12 }}>
            <button
              type="button"
              title={path}
              aria-label={path}
              className="set-nav-link"
              aria-current={active || undefined}
              ref={(button) => {
                if (button) controls.current.set(path, button);
                else controls.current.delete(path);
              }}
              onClick={() => {
                if (group) expand(path, true);
                select(path);
              }}
              onKeyDown={(event) => {
                if (event.key === 'ArrowRight' && group) {
                  event.preventDefault();
                  if (open) controls.current.get(children.get(path)![0])?.focus();
                  else expand(path, true);
                } else if (event.key === 'ArrowLeft') {
                  event.preventDefault();
                  if (open) expand(path, false);
                  else controls.current.get(root)?.focus();
                }
              }}
            >
              <Icon size={16} aria-hidden />
              <span className="truncate">{label}</span>
            </button>
            {group && (
              <button
                type="button"
                className="note-expand"
                aria-expanded={open}
                aria-label={(open ? 'Collapse ' : 'Expand ') + path}
                onClick={() => expand(path, !open)}
              >
                <ChevronRight size={15} aria-hidden />
              </button>
            )}
          </div>
          {open && <ul>{branch(path, level + 1)}</ul>}
        </li>
      );
    });
  }

  return <ul>{branch('', 0)}</ul>;
}
