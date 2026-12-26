import { useState } from 'react';
import { ArrowRight, Check, ChevronLeft, ChevronRight, Notebook, Table2 } from 'lucide-react';
import { useApiResource } from '../../lib/useApiResource';
import { useApp, type Space } from '../../stores/app';
import { activeBot } from '../../lib/botLooks';
import { lessonBody } from '../TrainingPreview';
import Mascot from '../Mascot';
import './starter.css';

const labels = {
  personal: 'Personal notes', team: 'Team onboarding', study: 'Study & research', builder: 'Engineering',
} as const;
type Persona = keyof typeof labels;
export interface StarterChoice { persona: Persona; openPage: number }
interface Starter {
  pages: { title: string; markdown: string }[];
  table?: { name: string; columns: { name: string }[]; rows: Record<string, string>[] };
  notebook?: { title: string; text: string };
}

function Extra({ table, notebook }: Starter) {
  return <details className="text-sm">
    <summary className="flex min-h-11 cursor-pointer items-center gap-2 py-2 text-set-dim hover:text-set-text">
      {table ? <Table2 aria-hidden size={16} className="shrink-0"/> : <Notebook aria-hidden size={16} className="shrink-0"/>}
      <span className="flex-1">{table ? `${table.name} · Database · ${table.rows.length} rows` : notebook?.title}</span>
      <ChevronRight size={16} aria-hidden className="shrink-0"/>
    </summary>
    {table && <table className="mb-2 w-full table-fixed text-left text-[13px]">
      <caption className="sr-only">{table.name}</caption>
      <thead><tr>{table.columns.map(c => <th key={c.name} scope="col">{c.name}</th>)}</tr></thead>
      <tbody>{table.rows.map(row => <tr key={row.Name} className="border-t border-set-border">
        {table.columns.map(c => <td key={c.name} className="py-1 pr-2 align-top">{row[c.name]}</td>)}
      </tr>)}</tbody>
    </table>}
    {notebook && <p className="mb-3 whitespace-pre-line">{notebook.text}</p>}
  </details>;
}

export default function StarterShelf({ space, onAdd }: { space: Space; onAdd: (choice: StarterChoice) => void }) {
  const [persona, setPersona] = useState<Persona>(space.kind === 'team' ? 'team' : 'personal');
  const [index, setIndex] = useState(0);
  const bot = useApp(activeBot);
  const { data, loading, error, reload } = useApiResource<{ starters: Record<Persona, Starter> }>(
    `/spaces/${space.id}/onboarding/starters`
  );
  const kit = data?.starters?.[persona];
  const page = kit?.pages[index];
  return <div className="set-starter [overflow-wrap:anywhere]" data-kit={persona}>
    <h2 id="welcome-heading" tabIndex={-1} className="set-display text-[1.65rem] focus:outline-none">Starter pages</h2>
    <div role="group" aria-label="Page sets" className="my-3 grid grid-cols-2 gap-2">
      {(Object.keys(labels) as Persona[]).map(id => <button type="button" key={id} data-kit={id} aria-pressed={id === persona}
        onClick={() => { setPersona(id); setIndex(0); }} className="set-starter-cover">
        <span aria-hidden className="set-starter-book"/>
        <span className="min-w-0 flex-1">{labels[id]}</span>
        {id === persona && <Check size={16} aria-hidden className="shrink-0 text-set-accent"/>}
      </button>)}
    </div>
    {loading ? <p className="py-5 text-sm text-set-dim" role="status">Loading preview…</p> :
      error || !kit || !page ? <div className="space-y-3 py-3">
        <p role="alert" className="text-sm text-set-err">Couldn’t load starter pages. Nothing was added.</p>
        <button type="button" className="set-btn min-h-11" onClick={reload}>Retry preview</button>
      </div> :
      <>
        <section aria-label="Page preview" className="set-starter-preview">
          <div className="set-starter-spread">
            <button type="button" className="set-btn-ghost" aria-label="Previous page" onClick={() => setIndex((index + kit.pages.length - 1) % kit.pages.length)}>
              <ChevronLeft size={17} aria-hidden/>
            </button>
            <div role="status" aria-atomic="true" className="min-w-0 flex-1 text-center">
              <div className="text-xs font-medium text-set-dim">Page {index + 1} of {kit.pages.length}</div>
              <h3 className="mt-0.5 text-base font-semibold leading-tight">{page.title}</h3>
            </div>
            <button type="button" className="set-btn-ghost" aria-label="Next page" onClick={() => setIndex((index + 1) % kit.pages.length)}>
              <ChevronRight size={17} aria-hidden/>
            </button>
          </div>
          <div className="set-starter-copy prose-set" key={persona + index}>{lessonBody(page.markdown)}</div>
        </section>
        <Extra {...kit} key={persona}/>
        <div className="flex items-center gap-2 border-t border-set-border py-3 text-[13px] leading-snug">
          {bot.enabled !== false && <span className="shrink-0" aria-hidden><Mascot config={bot} size={38} still/></span>}
          <p>Everyone in <strong>{space.name}</strong> can see all {kit.pages.length} pages and the {kit.notebook ? 'notebook' : 'database'}.</p>
        </div>
        <button type="button" className="set-btn-primary inline-flex min-h-11 w-full items-center justify-center gap-2 whitespace-normal"
          aria-description={'Opens ' + page.title} onClick={() => onAdd({ persona, openPage: index })}>
          Add set and open this page <ArrowRight size={16} className="shrink-0" aria-hidden/>
        </button>
      </>}
  </div>;
}
