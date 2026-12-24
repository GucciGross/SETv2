import { useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ArrowRight, ArrowUpRight, BookOpen, Bot, Check, Copy, Download, ListChecks, Play, RefreshCw } from 'lucide-react';
import { useApp } from '../stores/app';
import AgentReadingList from '../components/AgentReadingList';
import { api } from '../lib/api';
import { planOptions, planText, runPlan, savedSections, sectionsFor, type Plan, type Section } from '../lib/workPlan';
import { sourceLimit } from '../lib/readingList';

const link = 'inline-flex min-h-11 items-center gap-1.5 text-sm font-medium underline-offset-4 hover:underline';

export default function WorkflowsView() {
  const { spaceId } = useParams();
  const user = useApp(s => s.user?.id);
  const space = useApp(s => s.currentSpaceId === spaceId && s.spaces.find(item => item.id === spaceId));
  const paths = useApp(s => s.surfaces.paths);
  if (!space || !user) return null;
  const agent = space.role === 'owner' || !space.permissions || space.permissions.some(p => p === 'mcpUse' || p === 'aiUse');
  const allowed = sectionsFor(space, paths);
  return <Workflows key={[user, spaceId, ...allowed, agent].join(':')} user={user} space={space.id} allowed={allowed} agent={agent}/>;
}

function Workflows({ user, space, allowed, agent }: { user: string; space: string; allowed: Section[]; agent: boolean }) {
  const [params, setParams] = useSearchParams();
  const handoff = agent && params.get('view') === 'agent';
  const [pages, setPages] = useState<string[] | undefined>(handoff ? [] : undefined);
  // Remember a palette/deep-link visit too. Keep the draft only in this
  // workspace's component. Recheck permissions each time the user returns.
  useEffect(() => { if (handoff && !pages) setPages([]); }, [handoff, pages]);
  function ask(ids: string[]) {
    setPages(ids);
    setParams({ view: 'agent' });
    document.querySelector('[data-scroll-root]')?.scrollTo({ top: 0 });
  }
  return <div className="set-view">
    <header className="flex flex-wrap items-center justify-between gap-x-4">
      <h1 className="set-display text-4xl sm:text-[2.625rem]">Workflows</h1>
      <Link className={link} to={'/app/space/' + space + '/inbox'}>Inbox <ArrowUpRight size={15} aria-hidden/></Link>
    </header>
    {agent && <div className="mb-6 mt-5 flex flex-wrap gap-x-6 border-b border-set-border text-sm font-medium" role="group" aria-label="Choose workflow">
      <button type="button" aria-pressed={!handoff} className={link + ' -mb-px border-b-2 ' + (handoff ? 'border-transparent text-set-dim' : 'border-set-accent')}
        onClick={() => setParams({})}><ListChecks size={17} aria-hidden/>My plan</button>
      <button type="button" aria-pressed={handoff} className={link + ' -mb-px border-b-2 ' + (!handoff ? 'border-transparent text-set-dim' : 'border-set-accent')}
        onClick={() => { if (!handoff) ask(pages ?? []); }}><Bot size={17} aria-hidden/>Ask across sources</button>
    </div>}
    <div hidden={handoff} className="mt-5">
      <PlanBuilder space={space} storageKey={'set-plan:' + user + ':' + space} allowed={allowed} ask={agent ? ask : undefined}/>
    </div>
    {agent && (pages || handoff) && <div hidden={!handoff}>
      <AgentReadingList key={pages?.join(',') ?? ''} active={handoff} spaceId={space} initialPages={pages ?? []}/>
    </div>}
  </div>;
}

function PlanBuilder({ space, storageKey, allowed, ask }: {
  space: string; storageKey: string; allowed: Section[]; ask?: (ids: string[]) => void;
}) {
  const [sources, choose] = useState(() => {
    try { return savedSections(allowed, localStorage.getItem(storageKey)); }
    catch { return savedSections(allowed); }
  });
  const [saved, setSaved] = useState('');
  const [plan, setPlan] = useState<Plan>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const current = useRef<AbortController>();
  useEffect(() => () => current.current?.abort(), []);
  function save() {
    try {
      localStorage.setItem(storageKey, JSON.stringify(sources));
      setSaved('Saved on this device.');
    } catch { setSaved('Couldn’t save in this browser. You can still run the plan.'); }
  }
  async function build() {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    setBusy(true);
    setError(false);
    setPlan(undefined);
    try {
      const result = await runPlan(space, sources, url => api.get(url, controller.signal));
      if (!controller.signal.aborted) setPlan(result);
    } catch {
      if (!controller.signal.aborted) setError(true);
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(16rem,1fr)_1.9fr] lg:gap-12">
    <section aria-label="Plan setup">
      <h2 className="text-xl font-semibold">Build a checklist</h2>
      <p className="mt-2 text-sm leading-relaxed text-set-dim">Choose what to collect each time you run it. Only your choices can be saved.</p>
      <fieldset disabled={busy} className="mt-3 divide-y divide-set-border border-y border-set-border">
        <legend className="sr-only">Checklist sources</legend>
        {allowed.map(key => <label key={key} className="flex min-h-12 cursor-pointer items-center gap-3 py-2 text-sm font-medium">
          <input type="checkbox" className="size-4 shrink-0 accent-set-accent" checked={sources.includes(key)}
            onChange={e => {
              choose(e.target.checked ? [...sources, key] : sources.filter(s => s !== key));
              setSaved(''); setPlan(undefined); setError(false);
            }}/>{planOptions[key]}
        </label>)}
      </fieldset>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button type="button" className="set-btn-primary inline-flex min-h-11 items-center gap-2" disabled={busy || !sources.length} onClick={build}>
          {busy || plan ? <RefreshCw size={15} aria-hidden className={busy ? 'motion-safe:animate-spin' : ''}/> : <Play size={15} aria-hidden/>}
          {busy ? 'Collecting…' : plan ? 'Run again' : 'Run plan'}
        </button>
        <button type="button" className={link + ' disabled:opacity-50'} disabled={!sources.length || busy} onClick={save}>Save choices</button>
      </div>
      <p className="mt-1 text-sm text-set-dim" role="status">{saved}</p>
    </section>
    <section aria-label="Private checklist" className="min-w-0" aria-busy={busy}>
      {error || !!plan?.failed.length ? <div role="alert" className="mb-4 border-l-2 border-set-warn pl-4 text-sm">
        <p>Couldn’t collect {error ? 'your plan' : plan?.failed.map(k => planOptions[k]).join(', ')}. Retry or uncheck the missing sources.</p>
        <button type="button" className={link + ' underline'} onClick={build}>Retry</button>
      </div> : null}
      {plan ? <Checklist plan={plan} ask={ask}/> : !error && <div className="border-t border-set-border py-6 lg:border-l lg:border-t-0 lg:px-8">
        <BookOpen className="text-set-accent" size={24} aria-hidden/>
        <h2 className="mt-3 text-lg font-semibold">{busy ? 'Reading your selected sources…' : 'Your private plan'}</h2>
        <p className="mt-2 max-w-md text-sm leading-relaxed text-set-dim">Collect up to six items per source. Review the list, open the original work or download your selection. Running this won’t mark anything read or complete.</p>
      </div>}
    </section>
  </div>;
}

function Checklist({ plan, ask }: { plan: Plan; ask?: (ids: string[]) => void }) {
  const [skip, setSkip] = useState<string[]>([]);
  const [copy, setCopy] = useState<'idle' | 'done' | 'manual'>('idle');
  const chosen = plan.groups.map(g => ({ ...g, items: g.items.filter((_, i) => !skip.includes(g.key + i)) }));
  const items = chosen.flatMap(g => g.items);
  const pages = [...new Set(items.flatMap(item => item.pageId ? [item.pageId] : []))];
  const output = planText(chosen, plan.at, window.location.origin);
  function download() {
    const url = URL.createObjectURL(new Blob([output], { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'SET-checklist.txt';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  return <>
    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
      <h2 className="text-xl font-semibold">Your private plan</h2>
      <p className="text-xs text-set-dim" role="status">{items.length} selected · {plan.at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</p>
    </div>
    <p className="mt-1 text-sm text-set-dim">Select items to include. Changes here leave the originals untouched.</p>
    {plan.groups.map(g => <section className="mt-4" key={g.key}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 border-b border-set-border">
        <h3 className="py-2 font-semibold">{planOptions[g.key]}</h3>
        {g.more && <Link className={link} to={g.link}>View all <ArrowUpRight size={14} aria-hidden/></Link>}
      </div>
      {g.items.length ? <ul className="divide-y divide-set-border">
        {g.items.map((item, i) => <li key={i} className="flex items-center gap-2 text-sm">
          <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3 py-2">
            <input type="checkbox" className="size-4 shrink-0 accent-set-accent" checked={!skip.includes(g.key + i)}
              onChange={e => { setCopy('idle'); setSkip(e.target.checked ? skip.filter(k => k !== g.key + i) : [...skip, g.key + i]); }}/>
            <span className="min-w-0 [overflow-wrap:anywhere]">{item.title}
              {item.note && <span className="mt-0.5 block text-xs text-set-dim">{item.note}</span>}
            </span>
          </label>
          <Link aria-label={'Open ' + item.title} title="Open original" className="grid size-11 shrink-0 place-items-center rounded-lg hover:bg-set-panel2" to={item.link}>
            <ArrowUpRight size={17} aria-hidden/>
          </Link>
        </li>)}
      </ul> : <p className="py-3 text-sm text-set-dim">No matching items.</p>}
    </section>)}
    {!plan.failed.length && !!items.length && <footer className="mt-5 border-t border-set-border pt-3">
      <p className="text-xs leading-relaxed text-set-dim">Includes selected text and links to this workspace. Only share with authorized people.</p>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
        <button type="button" className={'set-btn ' + link} onClick={async () => {
          try { await navigator.clipboard.writeText(output); setCopy('done'); } catch { setCopy('manual'); }
        }}>{copy === 'done' ? <Check size={15} aria-hidden/> : <Copy size={15} aria-hidden/>}
          {copy === 'done' ? 'Copied' : 'Copy checklist'}</button>
        <button type="button" className={link} onClick={download}><Download size={15} aria-hidden/>Download text</button>
        {ask && !!pages.length && pages.length <= sourceLimit && <button type="button" className={link} onClick={() => ask(pages)}>
          Ask about {pages.length === 1 ? '1 page' : pages.length + ' pages'}<ArrowRight size={15} aria-hidden/>
        </button>}
      </div>
      {ask && pages.length > sourceLimit && <p className="mt-1 text-sm text-set-dim">Choose up to {sourceLimit} pages to ask about together.</p>}
      {copy === 'manual' && <textarea readOnly aria-label="Copy checklist manually" onFocus={e => e.target.select()}
        className="set-input mt-2 min-h-36 text-sm" value={output}/>}
    </footer>}
  </>;
}
