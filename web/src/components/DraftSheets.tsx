import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useApp } from '../stores/app';
import { maxSources, sourceLimit } from '../lib/draftReview';
import type { Source } from '../lib/pageDrafts';
import { useSheetDrag } from '../lib/sheetDrag';
import './draftSheets.css';

export function DraftSheet({ title, close, children, error, busy }: {
  title: string; close: () => void; children: ReactNode; error: string; busy: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const grip = useSheetDrag(ref, close, { tall: true, disabled: !!busy });
  const heading = useId();
  useLayoutEffect(() => {
    const element = ref.current!;
    const opener = document.activeElement;
    element.toggleAttribute('data-instant', !!opener?.matches(':focus-visible'));
    element.showModal();
    if (window.matchMedia('(min-width: 640px) and (pointer: fine)').matches)
      element.querySelector<HTMLInputElement>('input[type="search"]')?.focus({ preventScroll: true });
    return () => element.close();
  }, []);
  return <dialog ref={ref} aria-labelledby={heading} className="set-card draft-sheet text-set-text shadow-pop"
    onCancel={e => { e.preventDefault(); e.stopPropagation(); if (!busy) close(); }}>
    <header className="draft-sheet-header">
      <div aria-hidden="true" className="draft-sheet-grip" {...grip} />
      <h3 id={heading} className="set-display">{title}</h3>
      <button type="button" aria-label="Close panel" className="set-btn-ghost" disabled={!!busy} onClick={close}><X size={18} /></button>
    </header>
    <fieldset className="draft-sheet-content space-y-4" aria-busy={!!busy} disabled={!!busy}>
      {children}
    </fieldset>
    {(error || busy) && <p className={`draft-sheet-status ${error ? 'text-set-err' : 'text-set-dim'}`}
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
    <label className="block font-medium">Find SET pages
      <input type="search" className="set-input mt-1.5 font-normal" value={query}
        onChange={e => setQuery(e.target.value)} placeholder="Search by title" />
    </label>
    <div className="draft-sheet-pages">
      {available.map(p => <label key={p.id}>
        <input type="checkbox" checked={selected.includes(p.id)}
          disabled={!selected.includes(p.id) && selected.length >= remaining}
          onChange={e => setSelected(e.target.checked ? [...selected, p.id] : selected.filter(id => id !== p.id))} />
        <span dir="auto">{p.title || 'Untitled'}</span>
      </label>)}
      {!available.length && <p className="text-set-dim">No more matching pages.</p>}
    </div>
    <div className="draft-sheet-actions">
      <span role="status" className="text-set-dim">{selected.length} of {remaining} available slots</span>
      <button className="set-btn-primary" disabled={!selected.length} onClick={() => add(selected)}>Add pages</button>
    </div>
  </>;
}

export function PasteSource({ add, protect }: { add: (source: Source) => void; protect: (dirty: boolean) => void }) {
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  return <>
    <label className="block font-medium">Source title
      <input className="set-input mt-1.5 font-normal" value={title} maxLength={160} placeholder="Pasted text"
        onChange={e => { setTitle(e.target.value); protect(!!(e.target.value || text)); }} />
    </label>
    <label className="block font-medium">Source text
      <textarea className="set-input mt-1.5 block font-normal leading-relaxed" rows={8} value={text}
        onChange={e => { setText(e.target.value); protect(!!(title || e.target.value)); }} />
    </label>
    {text.length > sourceLimit && <p role="alert">Use up to 60,000 characters.</p>}
    <div className="draft-sheet-actions">
      <span className="text-set-dim">{text.length.toLocaleString()} / {sourceLimit.toLocaleString()} characters</span>
      <button className="set-btn-primary" disabled={!text.trim() || text.length > sourceLimit}
        onClick={() => add({ kind: 'paste', id: crypto.randomUUID(), title: title.trim() || 'Pasted text', text, warnings: [] })}>Add text</button>
    </div>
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
    <article className="draft-sheet-preview" aria-label={source.title} tabIndex={0}>
      <h4 className="set-display" dir="auto">{source.title}</h4>
      {source.warnings.map((message, i) => <p key={i} className="text-set-warn">{message}</p>)}
      {quote && position < 0 && <p className="text-set-warn">Exact quote unavailable. Check the full source.</p>}
      <p dir="auto" className="whitespace-pre-wrap text-base leading-relaxed">{!source.text ? 'Empty page' : !quote || position < 0 ? source.text
        : <>{source.text.slice(0, position)}<mark ref={marker} className="bg-set-warn/20 text-set-text">{quote}</mark>
          {source.text.slice(position + quote.length)}</>}</p>
    </article>
    {!locked && <div className="draft-sheet-actions">
      <button className="set-btn-ghost" onClick={remove}>Remove source</button>
      <button className="set-btn-primary" disabled={!source.text.trim()} onClick={append}>Append to draft</button>
    </div>}
  </>;
}
