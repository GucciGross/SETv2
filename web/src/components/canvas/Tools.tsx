import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignStartHorizontal,
  AlignStartVertical,
  Circle,
  Copy,
  FileText,
  Frame,
  Group,
  Image,
  Link2,
  Pen,
  Plus,
  Square,
  Trash2,
  Type,
  Ungroup,
  X,
} from 'lucide-react';
import { useOperation } from '../../lib/operation';
import { uuid } from '../../lib/utils';
import type { Card, Detail, SourceList } from '../../work/model';
import { SurfaceSidebar } from '../SurfaceSwitch';
import { useLinkedTarget } from './SourceTrail';
import { label, type Board, type Item, type Page, type Resource } from './model';
import { align, grouped, withItems } from './drawing';

const icons = { rectangle: Square, ellipse: Circle, text: Type, image: Image, stroke: Pen, page: FileText };
export function Layers({
  board,
  unplaced,
  pages,
  selected,
  jump,
  pick,
  owner,
  history,
}: {
  board: Board;
  unplaced: Item[];
  pages: Map<string, Page>;
  selected: string[];
  owner: boolean;
  history: () => void;
  jump: (id: string) => void;
  pick: (item: Item, add: boolean) => void;
}) {
  const [query, search] = useState('');
  const match = (s: string) => s.toLowerCase().includes(query.toLowerCase().trim());
  const items = (list: Item[]) =>
    list
      .filter((o) => match(label(o, pages)))
      .map((o) => {
        const Icon = icons[o.kind],
          name = label(o, pages);
        return (
          <div className="canvas-row" key={o.id} data-active={selected.includes(o.id)}>
            {owner && (
              <input
                type="checkbox"
                aria-label={'Select ' + name}
                checked={selected.includes(o.id)}
                onChange={() => pick(o, true)}
              />
            )}
            <button
              type="button"
              aria-label={'Go to ' + name}
              onClick={(e) => (e.shiftKey ? pick(o, true) : jump(o.id))}
            >
              <Icon size={15} color={'color' in o ? o.color : undefined} aria-hidden />
              <span className="truncate">{name}</span>
              {o.resource && <Link2 size={13} aria-hidden />}
            </button>
          </div>
        );
      });
  const placed = items([...board.objects].reverse()),
    pagesToPlace = items(unplaced);
  const frames = board.frames.filter((f) => match(f.title));
  return (
    <SurfaceSidebar>
      <section className="canvas-layers" aria-label="Canvas contents">
        <input
          className="set-input"
          type="search"
          placeholder="Find on canvas"
          aria-label="Search canvas"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        {!!frames.length && (
          <>
            <h2>Frames</h2>
            {frames.map((f) => (
              <div key={f.id} className="canvas-row" data-active={selected.includes(f.id)}>
                <button type="button" aria-label={'Go to frame ' + f.title} onClick={() => jump(f.id)}>
                  <Frame size={15} />
                  <span className="truncate">{f.title || 'Untitled frame'}</span>
                </button>
              </div>
            ))}
          </>
        )}
        {!!placed.length && (
          <>
            <h2>Layers</h2>
            {placed}
          </>
        )}
        {!!pagesToPlace.length && (
          <>
            <h2>Workspace pages</h2>
            {pagesToPlace}
          </>
        )}
        {!placed.length && !pagesToPlace.length && !frames.length && (
          <p className="text-set-dim text-sm py-3">{query ? 'No matches' : 'No objects yet'}</p>
        )}
        <button className="set-btn-ghost mt-4 text-sm" type="button" onClick={history}>
          Version history
        </button>
      </section>
    </SurfaceSidebar>
  );
}

const modes = [
  ['Left edges', 'x', 0, AlignStartVertical],
  ['Horizontal centers', 'x', 0.5, AlignCenterVertical],
  ['Right edges', 'x', 1, AlignEndVertical],
  ['Top edges', 'y', 0, AlignStartHorizontal],
  ['Vertical centers', 'y', 0.5, AlignCenterHorizontal],
  ['Bottom edges', 'y', 1, AlignEndHorizontal],
] as const;

export function MultiInspector({
  items,
  board,
  edit,
  close,
  duplicate,
  remove,
  busy,
}: {
  items: Item[];
  board: Board;
  edit: (next: Board) => void;
  close: () => void;
  duplicate: () => void;
  remove: () => void;
  busy: boolean;
}) {
  const whole = grouped(items).length === 1;
  const hasGroup = items.some((o) => !!o.groupId);
  function group(id?: string) {
    edit(
      withItems(
        board,
        items.map((o) => ({ ...o, groupId: id })),
      ),
    );
  }
  return (
    <fieldset
      disabled={busy}
      aria-label="Selection properties"
      className="canvas-inspector bg-set-panel border-set-border"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">{items.length} objects selected</h2>
        <button className="set-btn-ghost" onClick={close} aria-label="Clear selection">
          <X size={16} />
        </button>
      </div>
      {!whole && (
        <div className="grid grid-cols-3 gap-1">
          {modes.map(([name, axis, n, Icon]) => (
            <button
              key={name}
              aria-label={'Align ' + name.toLowerCase()}
              title={name}
              className="set-btn"
              onClick={() => edit(withItems(board, align(items, axis, n)))}
            >
              <Icon size={18} />
            </button>
          ))}
        </div>
      )}
      <div className="flex gap-2 flex-wrap">
        {!whole && (
          <button className="set-btn" onClick={() => group(uuid())}>
            <Group size={16} />
            Group
          </button>
        )}
        {hasGroup && (
          <button className="set-btn" onClick={() => group()}>
            <Ungroup size={16} />
            Ungroup
          </button>
        )}
        <button className="set-btn" onClick={duplicate}>
          <Copy size={16} />
          Duplicate
        </button>
      </div>
      <button className="set-btn-ghost text-set-err" onClick={remove}>
        <Trash2 size={16} />
        Remove selected
      </button>
    </fieldset>
  );
}

export function OpenResource({ space, objectId, resource }: { space: string; objectId:string; resource: Resource }) {
  const { id, kind } = resource;
  const checked = useLinkedTarget(objectId,resource);
  const issue = useOperation<Detail>(space, !checked && kind === 'issue' ? 'read_issue' : null, { issueId: id });
  const target = useOperation<SourceList>(space, !checked && kind !== 'issue' ? 'find_issue_sources' : null, {
    sourceId: id,
    kind,
  });
  const source = checked ? checked.latest : target.data?.sources[0];
  const url = issue.data ? '/app/space/' + space + '/work/' + id : source?.url;
  if (issue.loading || target.loading) return <span role="status">Opening link…</span>;
  return url ? (
    <Link
      to={url}
      className="text-set-accent underline truncate"
      title={source?.title ?? issue.data?.issue.title}
    >
      {source?.title ?? issue.data?.issue.title}
    </Link>
  ) : (
    <span>Link unavailable</span>
  );
}

function Picker({ space, choose }: { space: string; choose: (r: Resource) => void }) {
  const [kind, type] = useState<Resource['kind']>('page');
  const [query, search] = useState('');
  const [offset, page] = useState(0);
  const issue = kind === 'issue';
  const sources = useOperation<SourceList>(space, !issue ? 'find_issue_sources' : null, {
    kind,
    query,
    offset,
  });
  const work = useOperation<{ issues: Card[]; nextOffset: number | null }>(
    space,
    issue ? 'list_issues' : null,
    { query, offset },
  );
  const list = issue ? work.data?.issues : sources.data?.sources.map((s) => ({ id: s.ref.id, title: s.title }));
  const loader = issue ? work : sources;
  const next = loader.data?.nextOffset;
  return (
    <div className="grid gap-2 min-w-0">
      <select
        className="set-input"
        aria-label="Link type"
        value={kind}
        onChange={(e) => {
          type(e.target.value as Resource['kind']);
          page(0);
          search('');
        }}
      >
        <option value="page">Page or procedure</option>
        <option value="issue">Issue</option>
        <option value="activity">Activity</option>
      </select>
      <input
        type="search"
        className="set-input"
        maxLength={200}
        value={query}
        placeholder="Find a title"
        aria-label="Find a title"
        onChange={(e) => {
          search(e.target.value);
          page(0);
        }}
      />
      {loader.loading ? (
        <p role="status">Searching…</p>
      ) : loader.error ? (
        <button className="set-btn" onClick={loader.reload}>
          Retry search
        </button>
      ) : !list?.length ? (
        <span>No matches</span>
      ) : (
        <select
          className="set-input"
          value=""
          aria-label="Link to"
          onChange={(e) => choose({ kind, id: e.target.value })}
        >
          <option disabled value="">
            Choose a title
          </option>
          {list.map((o) => (
            <option key={o.id} value={o.id}>
              {o.title || 'Untitled'}
            </option>
          ))}
        </select>
      )}
      {next != null && (
        <button className="set-btn" onClick={() => page(next)}>
          More results
        </button>
      )}
      {offset > 0 && (
        <button className="set-btn" onClick={() => page(0)}>
          First results
        </button>
      )}
    </div>
  );
}

export function ResourcePicker({
  space,
  item,
  edit,
}: {
  space: string;
  item: Item;
  edit: (item: Item) => void;
}) {
  const [open, toggle] = useState(false);
  return item.resource ? (
    <div className="flex items-center min-w-0 gap-2 justify-between">
      <OpenResource space={space} objectId={item.id} resource={item.resource} />
      <button
        className="set-btn-ghost"
        aria-label="Remove link"
        onClick={() => edit({ ...item, resource: undefined })}
      >
        <X size={15} />
      </button>
    </div>
  ) : (
    <div>
      <button className="set-btn-ghost" onClick={() => toggle(!open)} aria-expanded={open}>
        {open ? <X size={16} /> : <Plus size={16} />}
        {open ? 'Cancel link' : 'Link to SET'}
      </button>
      {open && (
        <Picker
          space={space}
          choose={(r) => {
            edit({ ...item, resource: r });
            toggle(false);
          }}
        />
      )}
    </div>
  );
}
