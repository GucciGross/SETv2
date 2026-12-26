import { useId } from 'react';
import { ChevronDown, Eye, RefreshCw } from 'lucide-react';
import { z } from 'zod';
import { useApiResource } from '../../lib/useApiResource';
import { dueInfo } from '../../lib/learningCalendar';
import { taskKeywords } from '../../lib/taskHelp';
import StarterTaskLink from '../onboarding/StarterTaskLink';
import PassagePreview from './PassagePreview';
import type { Starter } from './useAssignments';

const result = z.object({
  items: z.array(z.object({
    title: z.string(), subtitle: z.string().nullish(), due: z.iso.date().nullish(),
    excerpt: z.string().optional(), lesson: z.literal(true).optional(),
    reference: z.object({ title: z.string(), excerpt: z.string() }).optional(),
  })).max(5),
});

const empty = {
  find_passages: 'No matches. Try fewer words or watch for the first match.',
  list_pages: 'No top-level pages found.',
  get_next_learning_step: 'No lesson or practice is ready.',
  prepare_my_tasks: 'No open tasks or courses found.',
  list_my_tasks: 'No open tasks or courses found.',
};

type Props = {
  spaceId: string; tool: Exclude<Starter['tool'], 'get_agent_permissions' | 'watch_sources'>;
  keywords: string; open: boolean; toggle: (open: boolean) => void;
};

export default function FirstTaskPreview({ spaceId, tool, keywords, open, toggle }: Props) {
  const id = useId();
  const search = tool === 'find_passages';
  const tasks = tool === 'prepare_my_tasks' || tool === 'list_my_tasks';
  const request = search ? { tool, keywords: keywords.trim() } : { tool };
  const { data, error, loading, reload } = useApiResource<unknown>(
    open ? '/spaces/' + spaceId + '/mcp/preview-first' : null, request);
  const items = result.safeParse(data).data?.items;
  return <div className="mt-1">
    <button type="button" className="inline-flex min-h-11 items-center gap-2 font-medium text-set-accent hover:underline"
      aria-expanded={open} aria-controls={id} onClick={() => toggle(!open)}>
      <Eye size={16} aria-hidden/>{open ? 'Hide preview' : 'Preview results'}
      <ChevronDown size={15} className={open ? 'rotate-180' : ''} aria-hidden/>
    </button>
    <section id={id} hidden={!open} aria-label="First task preview" aria-busy={loading}
      className="set-first-preview mb-2 min-w-0 rounded-xl border border-set-border bg-set-panel2/60 px-3 py-2">
      {open && (loading ? <p role="status" className="py-2">Checking this workspace…</p>
        : error || !items ? <div role="alert">Couldn’t load the preview.{' '}
          <button type="button" className="inline-flex min-h-11 items-center gap-1 font-semibold underline"
            onClick={reload}><RefreshCw size={14} aria-hidden/>Retry preview</button>
        </div>
        : !items.length ? <>
          <p role="status" className="py-1">{empty[tool]}</p>
          {tasks && <StarterTaskLink spaceId={spaceId} onPreview={() => toggle(false)}/>}
        </> : <>
          <ol className="divide-y divide-set-border">
            {items.map(({ title, subtitle, due, excerpt, lesson, reference }, i) => {
              const date = due ? dueInfo(due, true) : null;
              return <li key={i} className="flex min-w-0 items-start gap-2 py-2">
                <span aria-hidden className="mt-0.5 grid size-5 shrink-0 place-items-center rounded bg-set-panel text-xs font-semibold">{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <bdi className="block font-semibold">{title || 'Untitled'}</bdi>
                  {(subtitle || date) && <p className="text-[13px] text-set-dim">{subtitle}
                    {date && <time dateTime={due!} className={date.overdue ? 'text-set-err' : undefined}>
                      {subtitle && ' · '}{date.label}</time>}
                  </p>}
                  {excerpt && <p className="mt-1 select-text whitespace-pre-wrap">
                    <PassagePreview text={excerpt} query={keywords}/>
                  </p>}
                  {reference && <details>
                    <summary className="min-h-11 cursor-pointer py-2.5 text-set-accent">
                      {lesson ? 'Lesson preview' : 'Suggested · ' + (reference.title || 'Untitled')}
                    </summary>
                    <p className="select-text whitespace-pre-wrap border-l-2 border-set-accent/50 pl-3">
                      <PassagePreview text={reference.excerpt} query={lesson ? '' : taskKeywords(title)}/>
                    </p>
                  </details>}
                </div>
              </li>;
            })}
          </ol>
          {(tasks || tool === 'get_next_learning_step') && <p className="mt-1 text-[13px] text-set-dim">Check My Tasks for procedure updates.</p>}
        </>)}
    </section>
  </div>;
}
