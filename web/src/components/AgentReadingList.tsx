import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Bookmark, Library, BookOpen, Check, ExternalLink, FileText, Plus, RefreshCw, Search, Send, X } from 'lucide-react';
import { useApp } from '../stores/app';
import { useNotebookCatalog } from '../lib/notebookCatalog';
import { useApiResource } from '../lib/useApiResource';
import { ApiError } from '../lib/api';
import { hasAgentWork } from '../lib/inbox';
import { maxQuestion, type QuestionSource } from '../lib/sourceQuestion';
import { checkedList, formats, listQuestion, readingQuery, refKey, sourceLimit, sourceShortcut, type OpenList, type Format } from '../lib/readingList';
import { useCopilotInteraction } from './copilot/CopilotDock';
import SourcePractice from './SourcePractice';
import SourceLists from './SourceLists';
import WatchSources from './connections/WatchSources';
import SearchSelection, { SourceMode, type SourceAction } from './connections/SearchSelection';
import QuestionAssignment from './connections/QuestionAssignment';
import { SourcePrompt } from './SourceQuestion';

const labels = { compare: 'Compare', summary: 'Summarize', checklist: 'Checklist' };
const titles = { page: 'Pages', notebook: 'Notebooks' };
const link = 'inline-flex min-h-11 items-center gap-1.5 font-medium underline underline-offset-4';
const setup = { target: '_blank', rel: 'noopener noreferrer' };

export default function AgentReadingList({ spaceId, initialPages, active }: { spaceId: string; initialPages: string[]; active: boolean }) {
  const pages = useApp(s => s.pages);
  const { notebooks, allNotebooks } = useNotebookCatalog();
  const location = useLocation();
  const [shortcut] = useState(() => initialPages.length ? undefined : sourceShortcut.safeParse(location.state).data);
  const local = useApp(s => hasAgentWork(s.spaces.find(space => space.id === spaceId)));
  const [mode, setMode] = useState<SourceAction>('ask');
  const [terms, writeTerms] = useState('');
  const [keywords, setKeywords] = useState('');
  const searching = mode === 'search';
  const kinds = shortcut?.questionKinds ?? (['page', 'notebook'] as const);
  const [kind, setKind] = useState<QuestionSource['kind']>(kinds[0]);
  const [query, search] = useState('');
  const [keys, choose] = useState(() => shortcut?.questionSources?.map(refKey) ?? initialPages.map(id => 'page:' + id));
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (shortcut?.questionSources) heading.current?.focus();
  }, [shortcut]);
  const [topic, write] = useState('');
  const [choice, setFormat] = useState<Format>();
  const format = choice ?? (keys.length > 1 ? 'compare' : 'summary');
  const [checking, check] = useState(false);
  const [lists, openLists] = useState<'browse' | 'save'>();
  const [current, setCurrent] = useState<OpenList>();
  const [listStatus, announce] = useState('');
  const [limit, show] = useState(10);
  const catalog = useMemo(() => {
    const map = new Map<string, QuestionSource>();
    for (const p of pages) map.set('page:' + p.id, { kind: 'page', id: p.id, title: p.title || 'Untitled page' });
    for (const n of notebooks) map.set('notebook:' + n.id, { kind: 'notebook', id: n.id, title: n.title || 'Untitled notebook' });
    return map;
  }, [pages, notebooks]);
  const selected = keys.map(key => catalog.get(key)).filter(item => item !== undefined);
  const term = query.trim().toLowerCase();
  const results = [...catalog.values()].filter(s => s.kind === kind && s.title.toLowerCase().includes(term));
  const books = selected.some(s => s.kind === 'notebook');
  const missing = keys.length !== selected.length;
  const ready = selected.length > 0 && !missing && (!books || !!topic.trim());
  function toggle(key: string) {
    check(false);
    announce('');
    choose(keys.includes(key) ? keys.filter(x => x !== key) : [...keys, key]);
  }
  const Icon = kind === 'page' ? FileText : BookOpen;
  return <div className="grid min-w-0 gap-8 text-sm lg:grid-cols-[1fr_1.25fr] lg:gap-12">
    <section aria-labelledby="pick-sources" className="min-w-0">
      <h2 className="text-xl font-semibold" id="pick-sources">
        Choose up to {sourceLimit} {kinds.length > 1 ? 'sources' : titles[kind].toLowerCase()}
      </h2>
      {kinds.length > 1 && <div className="mt-3 flex flex-wrap gap-x-4" role="group" aria-label="Source type">
        {kinds.map(type => <button key={type} type="button"
          aria-pressed={type === kind} className={'min-h-11 border-b-2 font-medium ' +
            (type === kind ? 'border-set-accent' : 'border-transparent text-set-dim')}
          onClick={() => { setKind(type); search(''); show(10); }}>{titles[type]}</button>)}
        {!shortcut && <button type="button" className="ml-auto inline-flex min-h-11 items-center gap-1.5 font-medium hover:underline"
          aria-haspopup="dialog" onClick={() => openLists('browse')}><Library size={16} aria-hidden/>Saved lists</button>}
      </div>}
      {!shortcut && active && lists && <SourceLists spaceId={spaceId} mode={lists} catalog={catalog}
        selected={selected} current={current} close={() => openLists(undefined)}
        removed={id => {
          if (id === current?.id) setCurrent(undefined);
          announce('List removed.');
        }}
        accept={(item, selection) => {
          if (selection) {
            choose(selection);
            check(false);
            requestAnimationFrame(() => {
              const el = heading.current;
              el?.focus({ preventScroll: true });
              if (window.matchMedia('(max-width: 1023px)').matches) el?.scrollIntoView({ block: 'start' });
            });
          }
          setCurrent(item);
          announce(selection ? '' : 'List saved.');
          openLists(undefined);
        }}/>}
      <div className="relative mt-3">
        <Search aria-hidden size={15} className="absolute left-3 top-3.5 text-set-dim"/>
        <input type="search" placeholder={'Find ' + titles[kind].toLowerCase()} aria-label="Search source titles"
          className="set-input min-h-11 !pl-9 !text-base" value={query} onChange={e => { search(e.target.value); show(10); }}/>
      </div>
      {kind === 'notebook' && allNotebooks.error ? <p role="alert">Couldn’t load notebooks.{' '}
        <button type="button" className={link} onClick={allNotebooks.reload}>Retry</button></p>
        : kind === 'notebook' && allNotebooks.loading ? <p role="status">Loading notebooks…</p>
        : <ul className="mt-2 max-h-56 divide-y divide-set-border overflow-y-auto overscroll-contain lg:max-h-96">
          {results.slice(0, limit).map(source => {
            const key = refKey(source), active = keys.includes(key);
            return <li key={key}>
              <button type="button" aria-pressed={active} disabled={!active && keys.length >= sourceLimit}
                className="flex min-h-12 w-full items-center gap-2 rounded-md px-1 py-2 text-left hover:bg-set-panel2 disabled:opacity-50"
                onClick={() => toggle(key)}>
                <Icon aria-hidden size={16} className="shrink-0 text-set-dim"/>
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{source.title}</span>
                {active ? <Check size={17} aria-hidden className="shrink-0 text-set-accent"/> : <Plus size={17} aria-hidden className="shrink-0 text-set-dim"/>}
              </button>
            </li>;
          })}
          {results.length > limit && <li><button type="button" className={link} onClick={() => show(limit + 20)}>Show more</button></li>}
          {!results.length && <li className="py-3 text-set-dim">{term ? 'No matching titles.' : 'No ' + titles[kind].toLowerCase() + ' yet.'}</li>}
        </ul>}
    </section>

    <section className="min-w-0 [overflow-wrap:anywhere]" aria-labelledby="agent-request">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-set-border pb-3">
        <h2 id="agent-request" className="scroll-mt-20 text-xl font-semibold" ref={heading} tabIndex={-1}>{searching ? 'Search sources' : mode === 'watch' ? 'Watch changes' : mode === 'quiz' ? 'Quick practice' : 'Your question'}</h2>
        <span role="status" className="tabular-nums text-set-dim">{keys.length} of {sourceLimit} selected</span>
      </div>
      <ol className="divide-y divide-set-border">
        {keys.map((key, i) => {
          const item = catalog.get(key);
          const title = item?.title ?? 'Unavailable source';
          return <li key={key} className="flex min-w-0 items-center gap-3">
            <span className="tabular-nums text-set-dim">{i + 1}.</span>
            {item ? <Link {...setup} className="min-w-0 flex-1 py-2 font-medium hover:underline"
              to={'/app/space/' + spaceId + '/' + item.kind + '/' + item.id}>{title} <ExternalLink className="inline" size={13} aria-hidden/></Link>
              : <span className="flex-1">{title}</span>}
            <button type="button" aria-label={'Remove ' + title} onClick={() => toggle(key)}
              className="set-btn-ghost grid size-11 shrink-0 place-items-center"><X aria-hidden size={15}/></button>
          </li>;
        })}
      </ol>
      {!shortcut && <div className="flex flex-wrap items-center justify-between gap-x-3">
        <span className="text-set-dim" role="status">{listStatus || current?.name}</span>
        {!!keys.length && !missing && <button type="button" className={link + ' underline-offset-4'} aria-haspopup="dialog"
          onClick={() => openLists('save')}><Bookmark size={15} aria-hidden/>{current ? 'Edit list' : 'Save list'}</button>}
      </div>}
      {!shortcut && <SourceMode mode={mode} change={setMode} search={local || searching} practice/>}
      {mode !== 'ask' ? active && selected.length && !missing
        ? <Review key={keys.join(',')} spaceId={spaceId} selected={selected} format={format}
          topic={searching ? keywords : terms} search={searching ? setKeywords : undefined}
          watching={mode === 'watch'} practice={mode === 'quiz' ? writeTerms : undefined}/>
        : <p className="my-4 text-set-dim" role="status">{missing ? 'Remove unavailable sources to continue.' : 'Choose a page or notebook.'}</p>
      : <>
      <label className="mt-4 block">
        <span className="font-semibold">What should the agent look for?</span>
        <span className="text-set-dim">{books ? ' Required for notebooks' : ' Optional for pages'}</span>
        <textarea className="set-input mt-2 min-h-24 !text-base" maxLength={maxQuestion} value={topic}
          onChange={e => write(e.target.value)} placeholder={keys.length > 1 ? 'Where do the sources disagree?' : 'Which steps should I follow?'}/>
      </label>
      <div role="group" aria-label="Answer format" className="mt-2 flex flex-wrap gap-1 rounded-lg border border-set-border bg-set-bg p-1">
        {(Object.keys(formats) as Format[]).map(key => <button key={key} type="button"
          aria-pressed={key === format} onClick={() => setFormat(key)}
          className="min-h-11 flex-auto whitespace-nowrap rounded-md px-1.5 font-medium text-set-dim aria-pressed:bg-set-panel aria-pressed:text-set-accent aria-pressed:shadow-sm">
          {labels[key]}
        </button>)}
      </div>
      {shortcut && missing && <p role="status" className="mt-3">Remove unavailable sources to continue.</p>}
      {active && (checking || shortcut) && ready ? <Review spaceId={spaceId} selected={selected} format={format}
        topic={topic} preferred={shortcut?.questionAgent}/>
        : !shortcut && <>
          <button className="set-btn-primary mt-5 min-h-11" type="button" disabled={!ready} onClick={() => check(true)}>Check sources and access</button>
          <p className="mt-2 text-set-dim">{missing ? 'Remove unavailable sources to continue.' :
            'This check stays in SET. Review the prompt before you send it.'}</p>
        </>}
      </>}
    </section>
  </div>;
}

function Review({ spaceId, selected, format, topic, preferred, search, watching, practice }: {
  practice?: (topic: string) => void; search?: (query: string) => void;
  spaceId: string; selected: QuestionSource[]; format: Format; topic: string; preferred?: string; watching?: boolean;
}) {
  const { data, loading, error, reload } = useApiResource<unknown>(readingQuery(spaceId, selected));
  const copilot = useCopilotInteraction();
  const [unavailable, setUnavailable] = useState(false);
  const [tracking, setTracking] = useState(false);
  const base = '/app/space/' + spaceId + '/settings?tab=';
  useEffect(() => {
    window.addEventListener('focus', reload);
    return () => window.removeEventListener('focus', reload);
  }, [reload]);
  if (loading && !data) return <p role="status" className="mt-4">Checking sources and connections…</p>;
  const list = checkedList(selected, data);
  if (!list || error) return <div role="alert" className="mt-4">
    {error instanceof ApiError && [403, 404].includes(error.status)
      ? 'Check your agent access and remove any unavailable or superseded sources.' : 'Couldn’t verify all sources and connections.'}{' '}
    <button type="button" className={link} onClick={reload}>Retry</button>
  </div>;
  const empty = list.sources.findIndex(s => s.kind === 'notebook' && !s.readySources);
  if (empty >= 0) return <div role="status" className="mt-4">{selected[empty].title} has no indexed sources yet. Remove the notebook or wait for indexing.{' '}
    <button type="button" className={link} onClick={reload}>Retry</button>
  </div>;
  if (practice) return list.practice ? <>
    <label className="mt-4 block font-medium">Keywords <span className="font-normal text-set-dim">· Optional</span>
      <input type="search" value={topic} onChange={e => practice(e.currentTarget.value)} placeholder="Any topic"
        autoComplete="off" maxLength={120} className="set-input mt-1.5 block min-h-11 w-full text-base"/>
    </label>
    <SourcePractice spaceId={spaceId} sources={selected} topic={topic} loading={loading}/>
  </> : <p role="status" className="mt-3 text-set-dim">Quick practice is unavailable on this server.</p>;
  if (watching) return <WatchSources spaceId={spaceId} selected={selected}
    options={list.mcp === 'enabled' ? list.localSearch : undefined} loading={loading} reload={reload}/>;
  if (search) return <SearchSelection spaceId={spaceId} selected={selected} query={topic} setQuery={search}
    options={list.mcp === 'enabled' ? list.localSearch : undefined} loading={loading} reload={reload}/>;
  const question = listQuestion(list, format, topic);
  const ready = list.copilot === 'personal' || list.copilot === 'workspace';
  const busy = copilot?.sending || (copilot && copilot.state !== 'idle');
  const connected = list.mcp === 'enabled' && !!list.clients.length;
  const agents = list.mcp === 'enabled' ? list.assignees ?? [] : [];
  const Alternatives = agents.some(agent => agent.id === preferred || agent.pickup?.mode === 'set') ? 'details' : 'div';
  return <div className="mt-5 border-t border-set-border pt-4 leading-relaxed">
    {!preferred && !tracking && <h3 className="flex items-center gap-2 font-semibold" role="status"><Check size={17} className="text-set-ok" aria-hidden/>Sources verified</h3>}
    {agents.length ? <QuestionAssignment spaceId={spaceId} agents={agents} sources={selected} preferred={preferred} onTracking={setTracking}
      instructions={listQuestion(list, format, topic, true)} loading={loading} reload={reload}
      summary={labels[format] + ' · ' + (topic.trim() || selected.length + (selected.length === 1 ? ' source' : ' sources'))}/>
      : preferred ? <p role="status" className="my-2">No connected agent can answer from all selected sources.</p>
      : <p className="my-2 text-set-dim">The prompt includes your question, instructions and source IDs. The agent can retrieve content with its existing permissions.</p>}
    <div hidden={tracking}>
      <Alternatives>
        {Alternatives === 'details' && <summary className="min-h-11 cursor-pointer py-2.5 font-medium">Other ways to ask</summary>}
        <SourcePrompt key={question} question={question} canCopy={list.mcp === 'enabled'}/>
        {ready && <div className="mt-3">
          <button type="button" className="set-btn-primary inline-flex min-h-11 items-center gap-2" disabled={!!busy || !question}
            onClick={e => {
              if (spaceId !== useApp.getState().currentSpaceId || busy || !question) return;
              setUnavailable(!copilot?.sendPrompt(question, labels[format] + ' · ' + selected.length + ' sources', e.currentTarget));
            }}><Send size={15} aria-hidden/>Send to {list.copilot === 'personal' ? 'personal' : 'workspace'} Copilot</button>
          {busy && <p role="status" className="mt-1">Finish the current Copilot session first.</p>}
          {unavailable && <p role="alert">Copilot isn’t ready. Try again when connected.</p>}
        </div>}
        {!ready && list.copilot !== 'denied' && <Link {...setup} className={link} to={base + 'providers'}>Check Copilot setup <ExternalLink size={13} aria-hidden/></Link>}
        {list.mcp === 'enabled' && <div className="mt-2">
          {connected && !agents.length && <p>Copy the question into {list.clients.join(' or ')} and choose this workspace.</p>}
          <Link {...setup} className={link} to={base + 'mcp' + (connected || agents.length ? '&connect=access' : '')}>
            {connected || agents.length ? 'Review access' : 'Connect an agent with MCP'} <ExternalLink size={13} aria-hidden/>
          </Link>
        </div>}
      </Alternatives>
      <button type="button" className="mt-1 flex min-h-11 items-center gap-2 text-set-dim hover:underline" onClick={reload}>
        <RefreshCw size={14} aria-hidden/>Recheck access
      </button>
    </div>
  </div>;
}
