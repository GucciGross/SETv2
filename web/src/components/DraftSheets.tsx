import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useApp } from '../stores/app';
import { maxSources, sourceLimit } from '../lib/draftReview';
import type { Source } from '../lib/pageDrafts';

export function DraftSheet({ title, close, children, error, busy }: {
  title: string; close: () => void; children: ReactNode; error: string; busy: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = ref.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return <dialog ref={ref} aria-label={title} className="set-card draft-sheet p-0 text-sm text-set-text shadow-pop backdrop:bg-black/50"
    onCancel={e => { e.preventDefault(); if (!busy) close(); }}>
    <header className="flex shrink-0 items-center justify-between gap-2 border-b border-set-border py-1 pl-5 pr-2">
      <h3 className="font-semibold">{title}</h3>
      <button aria-label="Close panel" className="set-btn-ghost" disabled={!!busy} onClick={close}><X size={18} /></button>
    </header>
    <fieldset className="min-h-0 min-w-0 space-y-4 overflow-auto overscroll-contain p-5" disabled={!!busy}>
      {children}
    </fieldset>
    {(error || busy) && <p className={`border-t border-set-border p-3 ${error ? 'text-set-err' : 'text-set-dim'}`}
      role={error ? 'alert' : 'status'}>{error || busy}</p>}
  </dialog>;
}

export function PageChoices({ sources, add }: { sources: Source[]; add: (ids: string[]) => void }) {
  const pages = useApp(s => s.pages);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const available = pages.filter(p => p.title.toLowerCase().includes(query.trim().toLowerCase()) &&
    !sources.some(s => s.kind === 'page' && s.id === p.id));
  const remaining = maxSources - sources.length;
  return <>
    <input type="search" className="set-input" aria-label="Find SET pages" value={query}
      onChange={e => setQuery(e.target.value)} placeholder="Search by title" />
    <div className="max-h-[43dvh] divide-y divide-set-border overflow-y-auto">
      {available.map(p => <label key={p.id} className="flex min-h-11 cursor-pointer items-center gap-3 py-2">
        <input type="checkbox" checked={selected.includes(p.id)}
          disabled={!selected.includes(p.id) && selected.length >= remaining}
          onChange={e => setSelected(e.target.checked ? [...selected, p.id] : selected.filter(id => id !== p.id))} />
        {p.title || 'Untitled'}
      </label>)}
      {!available.length && <p className="text-set-dim">No more matching pages.</p>}
    </div>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span role="status" className="text-set-dim">{selected.length} of {remaining} available slots</span>
      <button className="set-btn-primary" disabled={!selected.length} onClick={() => add(selected)}>Add pages</button>
    </div>
  </>;
}

export function PasteSource({ add, protect }: { add: (source: Source) => void; protect: (dirty: boolean) => void }) {
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  return <>
    <label className="block">Source title
      <input className="set-input mt-1" value={title} maxLength={160} placeholder="Pasted text"
        onChange={e => { setTitle(e.target.value); protect(!!(e.target.value || text)); }} />
    </label>
    <label className="block">Source text
      <textarea className="set-input mt-1 block" rows={9} value={text}
        onChange={e => { setText(e.target.value); protect(!!(title || e.target.value)); }} />
    </label>
    {text.length > sourceLimit && <p role="alert">Use up to 60,000 characters.</p>}
    <button className="set-btn-primary" disabled={!text.trim() || text.length > sourceLimit}
      onClick={() => add({ kind: 'paste', id: crypto.randomUUID(), title: title.trim() || 'Pasted text', text, warnings: [] })}>Add text</button>
  </>;
}

export function SourcePreview({ source, quote, locked, append, remove }: {
  source: Source; quote?: string; locked: boolean; append: () => void; remove: () => void;
}) {
  const position = quote ? source.text.indexOf(quote) : -1;
  const marker = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const frame = requestAnimationFrame(() => marker.current?.scrollIntoView({ block: 'center' }));
    return () => cancelAnimationFrame(frame);
  }, []);
  return <>
    <h4 className="set-display text-3xl">{source.title}</h4>
    {source.warnings.map((message, i) => <p key={i} className="text-set-warn">{message}</p>)}
    {!locked && <div className="flex flex-wrap gap-2">
      <button className="set-btn" disabled={!source.text.trim()} onClick={append}>Append to draft</button>
      <button className="set-btn-ghost" onClick={remove}>Remove source</button>
    </div>}
    {quote && position < 0 && <p className="text-set-warn">Exact quote unavailable. Check the full source.</p>}
    <p className="whitespace-pre-wrap leading-relaxed">{!source.text ? 'Empty page' : !quote || position < 0 ? source.text
      : <>{source.text.slice(0, position)}<mark ref={marker} className="bg-set-warn/20 text-set-text">{quote}</mark>
        {source.text.slice(position + quote.length)}</>}</p>
  </>;
}
