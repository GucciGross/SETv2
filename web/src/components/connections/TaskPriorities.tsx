import { useState } from 'react';
import { ArrowRight, BookOpen, FileText, ScanText } from 'lucide-react';
import { Link } from 'react-router-dom';
import { dueInfo } from '../../lib/learningCalendar';
import type { taskTargets } from '../../lib/taskTargets';
import { selectionPath } from '../../lib/sourceQuestion';
import { taskKeywords } from '../../lib/taskHelp';
import PassagePreview from './PassagePreview';
import PassageReader, { HighlightTerms } from './PassageReader';
import type { Passage, WatchDiff } from './useAssignments';
import { ChangeMark } from './WatchChanges';

type Tasks = NonNullable<ReturnType<typeof taskTargets>>;

export default function TaskPriorities({ tasks, changes, references, spaceId, workId, version, refresh }: {
  tasks: Tasks; changes?: Extract<WatchDiff, { kind: 'priorities' }>['changes'];
  references?: (Passage | null)[]; spaceId: string; workId: string; version: number; refresh: () => void;
}) {
  const [selected, select] = useState<number>();
  const brief = Array.isArray(references) && references.length === tasks.length;
  const targets = brief ? references.flatMap((ref, index) => {
    const item = tasks[index];
    const path = ref && selectionPath(spaceId, ref);
    if (!item || item.kind === 'edition' || !ref || !path || ref.unavailable) return [];
    return [{ index, path, title: ref.source || ref.title || 'Untitled',
      query: item.kind === 'page' ? taskKeywords(item.title) : '' }];
  }) : [];
  const position = targets.findIndex(target => target.index === selected);
  return <>
    <ol aria-label="Task priorities" className="divide-y divide-set-border" aria-live="polite">
      {tasks.map((item, index) => {
        if (!item) return null;
        const date = item.due ? dueInfo(item.due, true) : undefined;
        const detail = item.kind === 'page' ? item.page :
          [item.kind === 'edition' && 'Edition ' + item.number, item.lesson || 'Learning path'].filter(Boolean).join(' · ');
        const target = targets.find(entry => entry.index === index);
        const hit = brief ? references[index] : null;
        const Icon = hit?.kind === 'notebook' ? BookOpen : FileText;
        return <li key={index}>
          <Link to={item.to} className="group flex min-h-12 items-center gap-3 py-3">
            <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-lg bg-set-accent/10 font-semibold text-set-accent">
              {index + 1}
            </span>
            <span className="min-w-0 flex-1">
              <ChangeMark value={changes?.[index]}/>
              <span className="block font-semibold underline-offset-4 group-hover:underline">{item.title || 'Untitled'}</span>
              <span className="text-set-dim">{detail}</span>
              {date && <time className={date.overdue ? 'block text-set-err' : 'block text-set-dim'}
                dateTime={item.due!}>{date.label}</time>}
            </span>
            <ArrowRight className="shrink-0 text-set-accent" size={16} aria-hidden/>
          </Link>
          {target && hit ? <div className="set-brief-reference" data-kind={hit.kind}>
            <div className="flex items-start gap-2 text-xs font-semibold">
              <Icon size={15} aria-hidden className="shrink-0 text-set-accent"/>
              <span>{item.kind === 'path' ? 'Lesson preview' : <>Suggested · {target.title}</>}</span>
            </div>
            <p className="mt-2 select-text whitespace-pre-wrap">
              {hit.kind === 'page' ? <PassagePreview text={hit.excerpt?.trim() ?? ''} query={target.query}/>
                : <HighlightTerms text={hit.excerpt?.trim() ?? ''} query={target.query}/>}
            </p>
            <button type="button" className="inline-flex min-h-11 items-center gap-2 text-left font-medium text-set-accent hover:underline"
              onClick={() => select(index)}>
              <ScanText className="shrink-0" size={16} aria-hidden/>Read in context
              <span className="sr-only"> · {target.title}</span>
            </button>
          </div> : brief && (hit || item.kind === 'page') && <p className="mb-3 text-xs text-set-dim sm:ml-10">
            {hit ? 'Source changed or unavailable.' : 'No related passage found.'}
          </p>}
        </li>;
      })}
    </ol>
    {tasks.includes(null) && <p role="status" className="mt-2 text-set-dim">Your priorities changed. Only current tasks are linked.</p>}
    {position >= 0 && <PassageReader spaceId={spaceId} workId={workId} version={version}
      targets={targets} position={position} query={targets[position].query} move={i => select(targets[i].index)}
      dismiss={stale => { select(undefined); if (stale) refresh(); }}/>}
  </>;
}
