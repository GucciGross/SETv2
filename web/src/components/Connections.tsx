import { Link } from 'react-router-dom';
import {
  ArrowUpRight,
  BookOpen,
  Bookmark,
  ChevronRight,
  CircleDot,
  FileCheck2,
  Shapes,
  Telescope,
} from 'lucide-react';
import { lessonUrl } from '../lib/learningCalendar';
import { useApp } from '../stores/app';
import ProcedureUses, { type Uses } from './ProcedureUses';

type Reference = {
  kind: 'issue' | 'canvas' | 'memory' | 'illustration';
  id: string;
  title: string;
  version: number;
  sourceKind: 'page' | 'activity';
  sourceId: string;
  assigned: 'agent' | 'person' | null;
  assignee: string | null;
};
export type Connections = { references: Reference[]; more: boolean };
export type Trail = {
  uses?: Uses;
  editionUrl: string | null;
  workingCopy: boolean;
  superseded: boolean;
  lessons:
    | { pathId: string; index: number; total: number; title: string; assigned: boolean; done: boolean }[]
    | null;
  research: { id: string; sources: number; changed: boolean; edited: boolean } | null;
};

export function SourceTrail({
  space,
  page,
  trail,
  graph = false,
}: {
  space: string;
  page: string;
  trail: Trail;
  graph?: boolean;
}) {
  const cloud = useApp((s) => s.spaces.find((i) => i.id === space)?.cloud);
  const { editionUrl, workingCopy, superseded, research, lessons } = trail;
  const link = 'flex gap-2 py-2 min-h-11 items-center text-sm hover:underline [overflow-wrap:anywhere]';
  return (
    <>
      <ProcedureUses space={space} uses={trail.uses}/>
      {graph && superseded && <p className="text-sm text-set-warn">This page has been superseded.</p>}
      {graph && !superseded && editionUrl && (
        <Link to={editionUrl} className={link}>
          <FileCheck2 size={17} className="shrink-0" aria-hidden />
          <span>
            Open approved edition
            {workingCopy && <span className="block text-set-warn">The working copy has changes.</span>}
          </span>
        </Link>
      )}
      {research && !cloud && (
        <Link className={link} to={'/app/space/' + space + '/research/' + research.id}>
          <Telescope size={17} className="shrink-0" aria-hidden />
          <span>
            Research report · {research.sources} {research.sources === 1 ? 'source' : 'sources'}
            {research.changed ? (
              <span className="block text-set-warn">Source changed or removed</span>
            ) : (
              research.edited && <span className="block text-set-dim">Page text differs from the report</span>
            )}
          </span>
        </Link>
      )}
      {graph && !!lessons?.length && (
        <div className="mt-2">
          <h4 className="text-sm font-medium text-set-dim">Learning Paths</h4>
          {lessons.map((l) => (
            <Link key={l.pathId + l.index} to={lessonUrl(space, l.pathId, page, l.index)} className={link}>
              <BookOpen size={16} className="shrink-0" aria-hidden />
              <span>
                {l.title}
                <span className="block text-xs text-set-dim">
                  Lesson {l.index + 1} of {l.total}
                  {l.done ? ' · Completed' : l.assigned ? ' · Assigned to you' : ''}
                </span>
              </span>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}
const records = {
  issue: { label: 'Issue', icon: CircleDot, route: '/work/' },
  canvas: { label: 'Canvas', icon: Shapes, route: '/canvas?object=' },
  illustration: { label: 'Image source', icon: Shapes, route: '/canvas?version=' },
  memory: { label: 'Shared memory', icon: Bookmark, route: '/memory?shared=' },
};

export function RelatedItems({
  space,
  data,
  names,
  inline = false,
}: {
  space: string;
  data: Connections;
  names?: Map<string, string>;
  inline?: boolean;
}) {
  if (!data.references.length) return null;
  const list = (
    <>
      {names && (
        <p className="mb-2 max-w-prose text-set-dim">
          Review these links separately. A new release withholds earlier memories and marks old issue sources as
          changed. Canvas artwork stays as drawn.
        </p>
      )}
      <ul className="divide-y divide-set-border">
        {data.references.map((ref) => {
          const { label, route, icon: Icon } = records[ref.kind];
          const source = names?.get(ref.sourceId);
          return (
            <li key={ref.kind + ref.id + ref.sourceId}>
              <Link
                className="flex min-h-11 items-center gap-3 py-2 hover:text-set-accent"
                target={inline ? undefined : '_blank'}
                rel="noopener noreferrer"
                to={'/app/space/' + space + route + (ref.kind === 'illustration' ? ref.version : ref.id)}
              >
                <Icon aria-hidden size={17} className="shrink-0" />
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                  <span className="block font-medium">{ref.title}</span>
                  <span className="text-set-dim">
                    {label} · v{ref.version}
                    {ref.assigned && (
                      <>
                        {' '}
                        · {ref.assigned === 'agent' && 'Agent · '}
                        {ref.assignee || 'Former member'}
                      </>
                    )}
                    {source && <> · {source}</>}
                  </span>
                </span>
                {inline ? (
                  <ChevronRight className="shrink-0 text-set-dim" aria-hidden size={16} />
                ) : (
                  <>
                    <ArrowUpRight aria-hidden size={16} />
                    <span className="sr-only">Opens in a new tab</span>
                  </>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
      {data.more && <p className="text-set-dim">Showing the first 100 links.</p>}
    </>
  );
  return inline ? (
    <div className="mt-3 text-sm">
      <h4 className="font-medium text-set-dim">Also linked here</h4>
      {list}
    </div>
  ) : (
    <details className="text-sm">
      <summary className="cursor-pointer py-3 font-semibold">
        Linked work, canvas and memory ({data.references.length}
        {data.more && '+'})
      </summary>
      {list}
    </details>
  );
}
