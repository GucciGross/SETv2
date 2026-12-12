import { useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ArrowDown, ArrowUp, Check, Plus, X } from 'lucide-react';
import { ApiError } from '../lib/api';
import RecallFields from './RecallFields';
import type { PathStep } from '../lib/learningPaths';
import type { PageMeta } from '../stores/app';

export interface PathDraft {
  title: string;
  description: string;
  items: PathStep[];
}

interface Props {
  pages: PageMeta[];
  initial?: Pick<PathDraft, 'title' | 'items'> & { description?: string | null };
  onSave: (draft: PathDraft) => Promise<void>;
  onCancel: () => void;
}

const stepButton = 'set-btn-ghost grid size-9 max-md:size-11 place-items-center disabled:opacity-30 disabled:pointer-events-none motion-safe:enabled:active:scale-95';
const pageTitle = (page: PageMeta) => page.title.trim() || 'Untitled';

export default function PathEditor({ pages, initial, onSave, onCancel }: Props) {
  const [title, setTitle] = useState(initial?.title ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  // An existing path can reference the same page twice. Keep each note with its step.
  const [steps, setSteps] = useState(() => (initial?.items ?? []).map((item, key) => ({ item, key })));
  const nextKey = useRef(steps.length);
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const pageById = useMemo(() => new Map(pages.map(page => [page.id, page])), [pages]);
  const selected = new Map(steps.map(({ item }, i) => [item.pageId, i + 1]));
  const term = query.trim().toLowerCase();
  const matches = pages.filter(page => pageTitle(page).toLowerCase().includes(term));
  const missing = steps.some(({ item }) => !pageById.has(item.pageId));
  const valid = title.trim().length > 0 && !missing && steps.every(({ item }) =>
    !item.recall || (item.recall.question.trim() && item.recall.answer.trim()));
  const moved = useRef<HTMLButtonElement | null>(null);

  // At either end of the list the pressed arrow becomes disabled.
  useLayoutEffect(() => {
    const arrow = moved.current;
    if (!arrow) return;
    moved.current = null;
    const target = arrow.disabled ? arrow.parentElement?.querySelector<HTMLButtonElement>('button:enabled') : arrow;
    target?.focus();
    target?.scrollIntoView({ block: 'nearest' });
  }, [steps]);

  function add(page: PageMeta) {
    if (selected.has(page.id)) return;
    setSteps([...steps, { key: nextKey.current++, item: { pageId: page.id } }]);
    setAnnouncement(`Added ${pageTitle(page)} as step ${steps.length + 1}.`);
  }

  function move(index: number, delta: -1 | 1, name: string, arrow: HTMLButtonElement) {
    const target = index + delta;
    const next = [...steps];
    [next[index], next[target]] = [next[target], next[index]];
    moved.current = arrow;
    setSteps(next);
    setAnnouncement(`${name} moved to step ${target + 1}.`);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving || !valid) return;
    setSaving(true);
    setError('');
    try {
      await onSave({ title: title.trim(), description, items: steps.map(step => step.item) });
    } catch (reason) {
      setError(reason instanceof ApiError && reason.status === 409
        ? 'This path has assignments or progress. Clone to reuse its pages or choose New revision for separate copies.'
        : 'Could not save the path. Your edits are still here. Try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="set-card p-3 sm:p-4 mb-4 text-sm" aria-label={initial ? 'Edit path' : 'New path'} onSubmit={save}>
      <fieldset disabled={saving} className="min-w-0 space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="min-w-0 font-medium">
            Path title
            <input autoFocus required className="set-input mt-1 font-normal" value={title} onChange={e => setTitle(e.target.value)} />
          </label>
          <label className="min-w-0 font-medium">
            Description <span className="font-normal text-set-dim">(optional)</span>
            <textarea rows={1} className="set-input mt-1 block resize-y font-normal" value={description} onChange={e => setDescription(e.target.value)} />
          </label>
        </div>

        <div className="grid gap-4 grid-cols-[repeat(auto-fit,minmax(min(100%,17rem),1fr))]">
          <div className="min-w-0">
            <label className="block font-medium">
              Search pages
              <input ref={search} type="search" autoComplete="off" className="set-input mt-1 font-normal" value={query}
                onChange={e => setQuery(e.target.value)}
                onKeyDown={e => {
                  if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
                  e.preventDefault();
                  if (matches.length) add(matches[0]);
                }} />
            </label>
            <div className="mt-1 max-h-48 overflow-y-auto p-1 sm:max-h-64">
              {matches.map(page => {
                const position = selected.get(page.id);
                const name = pageTitle(page);
                return (
                  <button key={page.id} type="button" aria-disabled={!!position} tabIndex={position ? -1 : 0}
                    aria-label={position ? `${name}, step ${position}` : `Add ${name}`}
                    className="group w-full flex items-center gap-2 rounded-md px-2 py-2 min-h-10 max-md:min-h-11 text-left hover:bg-set-panel2 aria-disabled:cursor-default aria-disabled:text-set-dim"
                    onClick={() => add(page)}>
                    <span className="flex-1 min-w-0 break-words">{name}</span>
                    {position && <span className="tabular-nums text-xs">Step {position}</span>}
                    <span aria-hidden="true" className="relative size-4 shrink-0">
                      <Plus size={16} className="group-aria-disabled:invisible" />
                      <Check size={16} className="absolute inset-0 text-set-accent [clip-path:inset(0_100%_0_0)] group-aria-disabled:[clip-path:inset(0)] motion-safe:group-hover:transition-[clip-path] duration-150 ease-out" />
                    </span>
                  </button>
                );
              })}
              {!matches.length && <p role="status" className="py-2 text-set-dim">{pages.length ? 'No matching pages.' : 'No pages available in this space.'}</p>}
            </div>
          </div>
          <div className="min-w-0">
            <h3 className="font-medium">Path steps <span className="text-set-dim tabular-nums">({steps.length})</span></h3>
            {!steps.length && <p className="mt-2 text-set-dim">Add pages now or attach interactive activities after saving.</p>}
            <ol className="max-h-80 overflow-y-auto divide-y divide-set-border">
              {steps.map(({ key, item }, i) => {
                const page = pageById.get(item.pageId);
                const name = page ? pageTitle(page) : 'Page unavailable';
                return (
                  <li key={key} aria-label={`Step ${i + 1}, ${name}`} className="py-2 px-1">
                    <div className="flex items-center">
                      <span className="min-w-0 flex-1 break-words font-medium">
                        <span className="tabular-nums text-set-dim mr-2">{i + 1}.</span>{name}
                      </span>
                      <button type="button" className={stepButton} aria-label={`Move ${name} up`}
                        disabled={!i} onClick={e => move(i, -1, name, e.currentTarget)}><ArrowUp size={16} /></button>
                      <button type="button" className={stepButton} aria-label={`Move ${name} down`}
                        disabled={i === steps.length - 1} onClick={e => move(i, 1, name, e.currentTarget)}><ArrowDown size={16} /></button>
                      <button type="button" className={stepButton} aria-label={`Remove ${name}`} onClick={() => {
                        setSteps(steps.filter(step => step.key !== key));
                        setAnnouncement(`Removed ${name}.`);
                        search.current?.focus();
                      }}><X size={16} /></button>
                    </div>
                    <label className="flex items-center gap-2 text-set-dim">
                      Note<span className="sr-only"> for {name}</span>
                      <textarea rows={1} className="set-input min-w-0 block resize-y text-set-text" value={item.note ?? ''}
                        onChange={e => setSteps(steps.map(step => step.key === key
                          ? { key, item: { ...item, note: e.target.value || undefined } }
                          : step))} />
                    </label>
                    <RecallFields title={name} value={item.recall}
                      onChange={recall => setSteps(steps.map(step => step.key === key
                        ? { key, item: { ...item, recall } } : step))} />
                  </li>
                );
              })}
            </ol>
          </div>
        </div>
        <p className="sr-only" role="status">{announcement}</p>
        {missing && <p role="alert" className="text-set-err">Remove unavailable pages before saving.</p>}
        {error && <p role="alert" className="text-set-err">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="set-btn-ghost max-md:min-h-11" onClick={onCancel}>Cancel</button>
          <button type="submit" disabled={!valid || saving} className="set-btn-primary max-md:min-h-11">
            {saving ? 'Saving…' : initial ? 'Save changes' : 'Create path'}
          </button>
        </div>
      </fieldset>
    </form>
  );
}
