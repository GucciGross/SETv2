import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowUpRight, ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react';
import { useApp } from '../stores/app';
import { useApiResource } from '../lib/useApiResource';

const categories = {
  links: 'Missing links',
  titles: 'Duplicate titles',
  sources: 'Failed sources',
  age: 'Older pages',
};
type Category = keyof typeof categories;
const order = Object.keys(categories) as Category[];
type Item = { id: string; title: string; matches: number; updatedAt: string; example: string | null };
type Report = {
  groups: { kind: Category; items: Item[]; total: number }[];
  offset: number; limit: number; days: number; checkedAt: string;
};
const instructions = {
  links: 'Correct the link title or create the missing page.',
  titles: 'Compare the pages before renaming. Titles ignore case and spaces.',
  sources: 'Retry indexing saved text or add a readable copy.',
  age: 'Check older guidance before using it for training.',
};

function reason(category: Category, item: Item) {
  if (category === 'links') return 'Missing [[' + item.example + ']]' + (item.matches > 1 ? ' and ' + (item.matches - 1) + ' more' : '');
  if (category === 'sources') return item.matches + (item.matches === 1 ? ' source failed' : ' sources failed');
  if (category === 'titles') return item.matches + ' pages with this title';
  return 'Review recommended';
}

export default function KnowledgeHealthView() {
  const { spaceId } = useParams();
  const space = useApp(s => s.currentSpaceId === spaceId && s.spaces.find(item => item.id === spaceId));
  const editor = space && (space.role === 'owner' || space.role === 'editor' || space.permissions?.includes('pages'));
  if (!spaceId || !space) return null;
  if (!editor) return <div className="set-view">
    <h1 className="set-display text-3xl">Knowledge health</h1>
    <p role="status" className="my-4">Page editing access is required to review workspace knowledge.</p>
    <Link className="set-btn inline-flex min-h-11 items-center" to={'/app/space/' + spaceId + '/pages'}>Pages</Link>
  </div>;
  return <Review key={spaceId} spaceId={spaceId}/>;
}

function Review({ spaceId }: { spaceId: string }) {
  const [query, setQuery] = useSearchParams();
  const base = '/app/space/' + spaceId;
  const days = ['90', '180', '365'].includes(query.get('days') ?? '') ? query.get('days')! : '90';
  const category = order.find(k => k === query.get('issue')) ?? 'links';
  const page = Math.max(1, Math.min(400001, Number.parseInt(query.get('page') ?? '', 10) || 1));
  const offset = (page - 1) * 25;
  const { data, loading, error, reload } = useApiResource<Report>('/spaces/' + spaceId + '/knowledge-health?days=' + days + '&offset=' + offset);
  const group = (kind: Category) => data?.groups?.find(g => g.kind === kind);
  const total = group(category)?.total ?? 0;
  const items = group(category)?.items ?? [];
  function show(issue: Category, next = 1, age = days) {
    setQuery({ issue, days: age, page: String(next) });
    document.querySelector('[data-scroll-root]')?.scrollTo({ top: 0 });
  }

  return <div className="set-view !max-w-[64rem]">
    <Link to={base + '/pages'} className="inline-flex min-h-11 items-center gap-2 text-sm text-set-dim hover:underline">
      <ArrowLeft size={15} aria-hidden/>Pages
    </Link>
    <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
      <h1 className="set-display text-4xl sm:text-[2.625rem]">Knowledge health</h1>
      <button type="button" onClick={reload} disabled={loading} className="set-btn inline-flex min-h-11 items-center gap-2">
        <RefreshCw size={15} aria-hidden className={loading ? 'motion-safe:animate-spin' : ''}/>Check again
      </button>
    </header>
    {loading ? <p role="status">Checking workspace pages and notebooks…</p> : error || !Array.isArray(data?.groups) ?
      <p role="alert">Couldn’t check this workspace. Check your access and try again.</p> : <>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="group" aria-label="Review by issue">
        {order.map(key => <button type="button" key={key} aria-pressed={key === category}
          className={'rounded-xl border p-3 text-left ' + (key === category ? 'border-set-accent bg-set-accent/5' : 'border-set-border hover:bg-set-panel2')}
          onClick={() => show(key)}>
          <span className="block text-2xl font-semibold tabular-nums">{group(key)?.total ?? 0}
            {key === 'sources' && <span className="ml-1 text-sm font-normal">{group(key)?.total === 1 ? 'notebook' : 'notebooks'}</span>}
          </span>
          <span className="mt-1 block text-sm font-medium">{categories[key]}</span>
        </button>)}
      </div>
      <section className="mt-7" aria-labelledby="review-title">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="review-title" className="text-lg font-semibold">{categories[category]}</h2>
          {category === 'age' && <label className="flex flex-wrap items-center gap-2 text-sm">Last updated over
            <select value={days} className="set-input min-h-11 !w-auto" onChange={e => show(category, 1, e.target.value)}>
              {['90','180','365'].map(n => <option key={n} value={n}>{n} days ago</option>)}
            </select>
          </label>}
        </div>
        {items.length > 0 && <p className="mt-1 max-w-2xl text-sm text-set-dim">{instructions[category]}</p>}
        <ul className="mt-4 divide-y divide-set-border border-y border-set-border empty:hidden">
          {items.map(item => <li key={item.id}>
            <Link className="group flex items-center gap-4 py-4" to={base + (category === 'sources' ? '/notebook/' : '/page/') + item.id}>
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <span className="font-semibold underline-offset-4 group-hover:underline">{item.title || 'Untitled'}</span>
                <span className="mt-1 block text-sm leading-relaxed text-set-dim">{reason(category, item)} · {category === 'sources' ? 'Last upload' : 'Edited'} {new Date(item.updatedAt).toLocaleDateString()}</span>
              </span>
              <ArrowUpRight aria-hidden size={19} className="shrink-0 text-set-accent"/>
            </Link>
          </li>)}
        </ul>
        {!items.length && <p role="status" className="py-5">{page > 1 ? 'No more results.' : 'Nothing to review in this category.'}</p>}
        {(offset > 0 || total > data.limit) && <div className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
          <button className="set-btn-ghost inline-flex min-h-11 items-center gap-1" type="button" disabled={page === 1} onClick={() => show(category, page - 1)}>
            <ChevronLeft size={15}/>Previous</button>
          {items.length > 0 && <span>{offset + 1}–{offset + items.length} of {total}</span>}
          <button className="set-btn-ghost inline-flex min-h-11 items-center gap-1" type="button" disabled={offset + items.length >= total}
            onClick={() => show(category, page + 1)}>Next<ChevronRight size={15}/></button>
        </div>}
      </section>
      <p className="mt-5 text-xs leading-relaxed text-set-dim">Counts exclude daily notes, templates and trash. Checked {new Date(data.checkedAt).toLocaleString()}.</p>
    </>}
  </div>;
}
