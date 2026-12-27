import { useState } from 'react';
import { ArrowRight, Check, ChevronLeft, ChevronRight, Notebook, Square, Table2 } from 'lucide-react';
import { useApiResource } from '../../lib/useApiResource';
import { useApp, type Space } from '../../stores/app';
import { activeBot } from '../../lib/botLooks';
import { lessonBody } from '../TrainingPreview';
import Mascot from '../Mascot';
import { mayAddStarterTasks } from './StarterTaskLink';
import './starter.css';

const labels = {
  personal: 'Personal notes', team: 'Team onboarding', study: 'Study & research', builder: 'Engineering',
} as const;
type Persona = keyof typeof labels;
export interface StarterChoice { persona: Persona; openPage: number; sampleTasks?: true }
interface Starter {
  pages: { title: string; markdown: string }[];
  table?: { name: string; columns: { name: string }[]; rows: Record<string, string>[] };
  notebook?: { title: string; text: string };
}

function Extra({ table, notebook }: Starter) {
  return <details className="text-sm">
    <summary className="flex min-h-11 cursor-pointer items-center gap-2 py-2 text-set-dim hover:text-set-text">
      {table ? <Table2 aria-hidden size={16} className="shrink-0"/> : <Notebook aria-hidden size={16} className="shrink-0"/>}
      <span className="flex-1">{table ? `${table.name} · Database · ${table.rows.length} ${table.rows.length === 1 ? 'row' : 'rows'}` : notebook?.title}</span>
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

export default function StarterShelf({ space, onAdd, fromTasks }: {
  space: Space; onAdd: (choice: StarterChoice) => void; fromTasks: boolean;
}) {
  const [includeTasks, setIncludeTasks] = useState(false);
  const [persona, setPersona] = useState<Persona>(space.kind === 'team' ? 'team' : 'personal');
  const [index, setIndex] = useState(0);
  const bot = useApp(activeBot);
  const { data, loading, error, reload } = useApiResource<{ starters: Record<Persona, Starter>; taskSamples?: Record<Persona, string[]> }>(
    `/spaces/${space.id}/onboarding/starters`
  );
  const kit = data?.starters?.[persona];
  const rows = kit?.table?.rows.length ?? 0;
  const page = kit?.pages[index];
  const samples = mayAddStarterTasks(space) ? data?.taskSamples?.[persona] : undefined;
  const withTasks = !!samples?.length && (includeTasks || fromTasks);
  return <div className="set-starter [overflow-wrap:anywhere]" data-kit={persona}>
    <h2 id="welcome-heading" tabIndex={-1} className="set-display text-[1.65rem] focus:outline-none">{fromTasks ? 'Starter tasks' : 'Starter pages'}</h2>
    <div role="group" aria-label="Page sets" className="my-3 grid grid-cols-2 gap-2">
      {(Object.keys(labels) as Persona[]).map(id => <button type="button" key={id} data-kit={id} aria-pressed={id === persona}
        onClick={() => { if (persona !== id) setIncludeTasks(false); setPersona(id); setIndex(0); }} className="set-starter-cover">
        <span aria-hidden className="set-starter-book"/>
        <span className="min-w-0 flex-1">{labels[id]}</span>
        {id === persona && <Check size={16} aria-hidden className="shrink-0 text-set-accent"/>}
      </button>)}
    </div>
    {loading ? <p className="py-5 text-sm text-set-dim" role="status">Loading preview…</p> :
      error || !kit || !page || (fromTasks && !withTasks) ? <div className="space-y-3 py-3">
        <p role="alert" className="text-sm text-set-err">Couldn’t load starter pages. Nothing was added.</p>
        <button type="button" className="set-btn min-h-11" onClick={reload}>Retry preview</button>
      </div> :
      <>
        {fromTasks && samples && <TaskSamples tasks={samples} page={kit.pages[0].title}/>}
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
        {!fromTasks && !!samples?.length && <>
          <label className="flex min-h-11 cursor-pointer items-center gap-2 border-t border-set-border text-sm font-medium">
            <input type="checkbox" className="size-4 accent-set-accent" checked={includeTasks}
              onChange={e => setIncludeTasks(e.target.checked)}/>
            Include {samples.length} sample tasks
          </label>
          {includeTasks && <TaskSamples tasks={samples} page={kit.pages[0].title}/>}
        </>}
        <div className="flex items-center gap-2 border-t border-set-border py-3 text-[13px] leading-snug">
          {bot.enabled !== false && <span className="shrink-0" aria-hidden><Mascot config={bot} size={38} still/></span>}
          <p>Everyone in <strong>{space.name}</strong> can see {kit.pages.length + rows} pages{kit.table
            ? `, including ${rows} database ${rows === 1 ? 'row' : 'rows'}.`
            : ' and the notebook.'}</p>
        </div>
        <button type="button" className="set-btn-primary inline-flex min-h-11 w-full items-center justify-center gap-2 whitespace-normal"
          aria-description={fromTasks ? 'Opens My Tasks' : 'Opens ' + page.title}
          onClick={() => onAdd({ persona, openPage: fromTasks ? 0 : index, sampleTasks: withTasks || undefined })}>
          {fromTasks ? `Add set with ${samples?.length} tasks` : 'Add set and open this page'} <ArrowRight size={16} className="shrink-0" aria-hidden/>
        </button>
      </>}
  </div>;
}

function TaskSamples({ tasks, page }: { tasks: string[]; page: string }) {
  return <div className="set-starter-tasks mb-3 rounded-xl px-3 py-2 text-sm">
    <ul aria-label="Sample tasks">
      {tasks.map(task => <li className="flex items-center gap-2 py-0.5 font-medium" key={task}>
        <Square size={14} className="shrink-0 text-set-dim" aria-hidden/>{task}
      </li>)}
    </ul>
    <p className="mt-1 text-[13px]">Shared on <strong>{page}</strong> and in everyone’s My Tasks.</p>
  </div>;
}
