import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BookOpen, CornerDownLeft, Database, FileSearch, FileText, GraduationCap, Radar, Search, Tag, X } from 'lucide-react';
import { hasAgentWork } from '../lib/inbox';
import { canFind } from '../lib/sourceQuestion';
import { useApp } from '../stores/app';
import WatchSearch from './connections/WatchSearch';
import { api } from '../lib/api';
import { learningLabel, searchDestination, searchResults, tagOptions, type SearchResult, type TagOption } from '../lib/workspaceSearch';
import { useWorkspaceShortcuts, type Command } from './useWorkspaceShortcuts';
import { toast } from './Toast';

type Option = SearchResult | Command | TagOption;
const icons = { page: FileText, notebook: BookOpen, source: FileSearch, database: Database, course: GraduationCap, edition: GraduationCap, tag: Tag };
const optionKey = (item: Option) => item.kind === 'command' ? item.title : `${item.kind}-${item.id}`;

export function ResultLabel({ item, compact }: { item: Option; compact?: boolean }) {
  const Icon = item.kind === 'command' ? item.icon : icons[item.kind];
  return <>
    <span aria-hidden="true" className="shrink-0 text-set-dim group-aria-selected:text-set-accent">
      {item.kind === 'page' && item.icon ? item.icon : <Icon size={15} />}
    </span>
    <span className="min-w-0 flex-1">
      <span className="line-clamp-2 [overflow-wrap:anywhere]">{item.title || 'Untitled'}</span>
      {item.kind === 'page' && item.approved && <span className="text-xs text-set-dim">Approved procedure</span>}
      {item.kind === 'tag' && <span className="text-xs text-set-dim">{item.count} {item.count === 1 ? 'item' : 'items'}</span>}
      {item.kind === 'source' &&
        <span className="mt-0.5 line-clamp-2 text-xs text-set-dim [overflow-wrap:anywhere]">
          {item.chunkId ? 'Passage in ' : 'In '}{item.notebookTitle}
        </span>}
      {(item.kind === 'course' || item.kind === 'edition') &&
        <span className="mt-0.5 line-clamp-2 text-xs text-set-dim [overflow-wrap:anywhere]">{learningLabel(item)}</span>}
    </span>
    <span className={compact ? 'sr-only' : 'shrink-0 text-xs text-set-dim capitalize max-md:sr-only'}>{item.kind}</span>
  </>;
}

function useWorkspaceSearch(spaceId: string, term: string, learning: boolean) {
  const url = term.length >= 2 || term === '#' ? `/spaces/${spaceId}/search?q=${encodeURIComponent(term)}${learning ? '&learning=1' : ''}` : '';
  const [attempt, setAttempt] = useState(0);
  const [response, setResponse] = useState<{ url: string; matches: (SearchResult | TagOption)[] | null }>();

  useEffect(() => {
    setResponse(undefined);
    if (!url) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = window.setTimeout(async () => {
      try {
        const result = await api.get<unknown>(url, signal);
        const matches = [...searchResults(result), ...tagOptions(result)];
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
  initial?: string;
  commands?: Command[];
  onDismiss: () => void;
}

/** Both entry points keep focus on the input while navigating the list. */
export default function WorkspaceSearch({ spaceId, commands, onDismiss, initial = '' }: SearchProps) {
  const navigate = useNavigate();
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const activeRow = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState(initial);
  const [review, showReview] = useState<string>();
  const canWatch = useApp(s => s.currentSpaceId === spaceId && hasAgentWork(s.spaces.find(space => space.id === spaceId)));
  const [selection, setSelection] = useState<string>();
  const term = query.trim();
  const { shortcuts, pathsEnabled } = useWorkspaceShortcuts(spaceId, term);
  const { matches, pending, failed, retry } = useWorkspaceSearch(spaceId, term, pathsEnabled);
  const palette = !!commands;
  const expanded = palette || !!term;
  const actions = (commands ?? []).filter(c => c.title.toLowerCase().includes(term.toLowerCase()));
  const exact = (item: Option) => item.title.toLowerCase() === term.toLowerCase();
  const items: Option[] = [...shortcuts, ...matches, ...actions]
    .sort((a, b) => Number(exact(b)) - Number(exact(a)));
  // Don't let a late response move a keyboard selection onto a different item.
  // A partial match is never consent to create or modify a page.
  const first = items[0];
  const selected = selection !== undefined ? items.findIndex(item => optionKey(item) === selection)
    : !term || (first?.kind === 'command' && first.writes && !exact(first)) ? -1 : 0;
  const active = items[selected];
  const feedback = pending ? 'Searching…' : failed ? 'Search failed.'
    : term === '#' ? (items.length ? '' : 'No tags yet') : term.length === 1 ? 'Type one more character to search.'
    : !items.length ? 'No matches' : '';

  useLayoutEffect(() => {
    activeRow.current?.scrollIntoView({ block: 'nearest' });
  }, [selected, term]);

  const changeQuery = (value: string) => {
    setQuery(value);
    setSelection(undefined);
  };

  const choose = async (item: Option) => {
    if (item.kind === 'tag') {
      changeQuery(item.title);
      input.current?.focus();
      return;
    }
    changeQuery('');
    onDismiss();
    if (item.kind === 'command') {
      try { await item.run(); } catch { toast(`Could not run “${item.title}”.`, 'error'); }
    } else {
      navigate(searchDestination(spaceId, item));
    }
  };

  return (
    <div className="relative" onBlur={e => {
      if (!palette && !review && !e.currentTarget.contains(e.relatedTarget)) changeQuery('');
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
          placeholder={palette ? 'Search or run a command…' : 'Search workspace…'}
          className="min-w-0 h-9 max-md:h-11 flex-1 bg-transparent text-base text-set-text placeholder:text-set-dim focus:outline-none md:text-sm"
          value={query}
          onChange={e => changeQuery(e.target.value)}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Escape' && !palette) {
              if (e.currentTarget.value) e.preventDefault();
              changeQuery('');
            } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              if (items.length) {
                const next = selected < 0 ? (e.key === 'ArrowDown' ? 0 : items.length - 1)
                  : Math.max(0, Math.min(items.length - 1, selected + (e.key === 'ArrowDown' ? 1 : -1)));
                setSelection(optionKey(items[next]));
              }
            } else if (e.key === 'Enter' && active) {
              e.preventDefault();
              void choose(active);
            }
          }}
        />
        {(palette || query) && (
          <button type="button" aria-label={palette ? 'Close command palette' : 'Clear search'}
            className="grid h-11 min-w-11 place-items-center rounded-md text-set-dim hover:text-set-text md:h-9 md:min-w-8"
            onMouseDown={e => e.preventDefault()}
            onClick={() => { if (palette) onDismiss(); else { changeQuery(''); input.current?.focus(); } }}>
            {palette && <kbd className="hidden rounded border border-set-border px-1.5 py-0.5 text-xs md:block">Esc</kbd>}
            <X size={17} className={palette ? 'md:hidden' : undefined} />
          </button>
        )}
      </div>
      {expanded && (
        <div className={palette ? '' : 'absolute z-50 mt-1.5 w-full set-card shadow-pop'}>
          <div id={listId} role="listbox" aria-label="Search results" aria-busy={pending}
            className={`overflow-y-auto overscroll-contain ${items.length ? 'p-1.5' : ''} ${palette ? 'max-h-[min(24rem,50dvh)]' : 'max-h-80'}`}>
            {items.map((item, i) => (
              <div key={optionKey(item)}
                ref={i === selected ? activeRow : undefined}
                id={`${listId}-${i}`} role="option" aria-selected={i === selected}
                className="set-search-option group flex min-h-10 cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm text-set-text max-md:min-h-11"
                onMouseDown={e => e.preventDefault()}
                onPointerMove={e => { if (e.pointerType === 'mouse' && selected !== i) setSelection(optionKey(item)); }}
                onClick={() => void choose(item)}>
                <ResultLabel item={item} compact={!palette} />
                {palette && <CornerDownLeft aria-hidden="true" size={14} className="invisible hidden shrink-0 text-set-accent group-aria-selected:visible md:block" />}
              </div>
            ))}
          </div>
          <div role="status" className={feedback ? 'flex min-h-12 items-center gap-2 px-3 text-sm text-set-dim' : 'sr-only'}>
            {feedback || `${items.length} ${items.length === 1 ? 'result' : 'results'}`}
            {failed && <button type="button" className="ml-auto min-h-10 px-1 font-medium text-set-text underline underline-offset-4"
              onMouseDown={e => e.preventDefault()}
              onClick={() => { input.current?.focus(); retry(); }}>Retry</button>}
          </div>
          {canWatch && !term.startsWith('#') && !pending && !failed && canFind(term) && <button type="button" aria-haspopup="dialog"
            className="flex min-h-11 w-full items-center gap-2 border-t border-set-border px-3 text-left text-sm font-medium text-set-accent hover:bg-set-panel2"
            onMouseDown={e => e.preventDefault()} onClick={() => showReview(term)}>
            <Radar size={16} aria-hidden/>Watch this search
          </button>}
        </div>
      )}
      {review && canWatch && <WatchSearch spaceId={spaceId} terms={review}
        back={() => {
          showReview(undefined);
          requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
        }}
        dismiss={() => { showReview(undefined); changeQuery(''); onDismiss(); }}/>}
    </div>
  );
}
