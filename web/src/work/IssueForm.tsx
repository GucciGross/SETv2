import { useEffect, useId, useRef, useState } from 'react';
import { Bot, ChevronDown, ExternalLink, Link2, Plus, X } from 'lucide-react';
import { Sheet } from '../components/WorkspaceSheet';
import { useMutation, useOperation } from '../lib/operation';
import { uuid } from '../lib/utils';
import { useTabDraft } from './useTabDraft';
import {
  blank,
  diff,
  editFields,
  labelOf,
  priorities,
  priority,
  sourceKey,
  unique,
  type Assignees,
  type Card,
  type Detail,
  type Fields,
  type Receipt,
  type Ref,
  type Source,
  type SourceList,
} from './model';

function InspectSource({ space, source }: { space: string; source: Source }) {
  if (!source.url?.startsWith('/app/space/' + space + '/')) return null;
  const id = source.ref.kind === 'canvas' ? ' · ' + source.ref.id.slice(0, 8) : '';
  return (
    <a
      className="issue-inspect"
      target="_blank"
      rel="noopener noreferrer"
      href={source.url}
      aria-label={'View ' + labelOf(source) + id + ' in a new tab'}
    >
      View <ExternalLink size={14} aria-hidden />
    </a>
  );
}

export function SourcePicker({
  space,
  sources,
  update,
  canvas,
}: {
  space: string;
  sources: Source[];
  update: (s: Source[]) => void;
  canvas: boolean;
}) {
  const [choosing, choose] = useState(false);
  const [kind, select] = useState<Ref['kind']>('page');
  const [query, search] = useState('');
  const [term, apply] = useState('');
  const [offset, page] = useState(0);
  const picker = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const timer = setTimeout(() => {
      apply(query);
      page(0);
    }, 160);
    return () => clearTimeout(timer);
  }, [query]);
  const results = useOperation<SourceList>(space, choosing ? 'find_issue_sources' : null, {
    kind,
    query: term,
    offset,
  });
  const list = results.data?.sources.filter((s) => !sources.some((x) => sourceKey(x.ref) === sourceKey(s.ref)));
  return (
    <div className="issue-picker">
      {sources.map((s) => (
        <div key={sourceKey(s.ref)} className="issue-ref">
          <Link2 size={15} />
          <div className="issue-reference">
            {labelOf(s)}{' '}
            <small>
              {s.ref.releaseId ? 'Approved release' : s.ref.kind} · Revision {s.ref.revision.slice(0, 8)}
            </small>
            {s.status === 'changed' && s.latest && sourceKey(s.latest) === sourceKey(s.ref) ? (
              <div className="issue-refresh">
                <InspectSource space={space} source={s} />
                <button
                  type="button"
                  className="set-btn"
                  onClick={() =>
                    update(
                      sources.map((item) =>
                        item === s ? { ...s, ref: s.latest!, status: 'current', latest: undefined } : item,
                      ),
                    )
                  }
                >
                  Use revision {s.latest.revision.slice(0, 8)}
                </button>
              </div>
            ) : s.status === 'changed' || s.status === 'unavailable' ? (
              <small>This source is unavailable. Unlink it to choose a replacement.</small>
            ) : (
              s.ref.kind === 'canvas' && <InspectSource space={space} source={s} />
            )}
          </div>
          <button
            type="button"
            className="set-btn-ghost"
            aria-label={'Unlink ' + labelOf(s)}
            onClick={() => update(sources.filter((item) => item !== s))}
          >
            <X size={16} />
          </button>
        </div>
      ))}
      {sources.length < 8 && (
        <button
          ref={picker}
          type="button"
          className="issue-link"
          aria-expanded={choosing}
          onClick={() => choose(!choosing)}
        >
          <Plus size={16} /> Link a source
        </button>
      )}
      {choosing && (
        <div className="issue-choices">
          <div className="issue-pair">
            <select
              aria-label="Source type"
              className="set-input"
              value={kind}
              onChange={(e) => {
                select(e.target.value as Ref['kind']);
                page(0);
              }}
            >
              <option value="page">Shared page</option>
              {canvas && <option value="canvas">Canvas object</option>}
              <option value="activity">Published activity</option>
            </select>
            <input
              autoFocus
              type="search"
              aria-label="Find a source"
              className="set-input"
              value={query}
              placeholder="Find a source"
              maxLength={200}
              onChange={(e) => search(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.preventDefault();
              }}
            />
          </div>
          {results.error ? (
            <button type="button" className="set-btn" onClick={results.reload}>
              Retry sources
            </button>
          ) : results.loading || query !== term ? (
            <p role="status">Finding sources…</p>
          ) : !list?.length ? (
            <p>No other matching sources.</p>
          ) : (
            <ul>
              {list.map((s) => (
                <li className="issue-choice" key={sourceKey(s.ref)}>
                  <button
                    type="button"
                    onClick={() => {
                      update([...sources, s]);
                      choose(false);
                      picker.current?.focus();
                    }}
                  >
                    {labelOf(s)}{' '}
                    {s.ref.releaseId && <small>Approved release</small>}
                    {s.ref.kind === 'canvas' && <small>{s.ref.id.slice(0, 8)}</small>}
                  </button>
                  {s.ref.kind === 'canvas' && <InspectSource space={space} source={s} />}
                </li>
              ))}
            </ul>
          )}
          {offset > 0 && (
            <button className="set-btn-ghost" type="button" onClick={() => page(offset - 50)}>
              Previous
            </button>
          )}
          {!!results.data?.nextOffset && (
            <button className="set-btn-ghost" type="button" onClick={() => page(offset + 50)}>
              Next
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export interface FormProps {
  space: string;
  user: string;
  items: Card[];
  recipients?: Assignees;
  canvas: boolean;
  original?: Detail;
  seed?: Partial<Fields>;
  source?: Source;
  close: () => void;
  saved: (e: Receipt) => void;
}
type Baseline = { initial: Fields; version?: number };
type Draft = Baseline & { fields: Fields; tags: string; sources: Source[]; requestId?: string };
export function IssueForm({
  space,
  user,
  items,
  recipients,
  canvas,
  original,
  seed,
  source,
  close,
  saved,
}: FormProps) {
  const [base, setBase] = useState(original);
  const [{ initial, version }, baseline] = useState<Baseline>(() => ({
    initial: base ? editFields(base.issue) : { ...blank(), ...seed },
    version: base?.issue.version,
  }));
  const [fields, set] = useState<Fields>(initial);
  const [tags, setTags] = useState(initial.labels.join(', '));
  const [sources, link] = useState<Source[]>(source ? [source] : (base?.sources ?? []));
  const [more, show] = useState(!!original || !!source);
  const [dependency, find] = useState('');
  const mutation = useMutation<Receipt>(space);
  const latest = useOperation<Detail>(space, mutation.conflict && base ? 'read_issue' : null, {
    issueId: base?.issue.id,
  });
  const draftKey = 'set_issue:' + user + ':' + space + ':' + (base?.issue.id ?? 'new');
  const { initial: previous, store, failed } = useTabDraft<Draft>(draftKey);
  const [draft, recover] = useState(previous);
  const [attempt, pin] = useState<string>();
  const form = useId();
  const originalRef = useRef({ fields, tags, sources });
  useEffect(() => {
    if (
      draft ||
      (!attempt &&
        fields === originalRef.current.fields &&
        tags === originalRef.current.tags &&
        sources === originalRef.current.sources)
    )
      return;
    store({ initial, version, fields, tags, sources, requestId: attempt });
  }, [fields, tags, sources, draft, initial, version, attempt, store]);
  const actors = recipients?.agents ?? [];
  const people = recipients?.people ?? [];
  const projects = unique(items.map((i) => i.project)),
    milestones = unique(items.map((i) => i.milestone));
  const change = (patch: Partial<Fields>) => set((f) => ({ ...f, ...patch }));
  const recipientChanged = (!base ? undefined : initial.assignee?.id) !== fields.assignee?.id;
  const dispatch = fields.assignee?.kind === 'agent' && recipientChanged;
  const normalized = (): Fields => ({
    ...fields,
    title: fields.title.trim(),
    project: fields.project?.trim() || null,
    milestone: fields.milestone?.trim() || null,
    labels: tags
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean),
    sources: sources.map((s) => s.ref),
  });
  const changes = diff(initial, normalized());
  const submit = async () => {
    if (draft || !fields.title.trim() || mutation.busy) return;
    // Save the exact edit and its version before the request leaves this tab.
    const id = attempt ?? uuid();
    store({ initial, version, fields, tags, sources, requestId: id });
    pin(id);
    const retry = { id, rejected: () => pin(undefined) };
    const result = base
      ? await mutation.send('update_issue', { issueId: base.issue.id, version, changes }, retry)
      : await mutation.send('create_issue', { fields: normalized() }, retry);
    if (result) {
      store();
      saved(result);
    }
  };
  const linked = (id: string) => fields.blockers.includes(id);
  const available = items.filter(
    (i) =>
      i.id !== base?.issue.id &&
      !linked(i.id) &&
      i.title.toLowerCase().includes(dependency.trim().toLowerCase()),
  );
  return (
    <Sheet title={base ? 'Edit issue' : 'New issue'} close={close} busy={mutation.busy}>
      <form
        className="set-sheet-form issue-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {draft && (
          <div className="issue-alert">
            <span>
              {draft.requestId ? 'Save unconfirmed' : 'Unsent draft'} · {draft.fields.title || 'Untitled issue'}
            </span>
            {draft.initial || draft.version === base?.issue.version ? (
              <button
                type="button"
                onClick={() => {
                  if (draft.initial) baseline({ initial: draft.initial, version: draft.version });
                  set(draft.fields);
                  setTags(draft.tags);
                  link(draft.sources);
                  pin(draft.requestId);
                  recover(undefined);
                  show(true);
                }}
              >
                Restore draft
              </button>
            ) : (
              <details>
                <summary>Compare draft</summary>
                <pre>{JSON.stringify(draft.fields, null, 2)}</pre>
              </details>
            )}
            <button
              type="button"
              onClick={() => {
                store();
                recover(undefined);
              }}
            >
              Discard draft
            </button>
          </div>
        )}
        {base && version !== base.issue.version && (
          <p role="status">
            Draft from version {version}. Version {base.issue.version} is current. Saving checks for conflicts.
          </p>
        )}
        {attempt && !mutation.busy && (
          <p role="status">Retry the original save to check whether it went through.</p>
        )}
        <fieldset disabled={!!draft || !!attempt || mutation.busy} className="set-sheet-form">
          <label>
            Title
            <input
              autoFocus
              required
              className="set-input"
              placeholder="What needs to happen?"
              maxLength={180}
              value={fields.title}
              onChange={(e) => change({ title: e.target.value })}
            />
          </label>
          <label>
            Description
            <textarea
              className="set-input"
              rows={3}
              maxLength={12000}
              value={fields.description}
              onChange={(e) => change({ description: e.target.value })}
            />
          </label>
          <div className="issue-pair">
            <label>
              Assignee
              <select
                className="set-input"
                value={fields.assignee?.id ?? ''}
                disabled={!recipients}
                onChange={(e) => {
                  const id = e.target.value;
                  change({
                    assignee: id ? { kind: actors.some((a) => a.id === id) ? 'agent' : 'person', id } : null,
                  });
                }}
              >
                <option value="">Unassigned</option>
                {fields.assignee && ![...people, ...actors].some((a) => a.id === fields.assignee?.id) && (
                  <option disabled value={fields.assignee.id}>
                    Unavailable
                  </option>
                )}
                {people.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                    {a.id === user ? ' (you)' : ''}
                  </option>
                ))}
                {!!actors.length && (
                  <optgroup label="Agents">
                    {actors.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} · {people.find((p) => p.id === a.sponsor)?.name} · {a.id.slice(0, 6)}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </label>
            <label>
              Priority
              <select
                className="set-input"
                value={fields.priority}
                onChange={(e) => change({ priority: e.target.value as Fields['priority'] })}
              >
                {priorities.map((p) => (
                  <option key={p} value={p}>
                    {priority[p]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {dispatch && (
            <p className="issue-agent">
              <Bot size={16} /> This sends the selected connection an Inbox handoff. Its result needs a member’s
              review.
            </p>
          )}
          {recipientChanged && base?.issue.handoffId && (
            <p>Reassigning cancels any open handoff for this issue.</p>
          )}
          <div className="issue-pair">
            <label>
              Project
              <input
                className="set-input"
                maxLength={100}
                list={form + '-projects'}
                value={fields.project ?? ''}
                placeholder="No project"
                onChange={(e) => change({ project: e.target.value || null })}
              />
            </label>
            <label>
              Due date
              <input
                className="set-input"
                type="date"
                value={fields.due ?? ''}
                max="9999-12-31"
                onChange={(e) => change({ due: e.target.value || null })}
              />
            </label>
          </div>
          <datalist id={form + '-projects'}>
            {projects.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </datalist>
          <SourcePicker space={space} canvas={canvas} sources={sources} update={link} />
          <button className="issue-link" type="button" aria-expanded={more} onClick={() => show(!more)}>
            <ChevronDown size={16} /> Labels, milestone and blockers
          </button>
          {more && (
            <>
              <div className="issue-pair">
                <label>
                  Labels
                  <input
                    className="set-input"
                    value={tags}
                    placeholder="Survey, follow-up"
                    onChange={(e) => setTags(e.target.value)}
                  />
                </label>
                <label>
                  Milestone
                  <input
                    className="set-input"
                    list={form + '-milestones'}
                    maxLength={100}
                    value={fields.milestone ?? ''}
                    onChange={(e) => change({ milestone: e.target.value || null })}
                  />
                </label>
              </div>
              <datalist id={form + '-milestones'}>
                {milestones.map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </datalist>
              <div>
                <label>
                  Blocked by
                  <input
                    className="set-input"
                    type="search"
                    value={dependency}
                    placeholder="Find an issue"
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.preventDefault();
                    }}
                    onChange={(e) => find(e.target.value)}
                  />
                </label>
                {fields.blockers.map((id) => (
                  <div className="issue-ref" key={id}>
                    <span>{items.find((i) => i.id === id)?.title ?? 'Issue unavailable'}</span>
                    <button
                      type="button"
                      className="set-btn-ghost"
                      aria-label="Remove blocker"
                      onClick={() => change({ blockers: fields.blockers.filter((x) => x !== id) })}
                    >
                      <X size={15} />
                    </button>
                  </div>
                ))}
                {dependency && (
                  <div className="issue-choices">
                    {!available.length ? (
                      <p>No other matching issues.</p>
                    ) : (
                      <ul>
                        {available.slice(0, 10).map((i) => (
                          <li key={i.id}>
                            <button
                              type="button"
                              onClick={() => {
                                change({ blockers: [...fields.blockers, i.id] });
                                find('');
                              }}
                            >
                              {i.title}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </fieldset>
        {failed && <p role="alert">This browser can’t keep a draft. Save before leaving.</p>}
        {mutation.error && (
          <div className="issue-alert" role="alert">
            <p>{mutation.error}</p>
            {latest.data && base && (
              <div>
                {Object.entries(diff(initial, editFields(latest.data.issue))).map(([key, value]) => (
                  <div key={key}>
                    <strong>Latest {key}</strong>
                    <pre>{typeof value === 'string' ? value : JSON.stringify(value, null, 2)}</pre>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    const data = latest.data!;
                    set({ ...editFields(data.issue), ...changes });
                    if (!('labels' in changes)) setTags(data.issue.labels.join(', '));
                    if (!('sources' in changes)) link(data.sources);
                    baseline({ initial: editFields(data.issue), version: data.issue.version });
                    setBase(data);
                    mutation.clear();
                  }}
                >
                  Keep my edits on the latest version
                </button>
              </div>
            )}
          </div>
        )}
        <footer>
          <button
            type="button"
            className="set-btn-ghost"
            disabled={mutation.busy}
            onClick={() => {
              if (!draft) store();
              close();
            }}
          >
            {draft ? 'Close' : attempt ? 'Discard draft' : 'Cancel'}
          </button>
          <button
            type="submit"
            className="set-btn-primary"
            disabled={
              !!draft || mutation.busy || !fields.title.trim() || (!!base && !Object.keys(changes).length)
            }
          >
            {mutation.busy
              ? 'Saving…'
              : attempt
                ? 'Retry save'
                : dispatch
                  ? 'Assign and send'
                  : base
                    ? 'Save changes'
                    : 'Create issue'}
          </button>
        </footer>
      </form>
    </Sheet>
  );
}
