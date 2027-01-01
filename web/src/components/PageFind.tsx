import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { ArrowUp, ChevronDown, ChevronUp, Search, X } from 'lucide-react';

const limit = 500;

// Search displayed prose, including phrases split by inline formatting. Never
// insert marks, move the editor's selection or dispatch a document transaction.
function findText(body: HTMLElement, term: string) {
  const matches: { range: Range; excerpt: string }[] = [];
  if (!term) return matches;
  const pattern = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
  for (const block of body.querySelectorAll('.prose-set :is(h1,h2,h3,h4,h5,h6,p,pre,li,th,td)')) {
    if (block.querySelector('p,li,pre') || !block.getClientRects().length) continue;
    const text = block.textContent ?? '';
    const nodes = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    let start = 0;
    let node = nodes.nextNode();
    function endpoint(index: number) {
      while (node && start + node.textContent!.length < index) {
        start += node.textContent!.length;
        node = nodes.nextNode();
      }
      return [node!, index - start] as const;
    }
    for (const match of text.matchAll(pattern)) {
      const range = document.createRange();
      range.setStart(...endpoint(match.index));
      range.setEnd(...endpoint(match.index + match[0].length));
      matches.push({ range, excerpt: text.slice(Math.max(0, match.index - 54), match.index + match[0].length + 54) });
      if (matches.length > limit) return matches;
    }
  }
  return matches;
}

export default function PageFind({ body, children }: { body: RefObject<HTMLElement>; children: React.ReactNode }) {
  const [open, show] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [query, type] = useState('');
  const [matches, setMatches] = useState<ReturnType<typeof findText>>([]);
  const [index, select] = useState(0);
  const trigger = useRef<HTMLButtonElement>(null);
  const selected = matches[index];
  const count = Math.min(matches.length, limit);

  useEffect(() => {
    const page = body.current?.closest<HTMLElement>('[data-reading-page]');
    if (!page) return;
    const update = () => setScrolled(page.scrollTop > 200);
    page.addEventListener('scroll', update);
    return () => page.removeEventListener('scroll', update);
  }, [body]);

  useLayoutEffect(() => {
    const root = body.current;
    if (!root || !open) return;
    const update = () => {
      setMatches(findText(root, query.trim()));
      select(0);
    };
    update();
    const observer = new MutationObserver(update);
    observer.observe(root, { childList: true, characterData: true, subtree: true });
    return () => observer.disconnect();
  }, [body, open, query]);

  useLayoutEffect(() => {
    const page = body.current?.closest<HTMLElement>('[data-reading-page]');
    if (!selected || !page) return;
    if (CSS.highlights) CSS.highlights.set('set-page-match', new Highlight(selected.range));
    page.scrollTop += selected.range.getBoundingClientRect().top - page.getBoundingClientRect().top - page.clientHeight / 2;
    return () => { CSS.highlights?.delete('set-page-match'); };
  }, [body, selected]);

  function close() {
    show(false);
    type('');
    setMatches([]);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }
  function move(by: number) {
    if (count) select((index + by + count) % count);
  }

  return <div className="set-page-find sticky top-0 z-20 mb-2 flex min-h-11 items-center justify-between gap-1 bg-set-bg text-sm">
    <div hidden={open}>{children}</div>
    {/* Tabbing to this sticky control can scroll the page to the top.
        Keep the focused button mounted until focus moves. */}
    {!open && <button type="button" className={'size-11 place-items-center ' + (scrolled ? 'grid' : 'hidden focus:grid')}
      aria-label="Back to top" onClick={() => {
        body.current?.closest('[data-reading-page]')?.scrollTo(0, 0);
        trigger.current?.focus({ preventScroll: true });
      }}><ArrowUp size={17} aria-hidden /></button>}
    <button type="button" ref={trigger} hidden={open} onClick={() => show(true)}
      className="min-h-11 font-medium hover:underline">
      <Search size={16} className="mr-1.5 inline" aria-hidden />Find in page
    </button>
    {open && <div role="search" aria-label="Page text" className="flex w-full flex-wrap items-center py-1"
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
        if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
          event.preventDefault();
          move(event.shiftKey ? -1 : 1);
        }
      }}>
      <input autoFocus className="set-input min-h-11 min-w-0 flex-[1_1_8rem] !w-auto text-base"
        type="search" autoComplete="off" aria-label="Find in page" placeholder="Find in page"
        value={query} onChange={event => type(event.target.value)} />
      <div className="ml-auto flex items-center">
        <span role="status" aria-atomic="true" className="px-2 tabular-nums text-set-dim">
          <span>{query.trim() && (selected ? (index + 1) + ' of ' + count + (matches.length > limit ? '+' : '') : 'No matches')}</span>
          {selected && <span className="sr-only"> · {selected.excerpt}</span>}
        </span>
        <button type="button" className="set-btn-ghost grid size-11 place-items-center" aria-label="Previous match"
          disabled={!selected} onClick={() => move(-1)}><ChevronUp size={18} aria-hidden /></button>
        <button type="button" className="set-btn-ghost grid size-11 place-items-center" aria-label="Next match"
          disabled={!selected} onClick={() => move(1)}><ChevronDown size={18} aria-hidden /></button>
        <button type="button" className="set-btn-ghost grid size-11 place-items-center" aria-label="Close find"
          onClick={close}><X size={18} aria-hidden /></button>
      </div>
    </div>}
  </div>;
}
