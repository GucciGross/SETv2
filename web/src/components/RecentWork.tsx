import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, BookOpen, FileText, History, X } from 'lucide-react';
import { Landscape, type HomeScene } from './scenery/Landscape';
import type { useRecentWork } from '../lib/useRecentWork';

type HistoryList = ReturnType<typeof useRecentWork>;

export default function RecentWork({ history, base, scene }: { history: HistoryList; base: string; scene?: HomeScene }) {
  const { items, change, paused, error } = history;
  const [manage, setManage] = useState(false);
  if (!history.available) return null;
  if (paused) return <div className="mt-4 flex flex-wrap items-center gap-x-3 text-sm text-set-dim">
    Recently opened is off for this workspace on this device.
    <button type="button" className="min-h-11 font-medium text-set-accent hover:underline" onClick={() => change('enable')}>Turn on</button>
    {error && <span role="alert">Couldn’t save this setting. Check your browser storage.</span>}
  </div>;
  if (!items.length && !manage) return null;

  return <section className="mt-7 min-w-0 first:mt-0" aria-labelledby="opened-heading">
    <div className="flex flex-wrap items-center justify-between gap-x-4">
      <h2 id="opened-heading" className="text-lg font-semibold">Continue your work</h2>
      <button type="button" aria-expanded={manage} onClick={() => setManage(open => !open)}
        className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-set-dim hover:underline">
        <History size={15} aria-hidden/> {manage ? 'Done' : 'On this device'}
      </button>
    </div>
    {manage && <div className="mb-2 text-sm leading-relaxed text-set-dim">
      <p>This browser remembers the last five pages and notebooks you opened in this workspace. Removing a shortcut leaves your work intact.</p>
      <div className="flex flex-wrap gap-x-5">
        <button type="button" className="min-h-11 font-medium text-set-accent hover:underline" onClick={() => change('clear')}>Clear list</button>
        <button type="button" className="min-h-11 font-medium text-set-accent hover:underline" onClick={() => change('pause')}>Clear and turn off</button>
      </div>
    </div>}
    {error && <p role="alert" className="text-sm text-set-err">Couldn’t update this list. Check your browser storage and try again.</p>}
    {!items.length && <p role="status" className="text-sm text-set-dim">No recent items on this device.</p>}
    <ul className="divide-y divide-set-border border-t border-set-border">
      {items.map(({ kind, title, route }, index) => {
        const Icon = kind === 'page' ? FileText : BookOpen;
        if (!index && scene && scene !== 'off' && !manage) return <li key={route} className="py-2">
          <Landscape scene={scene}>
            <span className="inline-flex items-center gap-2 text-sm font-medium text-set-accent">
              <Icon size={16} aria-hidden/> {kind === 'page' ? 'Page' : 'Notebook'} · Last opened
            </span>
            <h3 className="mb-4 mt-3 line-clamp-2 text-2xl font-semibold leading-tight tracking-tight">{title}</h3>
            <Link to={base + '/' + route} className="set-btn-primary inline-flex min-h-11 items-center gap-3">
              Reopen {kind === 'page' ? 'page' : 'notebook'} <span className="sr-only">{title}</span><ArrowRight size={16} aria-hidden />
            </Link>
          </Landscape>
        </li>;
        return <li key={route} className="flex min-w-0 items-center gap-2">
          <Link to={base + '/' + route} className="group flex min-h-14 min-w-0 flex-1 items-center gap-3 py-3">
            <Icon size={18} aria-hidden className="shrink-0 text-set-accent"/>
            <div className="min-w-0 flex-1">
              <p className="text-xs text-set-dim">{kind === 'page' ? 'Page' : 'Notebook'}{!index && ' · Last opened'}</p>
              <p className="mt-0.5 line-clamp-2 font-medium underline-offset-4 [overflow-wrap:anywhere] group-hover:underline">{title}</p>
            </div>
            {!manage && <ArrowRight size={17} aria-hidden className="shrink-0 text-set-dim group-hover:text-set-accent" />}
          </Link>
          {manage && <button type="button" aria-label={'Remove ' + title + ' from recently opened'}
            className="set-btn-ghost grid size-11 shrink-0 place-items-center p-0" onClick={() => change({ remove: route })}>
            <X size={17} aria-hidden/>
          </button>}
        </li>;
      })}
    </ul>
  </section>;
}
