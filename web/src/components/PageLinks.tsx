import { ArrowRight, CircleDot, FileCheck2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { workspaceLink } from '../lib/workspaceLink';
import type { SourceReturn } from '../lib/sourceReturn';
import type { Connections, Trail } from './Connections';
import ProcedureUses from './ProcedureUses';

function linkedIssues(pageId: string, connections?: Connections) {
  return connections?.references.filter(ref => ref.kind === 'issue' &&
    ref.sourceKind === 'page' && ref.sourceId === pageId && /^[0-9a-f-]{36}$/.test(ref.id)) ?? [];
}

export function approvedLink(from: SourceReturn, url?: string | null, releaseId?: string | null, connections?: Connections) {
  if (!url?.startsWith('/app/space/' + from.space + '/paths?path=') || !url.includes('&edition=') ||
    workspaceLink(url) !== url) return;
  const query = new URLSearchParams(url.split('?')[1]);
  const issues = linkedIssues(from.pageId, connections);
  // Never guess among issues or carry their titles into browser history.
  const issueId = !connections?.more && issues.length === 1 ? issues[0].id : undefined;
  const approved = releaseId ? { pathId: query.get('path')!, editionId: query.get('edition')!, releaseId, issueId } : undefined;
  return { to: url, state: { fromSource: { ...from, approved } } };
}

// A page reference may be a source or outcome evidence. Only read_issue
// resolves its revision, task, approval status and actual decision receipts.
export default function PageLinks({ from, connections, uses, edition }: {
  from: SourceReturn; connections?: Connections; uses?: Trail['uses']; edition?: ReturnType<typeof approvedLink>;
}) {
  const { space, pageId } = from;
  const issues = linkedIssues(pageId, connections);
  const links = issues.map(issue => (
    <Link key={issue.id} to={'/app/space/' + space + '/work/' + issue.id} state={{ fromSource: from }}
      className="group flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 py-2">
      <CircleDot aria-hidden size={17} className="shrink-0 text-set-dim" />
      <span className="min-w-0 flex-1 basis-36 [overflow-wrap:anywhere]">
        <span className="block font-medium">{issue.title}</span>
        <span className="text-set-dim">Work · v{issue.version}
          {issue.assigned && <> · {issue.assigned === 'agent' && 'Agent · '}{issue.assignee || 'Former member'}</>}
        </span>
      </span>
      <span className="ml-auto inline-flex items-center gap-1.5 font-medium text-set-accent group-hover:underline">
        Open issue <ArrowRight size={15} aria-hidden />
      </span>
    </Link>
  ));
  const cited = uses?.releases.length ?? 0;
  if (!links.length && !edition && !cited && !connections?.more) return null;
  return <nav className="divide-y divide-set-border border-b border-set-border text-sm" aria-label="Procedures and Work">
    {edition && <Link className="flex min-h-11 items-center gap-3 font-medium text-set-accent hover:underline" {...edition}>
      <FileCheck2 aria-hidden size={17}/> Open approved edition <ArrowRight className="ml-auto" size={15} aria-hidden />
    </Link>}
    {cited === 1 ? <ProcedureUses space={space} uses={uses} from={from} /> : cited > 1 && <details>
      <summary className="min-h-11 cursor-pointer py-3 font-medium">
        Cited in procedures ({cited}{uses?.more && '+'})
        {uses?.releases.some(r => r.current && r.changed) && <span className="text-set-warn"> · Evidence changed</span>}
      </summary>
      <ProcedureUses space={space} uses={uses} from={from} />
    </details>}
    {links.length > 1 ? <details>
      <summary className="min-h-11 cursor-pointer py-3 font-medium">Linked Work ({links.length}{connections?.more && '+'})</summary>
      <div className="max-h-64 divide-y divide-set-border overflow-y-auto overscroll-contain px-1">{links}</div>
    </details> : links}
    {connections?.more && <p className="py-2 text-set-dim">Work results may be incomplete. SET returned the first 100 page links.</p>}
  </nav>;
}
