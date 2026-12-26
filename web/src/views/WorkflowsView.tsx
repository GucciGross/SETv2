import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ArrowRight, ArrowUpRight, Bot, Check, ChevronDown, Copy, Download, ListChecks, Pin, PinOff, Play, RefreshCw } from 'lucide-react';
import { useApp } from '../stores/app';
import AgentReadingList from '../components/AgentReadingList';
import { api, ApiError } from '../lib/api';
import { PlanShelf } from '../components/scenery/PlanShelf';
import { planOptions, planPin, planText, runPlan, savedSections, sectionsFor, type Plan, type PlanPin, type Section } from '../lib/workPlan';
import { sourceLimit } from '../lib/readingList';
import { canAskAcrossSources } from '../lib/workspaceNavigation';

const link = 'inline-flex min-h-11 items-center gap-1.5 text-sm font-medium underline-offset-4 hover:underline';

export default function WorkflowsView() {
  const { spaceId } = useParams();
  const user = useApp(s => s.user?.id);
  const space = useApp(s => s.currentSpaceId === spaceId && s.spaces.find(item => item.id === spaceId));
  const paths = useApp(s => s.surfaces.paths);
  if (!space || !user) return null;
  const agent = canAskAcrossSources(space);
  const allowed = sectionsFor(space, paths);
  // Learning Paths can finish loading after a member starts a question.
  // Only the plan depends on those options. Reset both on an access change.
  const session = [user, spaceId, space.role, agent, ...(space.permissions ?? [])].join(':');
  return <Workflows key={session} user={user} space={space.id} allowed={allowed} agent={agent}/>;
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
      <PlanBuilder key={allowed.join(':')} user={user} active={!handoff} space={space} storageKey={'set-plan:' + user + ':' + space} allowed={allowed} ask={agent ? ask : undefined}/>
    </div>
    {agent && (pages || handoff) && <div hidden={!handoff}>
      <AgentReadingList key={pages?.join(',') ?? ''} active={handoff} spaceId={space} initialPages={pages ?? []}/>
    </div>}
  </div>;
}

function PlanBuilder({ user, active, space, storageKey, allowed, ask }: {
  user: string; active: boolean;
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
  const [pin, setPin] = useState<PlanPin>();
  const [pinError, explain] = useState('');
  const [saving, setSaving] = useState(false);
  const [expanded, expand] = useState(false);
  const [conflict, changed] = useState(false);
  const pinUrl = '/spaces/' + space + '/my-plan';
  const pinned = !!pin?.sections.length;
  const missing = pin?.sections.some(key => !allowed.includes(key));
  const modified = pin && allowed.some(key => sources.includes(key) !== pin.sections.includes(key));
  const [compact, setCompact] = useState(() => window.matchMedia('(max-width: 1023px)').matches);
  useEffect(() => {
    const media = window.matchMedia('(max-width: 1023px)');
    const resize = () => setCompact(media.matches);
    media.addEventListener('change', resize);
    return () => media.removeEventListener('change', resize);
  }, []);
  const canFold = pinned || (compact && !!plan && !plan.failed.length);
  const folded = canFold && !expanded;
  const canPin = pin && !conflict && !!plan && !plan.failed.length && (!pinned || modified || missing);
  const locked = busy || saving;
  useEffect(() => () => current.current?.abort(), []);
  function save() {
    try {
      localStorage.setItem(storageKey, JSON.stringify(sources));
      setSaved('Saved on this device.');
    } catch { setSaved('Couldn’t save in this browser. You can still run the plan.'); }
  }
  const collect = useCallback(async (keys: Section[]) => {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    setBusy(true);
    setError(false);
    setPlan(undefined);
    try {
      const result = await runPlan(space, keys, url => api.get(url, controller.signal));
      if (!controller.signal.aborted) {
        setPlan(result);
        if (!result.failed.length) expand(false);
      }
    } catch {
      if (!controller.signal.aborted) setError(true);
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }, [space]);

  // Opening Ask across sources directly must not run a private plan.
  // Keep a plan intact when switching tabs to prepare an assignment.
  useEffect(() => {
    if (!active || pin || pinError) return;
    const controller = new AbortController();
    const { signal } = controller;
    api.get(pinUrl, signal).then(value => {
      if (signal.aborted) return;
      const data = planPin.parse(value);
      setPin(data);
      if (data.sections.length) {
        const keys = allowed.filter(key => data.sections.includes(key));
        choose(keys);
        expand(keys.length !== data.sections.length);
        if (keys.length) void collect(keys);
      }
    }).catch(() => {
      if (!signal.aborted) explain('Couldn’t load your pinned sources.');
    });
    return () => controller.abort();
  }, [active, pinUrl, pin, pinError, allowed, collect]);

  async function store(keys: Section[]) {
    if (!pin || locked || conflict) return;
    setSaving(true);
    explain('');
    setSaved('');
    try {
      const data = planPin.parse(await api.put(pinUrl, { revision: pin.revision, sections: keys }));
      if (data.sections.length !== keys.length || keys.some(key => !data.sections.includes(key))) throw Error('Save not confirmed');
      setPin(data);
      expand(false);
      setSaved(keys.length ? 'Pinned to Home.' : 'Removed from Home.');
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        explain('Your plan changed on another device.');
        changed(true);
      } else if (e instanceof ApiError && e.status === 403) explain('Access changed. Check your sources or reload the workspace.');
      else explain('Couldn’t confirm the change. Try again.');
    } finally { setSaving(false); }
  }
  function refreshPin() {
    setPin(undefined);
    setPlan(undefined);
    setSaved('');
    changed(false);
    explain('');
  }
  const build = () => void collect(sources);
  if (!pin && !pinError) return <p role="status" className="my-5 text-sm text-set-dim">Loading plan…</p>;

  return <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(16rem,1fr)_1.9fr] lg:gap-12">
    <section aria-label="Plan setup">
      <div className="flex flex-wrap items-center justify-between gap-x-2">
        <h2 className="text-xl font-semibold">{pinned ? 'Pinned sources' : 'Sources'}</h2>
        {canFold && <button type="button" aria-expanded={expanded} className={link} onClick={() => expand(!expanded)}>
          {expanded ? 'Hide sources' : 'Edit sources'}<ChevronDown size={16} aria-hidden className={expanded ? 'rotate-180' : ''}/>
        </button>}
      </div>
      {missing && <p role="status" className="mt-2 text-sm">Some pinned sources are unavailable.</p>}
      <fieldset hidden={folded} disabled={locked} className="mt-3 divide-y divide-set-border border-y border-set-border">
        <legend className="sr-only">Checklist sources</legend>
        {allowed.map(key => <label key={key} className="flex min-h-12 cursor-pointer items-center gap-3 py-2 text-sm font-medium">
          <input type="checkbox" className="size-4 shrink-0 accent-set-accent" checked={sources.includes(key)}
            onChange={e => {
              choose(e.target.checked ? [...sources, key] : sources.filter(s => s !== key));
              setSaved(''); setPlan(undefined); setError(false);
            }}/>{planOptions[key]}
        </label>)}
      </fieldset>
      <div className={'flex flex-wrap items-center gap-x-4 gap-y-1 ' + (folded ? 'mt-1' : 'mt-4')}>
        <button type="button" className="set-btn-primary inline-flex min-h-11 items-center gap-2" disabled={locked || !sources.length} onClick={build}>
          {busy || plan ? <RefreshCw size={15} aria-hidden className={busy ? 'motion-safe:animate-spin' : ''}/> : <Play size={15} aria-hidden/>}
          {busy ? 'Collecting…' : plan ? 'Run again' : 'Run plan'}
        </button>
        {!pinned && !folded && <button type="button" className={link + ' disabled:opacity-50'} disabled={!sources.length || locked} onClick={save}>Save choices</button>}
        {pinned && <button type="button" className={link} disabled={locked || conflict} onClick={() => store([])}>
          <PinOff size={15} aria-hidden/>Unpin
        </button>}
        {canPin && <button type="button" className={link + ' text-set-accent'} disabled={locked || !sources.length}
          onClick={() => store(sources)}><Pin size={16} aria-hidden/>{pinned ? 'Update pinned sources' : 'Pin to Home'}</button>}
      </div>
      {canPin && <p className="mt-1 text-sm text-set-dim">Pin sources across devices. Items refresh when you open the plan.</p>}
      {pinError && <p role="alert" className="mt-3 text-sm">{pinError}{' '}
        {(!pin || conflict) && <button type="button" className={link + ' underline'} disabled={locked} onClick={refreshPin}>
          {conflict ? 'Load latest' : 'Retry'}
        </button>}
      </p>}
      <p className="flex flex-wrap items-center gap-x-2 text-sm text-set-dim" role="status">
        {saved}
        {pinned && saved && <Link className={link + ' text-set-accent'} to={'/app/space/' + space}>
          Open Home<ArrowRight size={15} aria-hidden/>
        </Link>}
      </p>
    </section>
    <section aria-label="Private checklist" className="min-w-0" aria-busy={busy}>
      {error || !!plan?.failed.length ? <div role="alert" className="mb-4 border-l-2 border-set-warn pl-4 text-sm">
        <p>Couldn’t collect {error ? 'your plan' : plan?.failed.map(k => planOptions[k]).join(', ')}. Retry or uncheck the missing sources.</p>
        <button type="button" className={link + ' underline'} onClick={build}>Retry</button>
      </div> : null}
      {plan ? <Checklist plan={plan} ask={ask} user={user} space={space} keys={sources}/> : !error && <>
        <PlanShelf user={user} space={space} keys={sources} busy={busy}/>
        <p className="mt-4 max-w-md text-sm leading-relaxed text-set-dim">Up to six items per source. Running a plan leaves work and read status unchanged.</p>
      </>}
    </section>
  </div>;
}

function Checklist({ plan, ask, user, space, keys }: {
  plan: Plan; ask?: (ids: string[]) => void; user: string; space: string; keys: Section[];
}) {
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
    <PlanShelf user={user} space={space} keys={keys} busy={false} plan={plan} count={items.length}/>
    {!plan.failed.length && plan.groups.some(g => g.items.length) &&
      <p className="mt-3 text-sm text-set-dim">Select items for your checklist.</p>}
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
