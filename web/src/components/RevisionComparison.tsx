import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../lib/api';
import { collapseContext, diffLines } from '../lib/diff';

export function AgentReview({ pageId, versionId }: { pageId: string; versionId: string }) {
  const { spaceId } = useParams();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const [edit, setEdit] = useState<{ markdown: string; result_markdown: string }>();
  async function toggle() {
    setOpen(!open);
    if (open || edit) return;
    setError('');
    try {
      const { version } = await api.get(`/pages/${pageId}/versions/${versionId}`);
      setEdit(version);
    } catch {
      setError('This revision is unavailable or has expired.');
    }
  }
  return (
    <>
      <div className="flex flex-wrap gap-4 text-sm text-set-accent">
        <button aria-expanded={open} className="min-h-11" onClick={toggle}>
          {open ? 'Hide changes' : 'Review changes'}
        </button>
        <Link className="flex min-h-11 items-center" to={`/app/space/${spaceId}/page/${pageId}`}>
          Open page
        </Link>
      </div>
      {open &&
        (edit ? (
          <RevisionComparison before={edit.markdown} after={edit.result_markdown} />
        ) : (
          <p role="status" className="text-sm">
            {error || 'Loading changes…'}
          </p>
        ))}
    </>
  );
}

export default function RevisionComparison({ before, after }: { before: string; after: string }) {
  const changes = useMemo(() => {
    // Avoid allocating a quadratic line diff for long imports.
    if (before.split('\n').length * after.split('\n').length > 2_000_000) return null;
    return diffLines(before, after);
  }, [before, after]);
  if (!changes)
    return (
      <div className="p-3 text-sm">
        <p>Large document · inspect each snapshot separately.</p>
        {[before, after].map((text, i) => (
          <details key={i}>
            <summary>{i ? 'After' : 'Before'}</summary>
            <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words">{text}</pre>
          </details>
        ))}
      </div>
    );
  const additions = changes.filter((l) => l.kind === 'add').length;
  const headings = changes.filter((l) => l.kind !== 'ctx' && /^#{1,6} /.test(l.text));
  return (
    <div className="overflow-hidden rounded-lg border border-set-border">
      <div className="space-y-1 bg-set-panel2 p-3 text-xs">
        <div>
          {additions} {additions === 1 ? 'line' : 'lines'} added ·{' '}
          {changes.filter((l) => l.kind === 'del').length} removed
        </div>
        {headings.map((h, i) => (
          <div key={i} className="break-words">
            {h.kind === 'add' ? 'Added' : 'Removed'} heading · {h.text.replace(/^#+ /, '')}
          </div>
        ))}
      </div>
      <div className="max-h-80 overflow-auto font-mono text-xs leading-5">
        {collapseContext(changes, 1).map((l, i) => (
          <div
            key={i}
            className={
              'whitespace-pre-wrap break-words px-3 ' +
              (l.kind === 'add' ? 'bg-green-500/15' : l.kind === 'del' ? 'bg-red-500/15' : 'text-set-dim')
            }
          >
            {l.kind === 'add' ? '+ ' : l.kind === 'del' ? '− ' : '  '}
            {l.text || '\u00A0'}
          </div>
        ))}
      </div>
    </div>
  );
}
