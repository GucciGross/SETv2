import { useState } from 'react';
import { ArrowRight, CalendarDays, FileSpreadsheet, FileText, Mail, Presentation } from 'lucide-react';
import { maxSources } from '../lib/draftReview';
import { listGoogleItems, readGoogleItems, type GoogleConfig } from '../lib/googleWorkspace';
import type { DraftConfig, Source } from '../lib/pageDrafts';

export type DriveSource = 'google' | 'sheet' | 'slides';
type Service = 'gmail' | 'calendar';
export type Destination = 'docs' | 'sheet' | 'slides' | Service;
export type EventTimes = { startISO: string; endISO: string };
type Run = (message: string, task: () => Promise<void>) => void;
const products = { gmail: 'Gmail', calendar: 'Calendar' };
const outputs = { docs: 'Google Doc', sheet: 'Google Sheet', slides: 'Google Slides', gmail: 'Gmail draft', calendar: 'Calendar event' };

export function GoogleSources({ config, disabled, pick, browse }: {
  config: DraftConfig; disabled: boolean;
  pick: (kind: DriveSource, range?: string) => void;
  browse: (service: Service) => void;
}) {
  const [range, setRange] = useState('');
  return <>
    <h4 className="font-semibold">Google Workspace</h4>
    <p className="text-xs text-set-dim">Choosing files loads Google services and requests access to files you choose or create. SET copies their text into this private draft.</p>
    <button className="draft-source" disabled={disabled} onClick={() => pick('google')}>
      <FileText size={15} /> Choose Google Docs</button>
    <button className="draft-source" disabled={disabled} onClick={() => pick('sheet', range.trim() || undefined)}>
      <FileSpreadsheet size={15} /> Choose Google Sheets</button>
    <details className="ml-6 text-xs text-set-dim">
      <summary className="cursor-pointer py-1">Limit sheet range{range.trim() && ' · ' + range.trim()}</summary>
      <input className="set-input mt-1 text-set-text" aria-label="Sheet range" value={range} maxLength={160}
        placeholder="A1:D20" onChange={e => setRange(e.target.value)} />
      <p className="mt-1">Optional A1 range for each selected spreadsheet.</p>
    </details>
    <button className="draft-source" disabled={disabled} onClick={() => pick('slides')}>
      <Presentation size={15} /> Choose Google Slides</button>
    {config.gmailEnabled && <button className="draft-source" disabled={disabled} onClick={() => browse('gmail')}>
      <Mail size={15} /> Browse Gmail</button>}
    {config.calendarEnabled && <button className="draft-source" disabled={disabled} onClick={() => browse('calendar')}>
      <CalendarDays size={15} /> Browse Calendar</button>}
  </>;
}

export function GoogleItems({ config, scope, service, sources, run, add }: {
  config: GoogleConfig; scope: string; service: Service; sources: Source[]; run: Run; add: (items: Source[]) => void;
}) {
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<Awaited<ReturnType<typeof listGoogleItems>>>();
  const [selected, setSelected] = useState<string[]>([]);
  const [preview, setPreview] = useState<Source[]>();
  const product = products[service];
  const remaining = maxSources - sources.length;
  const imported = new Set(sources.filter(s => s.kind === service).map(s => s.id));

  // A separate click loads the list, then another fetches only the chosen
  // bodies. Keep the preview local until the person accepts the import.
  function load() {
    setItems(undefined);
    setSelected([]);
    run('Loading ' + product + '…', async () => setItems(await listGoogleItems(config, scope, service, query.trim())));
  }
  function read() {
    run('Reading selected items…', async () => {
      const copies = await readGoogleItems(config, scope, service, selected);
      if (!copies.length) throw Error('No text was available. Check your selection and try again.');
      setPreview(copies.map(copy => ({ ...copy, kind: service })));
    });
  }
  if (preview) return <>
    <p>Check the {product} text for private details. Saving the draft stores these copies in SET. Combining sources with Copilot sends them to the provider you approve.</p>
    <div className="max-h-[44dvh] divide-y divide-set-border overflow-auto">
      {preview.map(item => <article key={item.id} className="space-y-2 py-3">
        <h4 className="font-semibold">{item.title}</h4>
        {item.warnings.map((warning, i) => <p key={i} className="text-set-warn">{warning}</p>)}
        <p className="whitespace-pre-wrap leading-relaxed" dir="auto">{item.text}</p>
      </article>)}
    </div>
    <div className="flex flex-wrap justify-between gap-2">
      <button className="set-btn-ghost" onClick={() => setPreview(undefined)}>Back to selection</button>
      <button className="set-btn-primary" onClick={() => run('Adding sources…', async () => add(preview))}>Add to sources</button>
    </div>
  </>;
  return <>
    <p>Loading {product} requests separate Google account access to {service === 'gmail' ? 'read your mailbox' : 'read events on calendars you own'}.
      This permission covers more than the items you select. Google receives your search.</p>
    <div className="flex flex-wrap gap-2">
      <input type="search" aria-label={'Search ' + product} placeholder={'Search ' + product} className="set-input min-w-0 flex-1 basis-48"
        value={query} onChange={e => { setQuery(e.target.value); setItems(undefined); setSelected([]); }} />
      <button className="set-btn" onClick={load}>Load {product}</button>
    </div>
    {items && <div className="max-h-[39dvh] divide-y divide-set-border overflow-auto">
      {!items.length && <p role="status">No matching items. Try another search.</p>}
      {items.map(item => {
        const added = imported.has(item.id);
        const checked = selected.includes(item.id);
        return <label key={item.id} className="flex min-h-11 cursor-pointer items-center gap-3 py-2">
          <input type="checkbox" aria-label={item.title} checked={checked} disabled={added || (!checked && selected.length >= remaining)}
            onChange={e => setSelected(e.target.checked ? [...selected, item.id] : selected.filter(id => id !== item.id))} />
          <span className="min-w-0"><span className="block font-medium" dir="auto">{item.title}</span>
            <span className="block text-xs text-set-dim">{added ? 'Already added' : item.detail}</span></span>
        </label>;
      })}
    </div>}
    {!!items?.length && <div className="flex flex-wrap items-center justify-between gap-2">
      <span role="status" className="text-set-dim">{selected.length} of {remaining} available slots</span>
      <button className="set-btn-primary" disabled={!selected.length} onClick={read}>Preview selected</button>
    </div>}
  </>;
}

// Reject local times that the browser silently normalizes across a DST gap.
function localDate(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return;
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  if (local.toISOString().slice(0, 16) === value) return date;
}

export function GoogleExport({ config, links, create, clearError }: {
  config: DraftConfig; links: Partial<Record<Destination, string>>;
  create: (kind: Destination, times?: EventTimes) => void; clearError: () => void;
}) {
  const [kind, setKind] = useState<Destination>('docs');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const from = localDate(start), to = localDate(end);
  const times = from && to && to > from ? { startISO: from.toISOString(), endISO: to.toISOString() } : undefined;
  const event = kind === 'calendar';
  const url = links[kind];
  const label = outputs[kind];
  function reset() { setConfirmed(false); clearError(); }
  return <>
    <label className="block font-semibold">Google destination
      <select className="set-input mt-1 block font-normal" value={kind}
        onChange={e => { reset(); setKind(e.target.value as Destination); }}>
        <option value="docs">Google Docs</option>
        <option value="sheet">Google Sheets</option>
        <option value="slides">Google Slides</option>
        {config.gmailEnabled && <option value="gmail">Gmail draft</option>}
        {config.calendarEnabled && <option value="calendar">Calendar event</option>}
      </select>
    </label>
    {url ? <a className="set-btn w-full" target="_blank" rel="noreferrer" href={url}>
      {kind === 'gmail' ? 'Open Gmail drafts' : 'Open new ' + label} <ArrowRight size={15} /></a> : <>
      <p>SET saves this draft privately, loads Google services and sends the title and plain text shown here to Google.</p>
      {kind === 'gmail' ? <p>Requests separate Gmail access to manage drafts and send email. SET creates an unsent draft without recipients.</p>
        : event ? <>
          <p>Requests separate access to edit events on calendars you own. The new event has no guests. Anyone who can view your calendar may see it.</p>
          <p className="text-set-dim">Local time · {Intl.DateTimeFormat().resolvedOptions().timeZone}</p>
          <label className="block">Event start
            <input className="set-input mt-1 block" type="datetime-local" value={start} required
              onChange={e => { reset(); setStart(e.target.value); }} />
          </label>
          <label className="block">Event end
            <input className="set-input mt-1 block" type="datetime-local" value={end} required
              onChange={e => { reset(); setEnd(e.target.value); }} />
          </label>
          {start && end && !times && <p role="alert" className="text-set-err">Choose valid local times with the end after the start.</p>}
          <label className="flex min-h-11 cursor-pointer items-center gap-2">
            <input type="checkbox" checked={confirmed} disabled={!times} onChange={e => setConfirmed(e.target.checked)} />
            Confirm event without guests
          </label>
        </> : <p className="text-set-dim">Requests access to the Drive files you choose or create. Makes a new file.</p>}
      <button className="set-btn w-full" disabled={event && !(times && confirmed)}
        onClick={() => create(kind, event ? times : undefined)}>Create {label}</button>
    </>}
  </>;
}
