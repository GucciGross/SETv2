import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BookOpen, CornerDownLeft, Database, FileText, Search, X, type LucideIcon } from 'lucide-react';
import { api } from '../lib/api';
import { workspaceItemPath, workspaceResults, type WorkspaceMatch } from '../lib/workspaceSearch';
import { toast } from './Toast';

export interface Command {
  kind: 'command';
  title: string;
  icon: LucideIcon;
  run: () => void | Promise<void>;
}

type Option = WorkspaceMatch | Command;
const icons = { page: FileText, notebook: BookOpen, database: Database };

export function ResultLabel({ item, compact }: { item: Option; compact?: boolean }) {
  const Icon = item.kind === 'command' ? item.icon : icons[item.kind];
  return <>
    <span aria-hidden="true" className="shrink-0 text-set-dim group-aria-selected:text-set-accent">
      {item.kind === 'page' && item.icon ? item.icon : <Icon size={15} />}
    </span>
    <span className="min-w-0 flex-1 truncate">{item.title || 'Untitled'}</span>
    <span className={compact ? 'sr-only' : 'shrink-0 text-xs text-set-dim capitalize'}>{item.kind}</span>
  </>;
}

function useWorkspaceSearch(spaceId: string, term: string) {
  const url = term.length >= 2 ? `/spaces/${spaceId}/search?q=${encodeURIComponent(term)}` : '';
  const [attempt, setAttempt] = useState(0);
  const [response, setResponse] = useState<{ url: string; matches: WorkspaceMatch[] | null }>();

  useEffect(() => {
    setResponse(undefined);
    if (!url) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = window.setTimeout(async () => {
      try {
        const matches = workspaceResults.parse(await api.get<unknown>(url, signal));
        if (!signal.aborted) setResponse({ url, matches });
      } catch {
        if (!signal.aborted) setResponse({ url, matches: null });
      }
    }, 200);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [url, attempt]);

  // The query changes during render, before the old request's cleanup runs.
  // Never let Enter act on a response from a different term or workspace.
  const current = response?.url === url ? response.matches : undefined;
  return {
    matches: current ?? [],
    pending: !!url && current === undefined,
    failed: current === null,
    retry: () => setAttempt(n => n + 1),
  };
}

interface SearchProps {
  spaceId: string;
  commands?: Command[];
  onDismiss: () => void;
}

/** Both entry points keep focus on the input while navigating the list. */
export default function WorkspaceSearch({ spaceId, commands, onDismiss }: SearchProps) {
  const navigate = useNavigate();
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const activeRow = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const term = query.trim();
  const { matches, pending, failed, retry } = useWorkspaceSearch(spaceId, term);
  const palette = !!commands;
  const expanded = palette || !!term;
  const items: Option[] = [
    ...(commands ?? []).filter(c => c.title.toLowerCase().includes(term.toLowerCase())),
    ...matches,
  ];
  const selected = Math.min(index, items.length - 1);
  const active = items[selected];
  const feedback = pending ? 'Searching…' : failed ? 'Search failed.'
    : term.length === 1 ? 'Type one more character to search.'
    : !items.length ? 'No matches' : '';

  useLayoutEffect(() => {
    activeRow.current?.scrollIntoView({ block: 'nearest' });
  }, [selected, term]);

  const changeQuery = (value: string) => {
    setQuery(value);
    setIndex(0);
  };

  const choose = async (item: Option) => {
    changeQuery('');
    onDismiss();
    if (item.kind === 'command') {
      try { await item.run(); } catch { toast(`Could not run “${item.title}”.`, 'error'); }
    } else {
      navigate(workspaceItemPath(spaceId, item.kind, item.id));
    }
  };

  return (
    <div className="relative" onBlur={e => {
      if (!palette && !e.currentTarget.contains(e.relatedTarget)) changeQuery('');
    }}>
      <div className={`flex items-center gap-2 ${palette
        ? 'px-4 py-2 border-b border-set-border focus-within:border-set-accent/60'
        : 'pl-2.5 pr-1 bg-set-panel2 rounded-lg border border-set-border focus-within:border-set-accent focus-within:ring-1 focus-within:ring-set-accent/40'}`}>
        <Search aria-hidden="true" size={16} className="shrink-0 text-set-dim" />
        <input
          ref={input}
          role="combobox"
          aria-label={palette ? 'Search or run a command' : 'Search workspace'}
          aria-autocomplete="list"
          aria-expanded={expanded}
          aria-controls={expanded ? listId : undefined}
          aria-activedescendant={active ? `${listId}-${selected}` : undefined}
          autoComplete="off"
          placeholder={palette ? 'Search workspace or run a command…' : 'Search workspace…'}
          className="min-w-0 h-9 max-md:h-11 flex-1 bg-transparent text-sm text-set-text placeholder:text-set-dim focus:outline-none"
          value={query}
          onChange={e => changeQuery(e.target.value)}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Escape' && !palette) {
              if (e.currentTarget.value) e.preventDefault();
              changeQuery('');
            } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              if (active) setIndex(Math.max(0, Math.min(items.length - 1, selected + (e.key === 'ArrowDown' ? 1 : -1))));
            } else if (e.key === 'Enter' && active) {
              e.preventDefault();
              void choose(active);
            }
          }}
        />
        {(palette || query) && (
          <button type="button" aria-label={palette ? 'Close command palette' : 'Clear search'}
            className="grid h-9 min-w-8 place-items-center rounded-md text-set-dim hover:text-set-text"
            onMouseDown={e => e.preventDefault()}
            onClick={() => { if (palette) onDismiss(); else { changeQuery(''); input.current?.focus(); } }}>
            {palette ? <kbd className="rounded border border-set-border px-1.5 py-0.5 text-xs">Esc</kbd> : <X size={15} />}
          </button>
        )}
      </div>
      {expanded && (
        <div className={palette ? '' : 'absolute z-50 mt-1.5 w-full set-card shadow-pop'}>
          <div id={listId} role="listbox" aria-label="Search results" aria-busy={pending}
            className={`overflow-y-auto overscroll-contain ${items.length ? 'p-1.5' : ''} ${palette ? 'max-h-[min(24rem,50dvh)]' : 'max-h-80'}`}>
            {items.map((item, i) => (
              <div key={item.kind === 'command' ? item.title : `${item.kind}-${item.id}`}
                ref={i === selected ? activeRow : undefined}
                id={`${listId}-${i}`} role="option" aria-selected={i === selected}
                className="set-search-option group flex min-h-10 cursor-pointer items-center gap-2 rounded-md px-2.5 text-left text-sm text-set-text max-md:min-h-11"
                onMouseDown={e => e.preventDefault()}
                onPointerMove={e => { if (e.pointerType === 'mouse' && selected !== i) setIndex(i); }}
                onClick={() => void choose(item)}>
                <ResultLabel item={item} compact={!palette} />
                {palette && <CornerDownLeft aria-hidden="true" size={14} className="invisible shrink-0 text-set-accent group-aria-selected:visible" />}
              </div>
            ))}
          </div>
          <div role="status" className={feedback ? 'flex min-h-12 items-center gap-2 px-3 text-sm text-set-dim' : 'sr-only'}>
            {feedback || `${items.length} ${items.length === 1 ? 'result' : 'results'}`}
            {failed && <button type="button" className="ml-auto min-h-10 px-1 font-medium text-set-text underline underline-offset-4"
              onMouseDown={e => e.preventDefault()}
              onClick={() => { input.current?.focus(); retry(); }}>Retry</button>}
          </div>
        </div>
      )}
    </div>
  );
}
