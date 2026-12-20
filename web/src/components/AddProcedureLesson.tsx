import { useState } from 'react';
import { Plus } from 'lucide-react';
import { ApiError } from '../lib/api';
import type { DraftLesson } from '../lib/procedureUpdate';
import { useApiResource } from '../lib/useApiResource';
import { useApp } from '../stores/app';

export default function AddProcedureLesson({
  endpoint,
  lessons,
  add,
}: {
  endpoint: string;
  lessons: DraftLesson[];
  add: (lesson: DraftLesson) => void;
}) {
  const pages = useApp((s) => s.pages);
  const [open, show] = useState(false);
  const [search, setSearch] = useState('');
  const [pageId, choose] = useState('');
  const { data, error, loading, reload } = useApiResource<{ lesson: DraftLesson }>(
    pageId ? endpoint + '?lessonId=' + pageId : null,
  );
  function reset() {
    show(false);
    setSearch('');
    choose('');
  }
  if (lessons.length >= 40)
    return <p className="text-set-dim">This procedure has reached the limit of 40 lessons.</p>;
  if (!open)
    return (
      <button
        className="set-btn-ghost inline-flex min-h-11 items-center gap-1.5"
        type="button"
        onClick={() => show(true)}
      >
        <Plus size={16} aria-hidden />
        Add lesson
      </button>
    );
  const matches = pages.filter(
    (p) => !p.is_template && (p.title || 'Untitled').toLowerCase().includes(search.trim().toLowerCase()),
  );
  return (
    <section className="space-y-2 border-y border-set-border py-3" aria-label="Add a lesson">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-base font-semibold">Add lesson {lessons.length + 1}</h3>
        <button type="button" className="set-btn-ghost min-h-11" onClick={reset}>
          Cancel
        </button>
      </div>
      <p className="text-set-dim">
        Choose a page you can edit. The new lesson appears at the end after owner approval.
      </p>
      <input
        autoFocus
        type="search"
        placeholder="Search workspace pages"
        aria-label="Search workspace pages"
        className="set-input min-h-11 max-md:text-base"
        value={search}
        onChange={(e) => {
          choose('');
          setSearch(e.target.value);
        }}
      />
      <div className="max-h-48 overflow-y-auto">
        {matches.slice(0, 50).map((page) => {
          const repeated = lessons.some((l) => l.pageId === page.id);
          return (
            <button
              type="button"
              key={page.id}
              aria-pressed={pageId === page.id}
              onClick={() => choose(page.id)}
              className="flex min-h-11 w-full items-center justify-between gap-3 rounded-md px-2 text-left hover:bg-set-panel2 aria-pressed:bg-set-panel2 aria-pressed:font-medium"
            >
              {page.title || 'Untitled'}
              {repeated && <span className="shrink-0 text-xs text-set-dim">Repeat page</span>}
            </button>
          );
        })}
        {!matches.length && <p className="text-set-dim">No pages match this search.</p>}
        {matches.length > 50 && (
          <p className="py-2 text-set-dim">Showing the first 50 pages. Narrow your search to see more.</p>
        )}
      </div>
      {loading ? (
        <p role="status">Checking page…</p>
      ) : error ? (
        <p role="alert" className="text-set-err">
          {error instanceof ApiError && error.status < 500 ? error.message : 'Could not check the page.'}
          <button className="ml-2 min-h-11 underline" type="button" onClick={reload}>
            Retry
          </button>
        </p>
      ) : (
        data && (
          <button
            type="button"
            className="set-btn min-h-11 max-w-full"
            onClick={() => {
              add(data.lesson);
              reset();
            }}
          >
            <span className="truncate">
              Add {data.lesson.title || 'Untitled'} as lesson {lessons.length + 1}
            </span>
          </button>
        )
      )}
    </section>
  );
}
