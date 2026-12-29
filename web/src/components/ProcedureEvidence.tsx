import { ArrowUpRight, Bookmark } from 'lucide-react';
import type { SopEvidence } from '../lib/procedureUpdate';

const issue = {
  changed: 'The source has changed.',
  disputed: 'Other observations disagree.',
  expired: 'This memory has expired.',
  superseded: 'A correction replaced this memory.',
  unavailable: 'The evidence is no longer available.',
};

export default function ProcedureEvidence({
  space,
  evidence,
  suggestion = false,
}: {
  space: string;
  evidence: SopEvidence;
  suggestion?: boolean;
}) {
  const e = evidence;
  const link = 'inline-flex min-h-11 items-center gap-1 text-set-accent underline underline-offset-4';
  return (
    <section className="my-3 min-w-0 text-sm [overflow-wrap:anywhere]" aria-label="Supporting evidence">
      <h3 className="flex items-center gap-2 font-semibold">
        <Bookmark size={16} aria-hidden />
        {e.acceptedReleaseId ? 'Evidence at approval' : 'Supporting passage'}
      </h3>
      {e.status !== 'current' && (
        <p className="my-2 font-medium text-set-warn">
          {issue[e.status]}{' '}
          {e.acceptedReleaseId
            ? 'Check the procedure. Its approved wording is unchanged.'
            : 'Review the current source before making a new suggestion.'}
        </p>
      )}
      {e.passage && (
        <>
          <blockquote
            className="mt-2 max-h-48 overflow-y-auto overscroll-contain whitespace-pre-wrap border-l-2 border-set-accent py-1 pl-3 text-base leading-relaxed"
            tabIndex={e.passage.length > 270 ? 0 : undefined}
          >
            {e.passage}
          </blockquote>
          <div className="flex flex-wrap items-center gap-x-5">
            {e.url && (
              <a className={link} href={e.url} target="_blank" rel="noreferrer">
                {e.status === 'current' ? e.sourceTitle : 'Current source'}
                <ArrowUpRight size={14} aria-label="Opens in a new tab" />
              </a>
            )}
            <a
              className={link}
              href={`/app/space/${space}/memory?shared=${e.observationId}`}
              target="_blank"
              rel="noreferrer"
            >
              {e.status === 'superseded' ? 'Review correction' : 'View memory'}
              <ArrowUpRight size={14} aria-label="Opens in a new tab" />
            </a>
          </div>
        </>
      )}
      {!suggestion && (
        <p className="text-set-dim">
          Suggested by {e.agentId ? 'an agent for ' : ''}
          {e.author}
        </p>
      )}
      <details className="text-set-dim">
        <summary className="min-h-11 cursor-pointer py-3">Source details</summary>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 pb-3">
          <dt>Memory</dt>
          <dd>
            {e.observationId} · v{e.version}
          </dd>
          {e.sourceRevision && (
            <>
              <dt>Revision</dt>
              <dd>{e.sourceRevision}</dd>
            </>
          )}
          {e.sourceReleaseId && (
            <>
              <dt>Source release</dt>
              <dd>{e.sourceReleaseId}</dd>
            </>
          )}
          <dt>Suggestion</dt>
          <dd>{e.suggestionId}</dd>
          {e.agentId && (
            <>
              <dt>Agent</dt>
              <dd>{e.agentId}</dd>
            </>
          )}
          <dt>Previous release</dt>
          <dd>{e.previousReleaseId}</dd>
          {e.acceptedReleaseId && (
            <>
              <dt>Release</dt>
              <dd>{e.acceptedReleaseId}</dd>
            </>
          )}
          {e.approvedBy && (
            <>
              <dt>Approved by</dt>
              <dd>{e.approvedBy}</dd>
            </>
          )}
        </dl>
      </details>
    </section>
  );
}
