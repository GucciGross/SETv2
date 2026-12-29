import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  AlertCircle,
  Ban,
  Bot,
  CalendarDays,
  CheckSquare,
  Columns3,
  Folder,
  Inbox,
  Layers,
  Link2,
  List,
  ListFilter,
  Plus,
  Search,
  UserRound,
  UserRoundMinus,
  X,
} from 'lucide-react';
import { useApp } from '../stores/app';
import { api, ApiError } from '../lib/api';
import { runOperation, useMutation, useOperation, useRefresh } from '../lib/operation';
import { SurfaceSidebar } from '../components/SurfaceSwitch';
import { createViewState } from '../lib/useViewState';
import { toast } from '../components/Toast';
import IssueDetail, { StateIcon, StatePicker } from '../work/IssueDetail';
import { IssueForm } from '../work/IssueForm';
import {
  all,
  allowedMoves,
  filterIssues,
  lanes,
  priorities,
  priority,
  states,
  unique,
  type Assignees,
  type Card,
  type Fields,
  type Filters,
  type Receipt,
  type Source,
  type SourceList,
  type State,
} from '../work/model';
import '../work/work.css';

type Page = { issues: Card[]; nextOffset: number | null };
const scopes = { all: 'All issues', mine: 'Assigned to me', blocked: 'Blocked', unassigned: 'Unassigned' };
const scopeIcons = { all: Layers, mine: UserRound, blocked: Ban, unassigned: UserRoundMinus };
const useFilters = createViewState(all);
const useAdvanced = createViewState(() => false);
const useBoardPosition = createViewState(() => ({ current: 0 }));
const when = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const today = () => {
  const local = new Date();
  return new Date(local.getTime() - local.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

function useIssues(space: string) {
  const [items, set] = useState<Card[]>([]);
  const [loading, wait] = useState(true);
  const [error, fail] = useState(false);
  const [epoch, next] = useState(0);
  const reload = useCallback(() => next((n) => n + 1), []);
  useRefresh(['set:issue-updated'], reload);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    wait(true);
    fail(false);
    const load = async () => {
      const items = new Map<string, Card>();
      let offset: number | null = 0;
      try {
        do {
          const page: Page = await runOperation(space, 'list_issues', { offset }, signal);
          if (signal.aborted) return;
          for (const item of page.issues) items.set(item.id, item);
          offset = page.nextOffset;
        } while (offset != null);
        set([...items.values()]);
      } catch (err) {
        if (!signal.aborted) {
          fail(true);
          if (err instanceof ApiError && [401, 403, 404].includes(err.status)) set([]);
        }
      } finally {
        if (!signal.aborted) wait(false);
      }
    };
    void load();
    return () => controller.abort();
  }, [space, epoch]);
  return { items, loading, error, reload };
}

function Item({
  item,
  path,
  canEdit,
  moving,
  move,
  drag,
  compact = false,
}: {
  item: Card;
  path: string;
  canEdit: boolean;
  moving: boolean;
  move: (i: Card, s: State) => void;
  drag: (id: string) => void;
  compact?: boolean;
}) {
  const draggable = canEdit && !!allowedMoves(item).length && !moving && !compact;
  return (
    <li
      className={compact ? 'issue-line' : 'issue-card'}
      draggable={draggable}
      onDragStart={(e) => {
        if (!draggable) {
          e.preventDefault();
          return;
        }
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', item.id);
        drag(item.id);
      }}
      onDragEnd={() => drag('')}
    >
      <div className="issue-summary">
        <Link draggable={false} to={path + '/' + item.id}>
          {item.title}
        </Link>
        {(item.project || item.milestone) && (
          <span>{[item.project, item.milestone].filter(Boolean).join(' · ')}</span>
        )}
      </div>
      <div className="issue-bits">
        {item.priority !== 'none' && item.priority !== 'normal' && (
          <span data-priority={item.priority}>
            <AlertCircle size={13} />
            {priority[item.priority]}
          </span>
        )}
        {!!item.blockedBy.length && (
          <span data-priority="high">
            <Ban size={13} /> {item.blockedBy.length} open
          </span>
        )}
        {!!item.sources.length && (
          <span aria-label={item.sources.length + ' linked sources'}>
            <Link2 size={13} /> {item.sources.length}
          </span>
        )}
        {item.labels.slice(0, 3).map((t) => (
          <span key={t}>#{t}</span>
        ))}
      </div>
      <div className="issue-meta">
        {item.assignee && (
          <span title={item.assigneeName ?? ''}>
            {item.assignee.kind === 'agent' ? <Bot size={15} /> : <UserRound size={14} />}
            {item.assigneeName ?? 'Unavailable'}
          </span>
        )}
        {item.due && (
          <time
            dateTime={item.due}
            title={item.due}
            data-overdue={item.state !== 'done' && item.due < today()}
          >
            <CalendarDays size={14} /> {when.format(new Date(item.due + 'T12:00:00'))}
          </time>
        )}
      </div>
      <StatePicker item={item} disabled={!canEdit || moving} move={(s) => move(item, s)} />
    </li>
  );
}

function Work({
  space,
  user,
  canEdit,
  canvas,
}: {
  space: string;
  user: string;
  canEdit: boolean;
  canvas: boolean;
}) {
  const { issueId } = useParams();
  const base = '/app/space/' + space,
    path = base + '/work';
  const location = useLocation();
  const navigate = useNavigate();
  const preference = 'set_work_view:' + user + ':' + space;
  const [chosen, view] = useState<'board' | 'list' | null>(() => {
    try {
      const previous = localStorage.getItem(preference);
      if (previous === 'board' || previous === 'list') return previous;
    } catch {
      /* browser fallback */
    }
    return null;
  });
  const choose = (next: 'board' | 'list') => {
    view(next);
    try {
      localStorage.setItem(preference, next);
    } catch {
      /* browser fallback */
    }
  };
  const [filters, filter] = useFilters(space);
  const [advanced, show] = useAdvanced(space);
  const [dragging, drag] = useState('');
  const [over, hover] = useState<State>();
  const [creating, create] = useState<Partial<Fields>>();
  const [scroll] = useBoardPosition(space);
  const { items, error, loading, reload } = useIssues(space);
  const recipients = useOperation<Assignees>(space, canEdit ? 'issue_assignees' : null);
  const mutation = useMutation<Receipt>(space);
  const active = !!issueId && issueId !== 'new';
  const toolbar = useRef<HTMLDivElement>(null);
  const board = useRef<HTMLDivElement>(null);
  const [fits, fit] = useState(false);
  const layout = chosen ?? (fits ? 'board' : 'list');
  useLayoutEffect(() => {
    const area = toolbar.current;
    if (!area || chosen) return;
    // Match the minimum lane width and gap in work.css. The sidebar can
    // change the available space without changing the viewport.
    const measure = () => {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
      fit(area.clientWidth >= lanes.length * 12.25 * rem + (lanes.length - 1) * 9);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    return () => observer.disconnect();
  }, [active, chosen]);
  const projects = unique(items.map((i) => i.project));
  const labels = unique(items.flatMap((i) => i.labels));
  const milestones = unique(items.map((i) => i.milestone));
  const assigned = new Map(
    items.flatMap((i) =>
      i.assignee
        ? [
            [
              i.assignee.id,
              (i.assignee.kind === 'agent' ? 'Agent · ' : '') + (i.assigneeName || 'Unavailable'),
            ] as const,
          ]
        : [],
    ),
  );
  const visible = filterIssues(items, filters, user, today());
  const count = [
    filters.state,
    filters.label,
    filters.priority,
    filters.milestone,
    filters.due,
    filters.assignee,
  ].filter(Boolean).length;
  const limited = !!filters.query || count > 0 || !!filters.project || filters.scope !== 'all';
  useLayoutEffect(() => {
    const grid = board.current;
    if (!grid) return;
    grid.scrollLeft = scroll.current;
    if (!limited || grid.scrollWidth <= grid.clientWidth) return;
    const lane = grid.querySelector('li')?.closest('.issue-lane');
    if (!lane) return;
    const rect = lane.getBoundingClientRect();
    const bounds = grid.getBoundingClientRect();
    if (rect.left < bounds.left || rect.right > bounds.right) grid.scrollLeft += rect.left - bounds.left;
  }, [active, layout, filters, limited, loading, scroll, !!visible.length]);
  const go = (next: Filters) => {
    filter(next);
    if (issueId) navigate(path);
  };
  const amend = (patch: Partial<Filters>) => filter((f) => ({ ...f, ...patch }));
  const start = (state: State = 'backlog') => {
    if (!canEdit) return;
    create({
      project: filters.project || null,
      priority: filters.priority || 'normal',
      labels: filters.label ? [filters.label] : [],
      milestone: filters.milestone || null,
      due: filters.due === 'today' ? today() : null,
      ...(filters.scope === 'mine' && { assignee: { kind: 'person', id: user } }),
      state,
    });
  };
  useEffect(() => {
    const add = () => {
      if (!document.querySelector('dialog[open]')) start();
    };
    const cancel = () => {
      drag('');
      hover(undefined);
    };
    window.addEventListener('set:new-issue', add);
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('set:new-issue', add);
      window.removeEventListener('blur', cancel);
    };
  }, [canEdit, filters]);
  const seed =
    issueId === 'new'
      ? (location.state as {
          sourceId?: string;
          kind?: Source['ref']['kind'];
          task?: number;
          revision?: string;
          title?: string;
        } | null)
      : null;
  const source = useOperation<SourceList>(space, seed?.sourceId ? 'find_issue_sources' : null, {
    kind: seed?.kind ?? 'page',
    sourceId: seed?.sourceId,
  });
  const linked = source.data?.sources[0];
  const initial =
    linked && seed?.task !== undefined && seed.revision
      ? { ...linked, ref: { ...linked.ref, task: seed.task, revision: seed.revision } }
      : linked;
  const props = { space, user, canvas, items, recipients: recipients.data };
  const move = async (item: Card, state: State) => {
    if (!canEdit || !allowedMoves(item).includes(state)) return;
    const receipt = await mutation.send('update_issue', {
      issueId: item.id,
      version: item.version,
      changes: { state },
    });
    if (receipt) {
      reload();
      toast('Moved to ' + states[state].label + '.', 'ok');
    }
  };
  const showItem = (item: Card, compact = false) => (
    <Item
      key={item.id}
      item={item}
      path={path}
      canEdit={canEdit}
      moving={mutation.busy}
      move={move}
      compact={compact}
      drag={drag}
    />
  );
  const laneTitle = filters.project || scopes[filters.scope];
  const current = items.find((i) => i.id === dragging);
  return (
    <>
      <SurfaceSidebar>
        <nav className="work-nav" aria-label="Work views">
          {(Object.keys(scopes) as Filters['scope'][]).map((scope) => {
            const Icon = scopeIcons[scope];
            return (
              <button
                key={scope}
                className="set-nav-link"
                aria-current={(!filters.project && filters.scope === scope) || undefined}
                onClick={() => go({ ...all(), scope })}
              >
                <Icon size={17} />
                {scopes[scope]}
              </button>
            );
          })}
          {!!projects.length && <h2>Projects</h2>}
          {projects.map((project) => (
            <button
              key={project}
              className="set-nav-link"
              aria-current={project === filters.project || undefined}
              onClick={() => go({ ...all(), project })}
            >
              <Folder size={16} />
              <span className="truncate">{project}</span>
            </button>
          ))}
          <hr />
          <Link to={base + '/tasks'} className="set-nav-link">
            <CheckSquare size={17} /> My Tasks
          </Link>
          <Link to={base + '/inbox'} className="set-nav-link">
            <Inbox size={17} /> Inbox
          </Link>
        </nav>
      </SurfaceSidebar>
      {active ? (
        <IssueDetail
          {...props}
          id={issueId!}
          canEdit={canEdit}
          key={issueId}
          back={() => navigate(path)}
          changed={reload}
        />
      ) : (
        <div className="work-page">
          <div className="work-top">
            <h1 className="set-display">{laneTitle}</h1>
            {canEdit && (
              <button className="set-btn-primary" onClick={() => start()}>
                <Plus size={17} /> New issue
              </button>
            )}
          </div>
          <div className="work-tools" ref={toolbar}>
            <div role="group" aria-label="Issue view" className="work-switch">
              <button aria-pressed={layout === 'board'} onClick={() => choose('board')}>
                <Columns3 size={16} /> Board
              </button>
              <button aria-pressed={layout === 'list'} onClick={() => choose('list')}>
                <List size={17} /> List
              </button>
            </div>
            <label className="issue-search">
              <Search size={16} />
              <input
                value={filters.query}
                type="search"
                placeholder="Find an issue"
                aria-label="Find an issue"
                onChange={(e) => amend({ query: e.target.value })}
              />
            </label>
            <button
              className="set-btn"
              aria-expanded={advanced}
              aria-controls="work-filters"
              onClick={() => show((v) => !v)}
            >
              <ListFilter size={16} /> Filters{count > 0 && ' · ' + count}
            </button>
          </div>
          {advanced && (
            <div className="work-filters" id="work-filters">
              <label>
                State
                <select
                  className="set-input"
                  value={filters.state}
                  onChange={(e) => amend({ state: e.target.value as State })}
                >
                  <option value="">All states</option>
                  {lanes.map((s) => (
                    <option key={s} value={s}>
                      {states[s].label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Priority
                <select
                  className="set-input"
                  value={filters.priority}
                  onChange={(e) => amend({ priority: e.target.value as Filters['priority'] })}
                >
                  <option value="">All priorities</option>
                  {priorities.map((p) => (
                    <option key={p} value={p}>
                      {priority[p]}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Label
                <select
                  className="set-input"
                  value={filters.label}
                  onChange={(e) => amend({ label: e.target.value })}
                >
                  <option value="">All labels</option>
                  {unique([...labels, filters.label]).map((l) => (
                    <option key={l}>{l}</option>
                  ))}
                </select>
              </label>
              <label>
                Due
                <select
                  className="set-input"
                  value={filters.due}
                  onChange={(e) => amend({ due: e.target.value as Filters['due'] })}
                >
                  <option value="">Any date</option>
                  <option value="late">Overdue</option>
                  <option value="today">Due today</option>
                  <option value="none">Open without a date</option>
                </select>
              </label>
              {!!(milestones.length || filters.milestone) && (
                <label>
                  Milestone
                  <select
                    className="set-input"
                    value={filters.milestone}
                    onChange={(e) => amend({ milestone: e.target.value })}
                  >
                    <option value="">All milestones</option>
                    {unique([...milestones, filters.milestone]).map((m) => (
                      <option key={m}>{m}</option>
                    ))}
                  </select>
                </label>
              )}
              {(filters.scope === 'all' || filters.scope === 'blocked') &&
                !!(assigned.size || filters.assignee) && (
                  <label>
                    Assignee
                    <select
                      className="set-input"
                      value={filters.assignee}
                      onChange={(e) => amend({ assignee: e.target.value })}
                    >
                      <option value="">All assignees</option>
                      {filters.assignee && !assigned.has(filters.assignee) && (
                        <option value={filters.assignee}>Unavailable</option>
                      )}
                      {[...assigned]
                        .sort((a, b) => a[1].localeCompare(b[1]))
                        .map(([id, label]) => (
                          <option key={id} value={id}>
                            {label}
                          </option>
                        ))}
                    </select>
                  </label>
                )}
              <button className="set-btn-ghost" onClick={() => go(all())}>
                <X size={14} /> Clear
              </button>
            </div>
          )}
          {error && (
            <p className="issue-alert" role="alert">
              Couldn’t refresh issues. <button onClick={reload}>Retry</button>
            </p>
          )}
          {mutation.error && (
            <p className="issue-alert" role="alert">
              {mutation.error}{' '}
              <button
                onClick={() => {
                  reload();
                  mutation.clear();
                }}
              >
                Refresh
              </button>
            </p>
          )}
          {loading && !items.length ? (
            <p role="status">Loading issues…</p>
          ) : !visible.length ? (
            !error && (
              <div className="work-empty">
                <h2 className="set-display">{limited ? 'No matching issues' : 'No issues yet'}</h2>
                {limited ? (
                  <button className="set-btn" onClick={() => go(all())}>
                    Clear filters
                  </button>
                ) : (
                  <p>
                    {canEdit
                      ? 'Create an issue or link a task from a shared page.'
                      : 'Issues created by your team will appear here.'}
                  </p>
                )}
                {!limited && (
                  <Link to={base + '/tasks'} className="issue-link">
                    Open My Tasks
                  </Link>
                )}
              </div>
            )
          ) : layout === 'list' ? (
            <ul className="issue-list" aria-label="Issues">
              {visible.map((i) => showItem(i, true))}
            </ul>
          ) : (
            <div
              className="issue-board"
              role="region"
              aria-label="Issue board"
              tabIndex={0}
              ref={board}
              onScroll={(e) => {
                scroll.current = e.currentTarget.scrollLeft;
              }}
            >
              {lanes
                .filter((s) => !filters.state || filters.state === s)
                .map((s) => {
                  const group = visible.filter((i) => i.state === s);
                  const valid = current && allowedMoves(current).includes(s);
                  return (
                    <section
                      key={s}
                      className="issue-lane"
                      aria-label={states[s].label}
                      data-over={!!valid && over === s}
                      onDragOver={(e) => {
                        if (valid) {
                          e.preventDefault();
                          hover(s);
                        }
                      }}
                      onDragLeave={(e) => {
                        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) hover(undefined);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (valid && current) void move(current, s);
                        hover(undefined);
                        drag('');
                      }}
                    >
                      <h2>
                        <StateIcon state={s} />
                        {states[s].label}
                        <span>{group.length}</span>
                        {canEdit && !['done', 'review'].includes(s) && (
                          <button
                            className="set-btn-ghost"
                            aria-label={'Add to ' + states[s].label}
                            onClick={() => start(s)}
                          >
                            <Plus size={16} />
                          </button>
                        )}
                      </h2>
                      <ul>{group.map((i) => showItem(i))}</ul>
                    </section>
                  );
                })}
            </div>
          )}
        </div>
      )}
      {(creating || issueId === 'new') && canEdit && (
        <>
          {seed?.sourceId && !linked ? (
            source.loading ? (
              <p role="status">Checking source…</p>
            ) : (
              <div className="issue-alert" role="alert">
                This source is unavailable. <button onClick={source.reload}>Retry</button>
              </div>
            )
          ) : (
            <IssueForm
              {...props}
              seed={creating ?? (seed?.title ? { title: seed.title } : {})}
              source={initial}
              close={() => {
                create(undefined);
                if (issueId === 'new') navigate(path, { replace: true });
              }}
              saved={(receipt) => {
                create(undefined);
                reload();
                navigate(path + '/' + receipt.issueId, { replace: issueId === 'new' });
              }}
            />
          )}
        </>
      )}
    </>
  );
}
export default function WorkView() {
  const { spaceId } = useParams();
  const user = useApp((s) => s.user?.id);
  const current = useApp((s) => s.currentSpaceId);
  const space = useApp((s) => s.spaces.find((x) => x.id === spaceId));
  const canvas = useApp((s) => s.surfaces.canvas);
  if (!user || !space || current !== space.id) return null;
  return (
    <Work
      key={user + space.id}
      space={space.id}
      user={user}
      canEdit={space.role === 'owner' || space.role === 'editor'}
      canvas={canvas}
    />
  );
}
