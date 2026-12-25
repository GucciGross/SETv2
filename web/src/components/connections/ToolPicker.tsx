import { useState } from 'react';
import { filterTools, toolNames, type CatalogTool, type Policy } from '../../lib/toolPolicy';

type Props = {
  catalog: CatalogTool[];
  policy: Policy;
  assignments: string[];
  questions: string[];
  raw: string;
  update: (raw: string) => void;
};

export default function ToolPicker({ catalog, policy, assignments, questions, raw, update }: Props) {
  const [filter, setFilter] = useState<'all' | 'selected' | 'work' | 'questions'>('all');
  const [query, setQuery] = useState('');
  const selected = toolNames(raw);
  const group = filter === 'work' ? assignments : filter === 'questions' ? questions : undefined;
  const visible = filterTools(catalog, query, filter === 'selected' ? selected : group);
  const remaining = group?.filter(name => !selected.includes(name)) ?? [];
  const others = selected.filter(name => !group?.includes(name)).length;
  const tab = 'min-h-11 px-2 text-sm font-medium border-b-2 border-transparent aria-pressed:border-set-accent aria-pressed:text-set-accent';
  function choose(name: string, checked: boolean) {
    update((checked ? [...selected, name] : selected.filter(n => n !== name)).join(', '));
  }
  return <div className="min-w-0">
    <div className="mb-2 flex flex-wrap items-center gap-x-2 border-b border-set-border" role="group" aria-label="Filter tools">
      <button type="button" className={tab} aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>All tools</button>
      <button type="button" className={tab} aria-pressed={filter === 'selected'} onClick={() => setFilter('selected')}>Selected ({selected.length})</button>
      {!!assignments.length && <button type="button" className={tab} aria-pressed={filter === 'work'}
        onClick={() => { setFilter('work'); setQuery(''); }}>Assignments</button>}
      {!!questions.length && <button type="button" className={tab} aria-pressed={filter === 'questions'}
        onClick={() => { setFilter('questions'); setQuery(''); }}>Questions</button>}
    </div>
    {group && <div className="mb-2 flex flex-wrap items-center justify-between gap-x-2">
      <p className="min-w-0 flex-1 basis-60 text-set-dim">
        {filter === 'questions' && <>Page reads and notebook searches can include shared sources outside the assignment. </>}
        {policy === 'granted'
          ? 'An editor or owner must grant Read and reply or Read and write.'
          : 'This access level blocks replies. Review “As authorized” before enabling assignments.'}
        {filter === 'questions' && others > 0 && <span className="block font-medium text-set-text">
          {others} other {others === 1 ? 'tool stays' : 'tools stay'} selected.
        </span>}
      </p>
      {!!remaining.length && !query && <button className="set-btn my-1 min-h-11" type="button"
        onClick={() => update([...selected, ...remaining].join(', '))}>
        Add {remaining.length} {remaining.length === 1 ? 'missing tool' : 'missing tools'}
      </button>}
    </div>}
    <input className="set-input min-h-11 w-full" aria-label="Search tools" placeholder="Search tools" type="search"
      value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); }} />
    <p role="status" className="sr-only">{visible.length} tools shown, {selected.length} selected</p>
    <div className={'my-1 divide-y divide-set-border ' + (group ? '' : 'max-h-60 overflow-y-auto overscroll-contain')}
      role="group" aria-label="Tool choices">
      {visible.map(tool => <label key={tool.name} className="flex min-h-11 cursor-pointer items-start gap-3 py-2 pr-2">
        <input className="mt-1 shrink-0" type="checkbox" checked={selected.includes(tool.name)}
          onChange={e => choose(tool.name, e.target.checked)} />
        <span className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-3">
          <span className="min-w-0 [overflow-wrap:anywhere]">
            {tool.title && tool.title !== tool.name && <span className="block first-letter:uppercase">{tool.title}</span>}
            <code className="text-xs text-set-dim">{tool.name}</code>
          </span>
          <span className="text-xs font-semibold text-set-dim">
            {tool.draft && 'Private · '}{tool.reply ? 'Reply' : tool.readOnly === undefined ? '' : tool.readOnly ? 'Read' : 'Write'}
          </span>
        </span>
      </label>)}
      {!visible.length && <p className="py-3 text-set-dim">{query ? 'No matching tools.' : 'No tools selected.'}</p>}
    </div>
    <details>
      <summary className="w-fit cursor-pointer py-3 text-set-accent">Paste tool names</summary>
      <textarea className="set-input w-full font-mono text-xs" aria-label="Allowed tool names" rows={3}
        value={raw} onChange={e => update(e.target.value)} placeholder="read_document, update_document, request_approval" />
    </details>
  </div>;
}
