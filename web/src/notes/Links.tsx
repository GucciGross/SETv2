import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CircleDot, FileText, Puzzle, Shapes } from 'lucide-react';
import { useApp } from '../stores/app';
import { useOperation } from '../lib/operation';
import type { Card, SourceList } from '../work/model';
import { Sheet } from '../components/WorkspaceSheet';

const kinds = {
  page: { label: 'Page', Icon: FileText },
  issue: { label: 'Issue', Icon: CircleDot },
  canvas: { label: 'Canvas', Icon: Shapes },
  activity: { label: 'Activity', Icon: Puzzle },
};
type Kind = keyof typeof kinds;
type Reference = { kind: Kind; id: string };
type List = { issues: Card[]; nextOffset: number | null };
export function sharedTarget(target: string): Reference | undefined {
  const m = target.match(/^(page|issue|canvas|activity):([a-f0-9-]{36})$/i);
  return m ? { kind: m[1].toLowerCase() as Kind, id: m[2].toLowerCase() } : undefined;
}

export function sharedLabel(target: string, text: string) {
  const ref = sharedTarget(target);
  if (!ref) return;
  const name = text.split('[[' + target + '|')[1]?.split(']]')[0];
  return kinds[ref.kind].label + ' · ' + (name?.slice(0, 180) || ref.id.slice(0, 8));
}

// Resolve a page through live guidance every time it is opened. A note
// cannot make an unavailable source current or grant access to the target.
export function Follow({ space, target, close }: { space: string; target: Reference; close: () => void }) {
  const navigate = useNavigate();
  const { kind, id } = target;
  const result = useOperation<SourceList>(space, kind === 'issue' ? null : 'find_issue_sources', {
    kind,
    sourceId: id,
  });
  const base = '/app/space/' + space + '/';
  const url = kind === 'issue' ? base + 'work/' + id : result.data?.sources[0]?.url;
  useEffect(() => {
    if (url?.startsWith(base)) {
      close();
      navigate(url);
    }
  }, [url]);
  if (url || result.loading) return <p role="status">Opening link…</p>;
  return (
    <Sheet close={close} title="Link unavailable">
      <p>This item may have changed or you may no longer have access.</p>
      <button className="set-btn mt-4" onClick={result.reload}>
        Try again
      </button>
    </Sheet>
  );
}

export function LinkPicker({
  space,
  close,
  insert,
}: {
  space: string;
  close: () => void;
  insert: (target: string, title: string) => void;
}) {
  const [kind, change] = useState<Kind>('page');
  const [value, type] = useState('');
  const [query, search] = useState('');
  const [offset, page] = useState(0);
  const canvas = useApp((s) => s.surfaces.canvas);
  useEffect(() => {
    const timer = setTimeout(() => {
      search(value.trim());
      page(0);
    }, 160);
    return () => clearTimeout(timer);
  }, [value]);
  const shared = useOperation<SourceList>(space, kind === 'issue' ? null : 'find_issue_sources', {
    kind,
    query,
    offset,
  });
  const work = useOperation<List>(space, kind === 'issue' ? 'list_issues' : null, { query, offset });
  const resource = kind === 'issue' ? work : shared;
  const items =
    kind === 'issue'
      ? work.data?.issues.map((i) => ({ id: i.id, title: i.title, detail: i.project }))
      : shared.data?.sources.map((s) => ({
          id: s.ref.id,
          title: s.title,
          detail: s.ref.releaseId ? 'Approved procedure' : undefined,
        }));
  const { Icon } = kinds[kind];
  return (
    <Sheet title="Link a workspace item" close={close}>
      <div className="set-sheet-form">
        <div className="flex flex-wrap items-center gap-2">
          <select
            className="set-input sm:!w-auto"
            aria-label="Item type"
            value={kind}
            onChange={(e) => {
              change(e.target.value as Kind);
              page(0);
              type('');
              search('');
            }}
          >
            {(Object.keys(kinds) as Kind[])
              .filter((k) => k !== 'canvas' || canvas)
              .map((k) => (
                <option value={k} key={k}>
                  {kinds[k].label}
                </option>
              ))}
          </select>
          <input
            className="set-input flex-1 basis-44"
            autoFocus
            aria-label="Find a workspace item"
            placeholder="Search by title"
            maxLength={180}
            value={value}
            onChange={(e) => type(e.target.value)}
          />
        </div>
        <div className="note-options">
          {resource.error ? (
            <button onClick={resource.reload}>Retry search</button>
          ) : resource.loading || query !== value.trim() ? (
            <p role="status">Finding items…</p>
          ) : !items?.length ? (
            <p>No matching items.</p>
          ) : (
            items.map((item) => (
              <button
                key={item.id}
                onClick={() => {
                  const name = item.title?.replace(/[\[\]|\r\n]/g, ' ').trim() || kinds[kind].label;
                  close();
                  insert(kind + ':' + item.id, name);
                }}
              >
                <Icon size={16} className="shrink-0" aria-hidden />
                <span className="min-w-0">
                  {item.title}
                  {item.detail && <small className="block text-set-dim">{item.detail}</small>}
                </span>
              </button>
            ))
          )}
        </div>
        {(offset > 0 || resource.data?.nextOffset != null) && (
          <footer>
            {offset > 0 && (
              <button className="set-btn" onClick={() => page(offset - 50)}>
                Previous
              </button>
            )}
            {resource.data?.nextOffset != null && (
              <button className="set-btn" onClick={() => page(offset + 50)}>
                Next
              </button>
            )}
          </footer>
        )}
      </div>
    </Sheet>
  );
}
