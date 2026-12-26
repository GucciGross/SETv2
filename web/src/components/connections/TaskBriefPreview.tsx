import { ArrowUpRight, BookOpen, FileText } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { TaskBrief } from '../../lib/taskBrief';
import { dueInfo } from '../../lib/learningCalendar';
import { taskKeywords } from '../../lib/taskHelp';
import PassagePreview from './PassagePreview';
import TaskBriefMark from './TaskBriefMark';

// A preview may be opened before the member has copied their key. Open
// destinations separately so they can still copy or revoke it here.
export default function TaskBriefPreview({ data }: { data: TaskBrief }) {
  return <section aria-label="Task brief" className="mt-3 border-t border-set-border pt-3">
    <h4 className="flex items-center gap-2 text-base font-semibold"><TaskBriefMark/>Task brief</h4>
    {data.priorities.length ? <ol className="divide-y divide-set-border">
      {data.priorities.map(({ url, kind, title, due, lesson, page, reference }, i) => {
        const date = due ? dueInfo(due, true) : null;
        const Icon = reference?.kind === 'page' ? FileText : BookOpen;
        return <li key={i} className="pb-2">
          <Link to={url} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-2 font-semibold text-set-accent hover:underline">
            {title || 'Untitled'}<ArrowUpRight size={16} className="shrink-0" aria-hidden/>
            <span className="sr-only"> (opens in a new tab)</span>
          </Link>
          <p className="text-set-dim">{page || lesson}
            {date && <time dateTime={due!} className={date.overdue ? 'text-set-err' : undefined}>
              {(page || lesson) && ' · '}{date.label}
            </time>}
          </p>
          {reference && <details className="mt-1">
            <summary className="min-h-11 cursor-pointer py-2.5 font-medium">{kind === 'path' ? 'Lesson preview'
              : 'Suggested · ' + (reference.kind === 'notebook' ? reference.source : reference.title)}</summary>
            <p className="mt-2 select-text whitespace-pre-wrap border-l-2 border-set-accent/50 pl-3">
              <PassagePreview text={reference.excerpt} query={kind === 'page' ? taskKeywords(title) : ''}/>
            </p>
            <Link to={reference.url} target="_blank" rel="noreferrer"
              className="inline-flex min-h-11 items-center gap-2 font-medium text-set-accent hover:underline">
              <Icon size={16} aria-hidden/>Open source<ArrowUpRight size={15} aria-hidden/>
              <span className="sr-only"> · {reference.title} (opens in a new tab)</span>
            </Link>
          </details>}
        </li>;
      })}
    </ol> : <p className="py-2">No open tasks or courses found.</p>}
    <Link to={data.myTasksUrl} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-2 text-set-accent hover:underline">
      Check My Tasks for procedure updates<ArrowUpRight size={16} className="shrink-0" aria-hidden/>
      <span className="sr-only"> (opens in a new tab)</span>
    </Link>
  </section>;
}
