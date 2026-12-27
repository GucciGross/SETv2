import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { marked } from 'marked';
import { ArrowLeft, ArrowRight, BookOpen, Link2, Plug, Search, X } from 'lucide-react';
import { helpSections, searchHelp } from '../lib/helpTopics';

function HelpIndex({ active, mobile, close }: { active: string; mobile?: boolean; close?: () => void }) {
  const [input, setInput] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const results = useMemo(() => searchHelp(input), [input]);
  const navigate = useNavigate();
  const searching = !!input.trim();

  function clear() {
    setInput('');
    field.current?.focus();
  }

  return <nav aria-label="Help topics" className="flex h-full min-h-0 flex-col bg-set-panel p-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
    <div className="mb-2 flex min-h-11 items-center justify-between gap-2 pl-2">
      <span className="flex items-center gap-2 font-semibold"><BookOpen size={18} aria-hidden /> SET Help</span>
      {mobile && <button type="button" onClick={close} aria-label="Close help topics" className="grid size-11 place-items-center"><X size={18} /></button>}
    </div>
    <form role="search" className="relative mb-2" onSubmit={e => {
      e.preventDefault();
      if (searching && results.length) navigate(results[0].to);
    }}>
      <Search className="pointer-events-none absolute left-3 top-3.5 text-set-dim" size={16} aria-hidden />
      <input ref={field} type="text" value={input} onChange={e => setInput(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Escape' && input) { e.preventDefault(); e.stopPropagation(); clear(); }
        }}
        aria-label="Search help" placeholder="Search help" autoComplete="off" enterKeyHint="search"
        className="set-input min-h-11 pl-9 pr-11 text-base md:text-sm" />
      {input && <button type="button" aria-label="Clear search" onClick={clear}
        className="absolute right-0 top-0 grid size-11 place-items-center"><X size={16} /></button>}
    </form>
    <p role="status" className={searching && !results.length ? 'p-2 text-sm' : 'sr-only'}>
      {searching && (results.length ? results.length + (results.length === 1 ? ' topic' : ' topics') : 'No matching topics. Try fewer words.')}
    </p>
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[env(safe-area-inset-bottom)]">
      {results.map(({ label, parent, to }) => (
        <Link key={to} to={to} aria-current={to === (searching ? active : active.split('&')[0]) ? 'page' : undefined}
          className="flex min-h-11 flex-col justify-center rounded-md px-2.5 py-2 text-sm hover:bg-set-panel2 aria-[current=page]:bg-set-accent/10 aria-[current=page]:font-semibold aria-[current=page]:text-set-accent">
          {label}
          {parent && <span className="mt-0.5 text-xs font-normal text-set-dim">{parent}</span>}
        </Link>
      ))}
    </div>
  </nav>;
}

export default function DocsView({ standalone = false }: { standalone?: boolean }) {
  const { spaceId } = useParams();
  const { key } = useLocation();
  const [params] = useSearchParams();
  const menu = useRef<HTMLDialogElement>(null);
  const article = useRef<HTMLElement>(null);
  const anchor = useRef<HTMLHeadingElement>(null);
  const index = Math.max(0, helpSections.findIndex(s => s.id === params.get('section')));
  const section = helpSections[index];
  const prev = helpSections[index - 1];
  const next = helpSections[index + 1];
  const topic = section.blocks.find(t => t.topic && t.topic === params.get('topic'));
  const agentHelp = section.id === 'mcp' || section.id === 'agent-tools';
  const parsed = useMemo(() => section.blocks.map(block => ({
    ...block, html: marked.parse(block.body, { async: false }) as string,
  })), [section]);

  useLayoutEffect(() => {
    menu.current?.close();
    const container = article.current;
    const heading = anchor.current;
    if (container && heading) {
      heading.focus({ preventScroll: true });
      container.scrollTop = topic
        ? container.scrollTop + heading.getBoundingClientRect().top - container.getBoundingClientRect().top - 16
        : 0;
    }
  }, [key, topic]);

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 768px)');
    const close = () => menu.current?.close();
    desktop.addEventListener('change', close);
    return () => desktop.removeEventListener('change', close);
  }, []);

  return <div className="flex h-full min-h-0 min-w-0 flex-col md:flex-row">
    <div className="w-64 shrink-0 border-r border-set-border max-md:hidden">
      <HelpIndex active={topic?.to ?? section.to} />
    </div>
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center justify-between gap-x-4 border-b border-set-border px-4 pt-[env(safe-area-inset-top)] text-sm md:hidden">
        <button type="button" aria-haspopup="dialog" className="inline-flex min-h-12 items-center gap-2 font-medium"
          onClick={e => {
            // A pointer click in Safari doesn't focus the opener. Give Escape
            // a consistent return target before handing focus to the dialog.
            e.currentTarget.focus({ preventScroll: true });
            menu.current?.showModal();
            menu.current?.querySelector('input')?.focus();
          }}>
          <Search size={17} aria-hidden /> Search help
        </button>
        {standalone && <Link className="inline-flex min-h-11 items-center gap-1" to="/app">Open SET <ArrowRight size={15} aria-hidden /></Link>}
      </div>
      <article ref={article} aria-labelledby="help-title" className="min-h-0 min-w-0 flex-1 overflow-y-auto pr-[env(safe-area-inset-right)]">
        <div className="mx-auto max-w-3xl px-5 pb-24 pt-6 sm:px-10 sm:pt-9">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-x-5 gap-y-1">
            <h1 ref={!topic ? anchor : undefined} tabIndex={-1} id="help-title"
              className="set-display text-3xl focus:outline-none sm:text-4xl">{section.title}</h1>
            {standalone && <Link className="set-btn-ghost inline-flex min-h-11 items-center gap-1.5 text-sm max-md:hidden"
              to="/app">Open SET <ArrowRight size={16} aria-hidden /></Link>}
            {agentHelp && <Link to={spaceId ? '/app/space/' + spaceId + '/settings?tab=mcp' : '/agents'}
              className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-set-accent hover:underline">
              <Plug size={16} aria-hidden /> {spaceId ? 'Open Connections' : 'Client guides'}
            </Link>}
          </div>
          {parsed.map(({ heading, to, html, topic: id }) => (
            <div key={to} className="mt-5">
              {heading && <h2 tabIndex={-1} ref={topic?.topic === id ? anchor : undefined}
                className="text-xl font-semibold focus:outline-none">
                <Link to={to} className="group inline-flex min-h-11 items-center gap-2 hover:underline">
                  {heading}<Link2 className="shrink-0 text-set-dim group-hover:text-set-accent" size={16} aria-hidden />
                </Link>
              </h2>}
              <div className="prose-set max-w-none" dangerouslySetInnerHTML={{ __html: html }} />
            </div>
          ))}
          <nav aria-label="Adjacent guides" className="mt-10 flex flex-wrap gap-x-5 border-t border-set-border pt-3 text-sm">
            {prev && <Link to={prev.to} className="inline-flex min-h-11 items-center gap-1.5 hover:underline">
              <ArrowLeft size={16} aria-hidden />{prev.title}
            </Link>}
            {next && <Link to={next.to} className="ml-auto inline-flex min-h-11 items-center gap-1.5 text-set-accent hover:underline">
              {next.title}<ArrowRight size={16} aria-hidden />
            </Link>}
          </nav>
        </div>
      </article>
    </div>
    <dialog ref={menu} aria-label="Browse help" className="m-0 h-dvh max-h-none w-80 max-w-full bg-set-panel p-0 text-set-text backdrop:bg-black/60"
      onClick={e => { if (e.target === menu.current) menu.current.close(); }}>
      <HelpIndex mobile active={topic?.to ?? section.to} close={() => menu.current?.close()} />
    </dialog>
  </div>;
}
