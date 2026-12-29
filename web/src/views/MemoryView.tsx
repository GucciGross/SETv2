import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  ListFilter,
  LockKeyhole,
  Plus,
  Search,
} from 'lucide-react';
import { useApp } from '../stores/app';
import { useOperation, useRefresh } from '../lib/operation';
import { createViewState } from '../lib/useViewState';
import { api, ApiError } from '../lib/api';
import {
  date,
  kinds,
  scopes,
  states,
  type Kind,
  type List,
  type Memory,
  type MemoryKey,
  type Scope,
  type Source,
} from '../memory/model';
import RecallForm from '../memory/RecallForm';
import Details from '../memory/Details';
import Proposals from '../memory/Proposals';
import '../memory/memory.css';

const tabs = Object.keys(scopes) as Scope[];
const useReturnPoint = createViewState<{ entry: string; id: string } | null>(() => null);
const types = Object.keys(kinds) as Kind[];
const moment = (day: string, end = false) =>
  day ? new Date(day + (end ? 'T23:59:59.999' : 'T00:00:00')).toISOString() : undefined;

function Row({ item, open }: { item: Memory; open: () => void }) {
  const Icon = item.sourceKind === 'note' ? LockKeyhole : FileText;
  const d = item.data;
  return (
    <button className="memory-row" onClick={open}>
      <span className="memory-kind">{d ? kinds[d.kind] : 'Withheld'}</span>
      <span className="memory-claim">
        <strong>{d?.topic || 'Unavailable memory'}</strong>
        {d && <span>{d.statement}</span>}
        <small>
          {item.sourceTitle && (
            <>
              <Icon size={13} aria-hidden />
              {item.sourceTitle !== d?.topic
                ? item.sourceTitle
                : item.sourceKind === 'note'
                  ? 'Private note'
                  : d?.releaseId
                    ? 'Approved procedure'
                    : 'Workspace page'}
            </>
          )}
          {d?.project && <> · {d.project}</>}
          {item.agentName && (
            <>
              {' '}
              · {item.agentName} · {item.agentId?.slice(0, 8)}
            </>
          )}
          {item.recordedBy && !item.agentName && <> · Agent</>}
        </small>
        {item.status !== 'current' && <small className="memory-flag">{states[item.status]} · Withheld</small>}
        {item.duplicates > 0 && <small className="memory-flag">Possible duplicate</small>}
      </span>
      <time dateTime={d?.observedAt ?? item.updatedAt}>{date(d?.observedAt ?? item.updatedAt)}</time>
      <ArrowRight size={16} aria-hidden />
    </button>
  );
}

function ExportMatches({ space, filters, disabled }: { space: string; filters: object; disabled: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState('');
  const request = useRef<AbortController>();
  useEffect(() => () => request.current?.abort(), []);
  const save = async () => {
    if (busy || disabled) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    fail('');
    try {
      const blob = await api.download('/spaces/' + space + '/observations/export', filters, controller.signal);
      // Reject interrupted streams even if a proxy ended the response cleanly.
      const end = /\],"count":(\d+)}$/.exec(await blob.slice(-50).text());
      if (controller.signal.aborted || space !== useApp.getState().currentSpaceId) return;
      if (!end) throw Error('Incomplete export');
      if (!Number(end[1])) {
        fail('No matches remain. Refresh your results.');
        return;
      }
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = 'set-memory.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10000);
    } catch (err) {
      if (!controller.signal.aborted)
        fail(err instanceof ApiError ? err.message : 'Download interrupted. Check your connection and retry.');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  };
  return (
    <>
      <button className="set-btn-ghost" disabled={disabled || busy} onClick={save}>
        <Download size={15} />
        {busy ? 'Checking sources…' : error ? 'Retry export' : 'Export matches'}
      </button>
      {error && (
        <p className="w-full text-set-err" role="alert">
          {error}
        </p>
      )}
    </>
  );
}

function Shelf({ space, edit, permit }: { space: string; edit: boolean; permit: boolean }) {
  const location = useLocation(),
    navigate = useNavigate();
  // Keep only the last shared record ID for Back in this session. Recheck its
  // permissions, source and history through the normal detail read on return.
  const [point, remember] = useReturnPoint(space);
  const returning = point?.entry === location.key ? point.id : undefined;
  const [scope, choose] = useState<Scope>(returning ? 'workspace' : 'personal');
  const [status, show] = useState<'current' | 'attention' | 'all'>(returning ? 'all' : 'current');
  const [query, search] = useState('');
  const [project, assign] = useState('');
  const [since, start] = useState('');
  const [until, end] = useState('');
  const [kind, type] = useState('');
  const [filters, expand] = useState(false);
  const [offset, page] = useState(0);
  const [selected, select] = useState<MemoryKey | undefined>(() =>
    returning ? { observationId: returning, sourceKind: 'page' } : undefined);
  useEffect(() => {
    if (scope === 'workspace' && selected?.sourceKind === 'page') {
      remember({ entry: location.key, id: selected.observationId });
    } else if (returning) remember(null);
  }, [scope, selected, location.key, returning, remember]);
  const [form, open] = useState<{ seed?: Source; editing?: Memory }>();
  const [feedback, report] = useState('');
  const [itemId, highlight] = useState('');
  const limited = !!(since || until || kind || query || project);
  const invalid = !!(since && until && since > until);
  const matchesFilter = {
    scope,
    status,
    query,
    project: project.trim() || undefined,
    since: moment(since),
    until: moment(until, true),
    kind: kind || undefined,
  };
  const list = useOperation<List>(
    space,
    invalid ? null : status === 'attention' ? 'review_observations' : 'recall_observations',
    { ...matchesFilter, offset },
  );
  useRefresh(
    ['set:remote-page-update', 'set:training-changed', 'set:memory-updated', 'set:private-notes-changed'],
    list.reload,
  );
  useEffect(() => {
    const shared = new URLSearchParams(location.search).get('shared');
    if (shared && /^[0-9a-f-]{36}$/.test(shared)) {
      choose('workspace');
      show('all');
      select({ observationId: shared, sourceKind: 'page' });
      navigate(location.pathname, { replace: true });
      return;
    }
    const source = location.state as Source | null;
    if (
      edit &&
      source &&
      ['page', 'note'].includes(source.sourceKind) &&
      /^[0-9a-f-]{36}$/.test(source.sourceId)
    ) {
      open({ seed: { sourceId: source.sourceId, sourceKind: source.sourceKind } });
      navigate(location.pathname, { replace: true, state: null });
    }
  }, [edit, location.key]);
  const reset = () => {
    search('');
    assign('');
    start('');
    end('');
    type('');
    page(0);
    report('');
    highlight('');
  };
  const matches = list.data?.observations ?? [];
  const change = (s: Scope) => {
    choose(s);
    show('current');
    reset();
  };
  const review = (
    <button className="set-btn-ghost" aria-pressed={status === 'attention'} onClick={() => {
      show(status === 'attention' ? 'current' : 'attention');
      page(0);
    }}>
      {status === 'attention' ? 'Show current' : 'Review memory'}
    </button>
  );
  const listContent = (
    <>
      {invalid ? (
        <p role="alert">Choose an end date on or after the start date.</p>
      ) : list.error ? (
        <p role="alert">
          Couldn’t check these memories.{' '}
          <button className="set-btn" onClick={list.reload}>
            Retry
          </button>
        </p>
      ) : list.loading && !list.data ? (
        <p role="status">Checking sources…</p>
      ) : !matches.length ? (
        <div className="memory-empty">
          <h2>
            {status === 'current'
              ? limited ? 'No current memories match' : 'No current memories'
              : limited ? 'No matching memories'
              : status === 'attention'
                ? 'Nothing to review'
                : scope === 'agent'
                  ? 'No agent memories here'
                  : scope === 'workspace'
                    ? 'No shared memories here'
                    : 'No memories here yet'}
          </h2>
          {status === 'current' && <p>Review changed sources, expired memories and conflicting statements.</p>}
          {limited ? (
            <button className="set-btn" onClick={reset}>
              Clear filters
            </button>
          ) : (
            status === 'all' && (
              <p>
                {scope === 'agent'
                  ? 'An agent needs access to both Memory and the source.'
                  : scope === 'workspace'
                    ? 'Shared memories come from workspace pages and approved procedures.'
                    : 'Save a passage from a note or page to find it here with its source.'}
              </p>
            )
          )}
          <div className="mt-3">{review}</div>
        </div>
      ) : (
        <div className="memory-results" aria-label="Memories">
          {matches.map((o) => (
            <Row key={o.observationId} item={o} open={() => select(o)} />
          ))}
        </div>
      )}
      {(!!offset || list.data?.nextOffset != null) && (
        <div className="flex gap-3 justify-end mt-4">
          {!!offset && (
            <button className="set-btn" onClick={() => page(Math.max(0, offset - 25))}>
              <ChevronLeft size={16} />
              Previous
            </button>
          )}
          {list.data?.nextOffset != null && (
            <button className="set-btn" onClick={() => page(list.data!.nextOffset!)}>
              Next
              <ChevronRight size={16} />
            </button>
          )}
        </div>
      )}
    </>
  );
  return (
    <section className="memory-shelf set-view">
      <header>
        <h1 className="set-display">Memory</h1>
        {edit && (
          <button className="set-btn-primary" onClick={() => open({})}>
            <Plus size={17} />
            Add memory
          </button>
        )}
      </header>
      <div className="memory-tabs" role="group" aria-label="Memory scope">
        {tabs.map((key) => {
          const Icon = scopes[key].icon;
          return (
            <button key={key} aria-pressed={scope === key} onClick={() => change(key)}>
              <Icon size={16} />
              {scopes[key].name}
            </button>
          );
        })}
      </div>
      {edit && scope === 'workspace' && (
        <Proposals space={space} done={id => {
          if (id) {
            reset();
            show('all');
            list.reload();
          }
          report(id ? 'Correction saved.' : 'Suggestion rejected.');
          highlight(id ?? '');
        }} />
      )}
      <div className="memory-controls">
        <label className="memory-search">
          <Search size={16} />
          <input
            type="search"
            placeholder="Search memory"
            maxLength={180}
            value={query}
            aria-label="Search memory"
            onChange={(e) => {
              search(e.target.value);
              page(0);
            }}
          />
        </label>
        <button
          className="set-btn-ghost"
          aria-label="Filter memories"
          aria-expanded={filters}
          data-active={!!(project || kind || since || until)}
          onClick={() => expand(!filters)}
        >
          <ListFilter size={18} />
        </button>
        <select
          className="set-input"
          value={status}
          aria-label="Memory status"
          onChange={(e) => {
            show(e.target.value as typeof status);
            page(0);
          }}
        >
          <option value="current">Current</option>
          <option value="attention">Review</option>
          <option value="all">All states</option>
        </select>
      </div>
      {filters && (
        <div className="memory-filters">
          <label>
            Project
            <input
              type="search"
              className="set-input"
              maxLength={100}
              placeholder="Any project"
              value={project}
              onChange={(e) => {
                assign(e.target.value);
                page(0);
              }}
            />
          </label>
          <label>
            Type
            <select
              className="set-input"
              value={kind}
              onChange={(e) => {
                type(e.target.value);
                page(0);
              }}
            >
              <option value="">All types</option>
              {types.map((k) => (
                <option key={k} value={k}>
                  {kinds[k]}
                </option>
              ))}
            </select>
          </label>
          <label>
            From
            <input
              className="set-input"
              type="date"
              value={since}
              onChange={(e) => {
                start(e.target.value);
                page(0);
              }}
            />
          </label>
          <label>
            Through
            <input
              className="set-input"
              type="date"
              value={until}
              onChange={(e) => {
                end(e.target.value);
                page(0);
              }}
            />
          </label>
          {limited && (
            <button className="set-btn" onClick={reset}>
              Clear filters
            </button>
          )}
        </div>
      )}
      {feedback && (
        <div className="memory-message" role="status">
          {feedback}
          {matches.find((o) => o.observationId === itemId) && (
            <button
              className="underline"
              onClick={() => select(matches.find((o) => o.observationId === itemId))}
            >
              View
            </button>
          )}
        </div>
      )}
      {listContent}
      {!!matches.length && <footer>
        {review}
        {permit && (
          <ExportMatches
            key={JSON.stringify(matchesFilter)}
            space={space}
            filters={matchesFilter}
            disabled={!!list.error || list.loading}
          />
        )}
      </footer>}
      {selected && (
        <Details
          selected={selected}
          space={space}
          close={() => select(undefined)}
          correct={(editing) => {
            select(undefined);
            open({ editing });
          }}
          compare={(topic) => {
            select(undefined);
            reset();
            show('all');
            search(topic);
          }}
          removed={() => {
            report('Memory removed.');
            highlight('');
            select(undefined);
            page(0);
            list.reload();
          }}
        />
      )}
      {form && (
        <RecallForm
          {...form}
          space={space}
          close={() => open(undefined)}
          done={(s, id) => {
            change(s);
            show('all');
            report(form.editing ? 'Correction saved.' : 'Memory saved.');
            highlight(id);
            open(undefined);
            list.reload();
          }}
        />
      )}
    </section>
  );
}
export default function MemoryView() {
  const { spaceId } = useParams();
  const user = useApp((s) => s.user?.id);
  const current = useApp((s) => s.currentSpaceId);
  const space = useApp((s) => s.spaces.find((x) => x.id === spaceId));
  return space && user && current === space.id ? (
    <Shelf
      key={space.id + user}
      space={space.id}
      edit={space.role === 'owner' || space.role === 'editor'}
      permit={space.role === 'owner' || !space.permissions || space.permissions.includes('export')}
    />
  ) : null;
}
