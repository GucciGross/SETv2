import { useState } from 'react';
import { ArrowLeft, ChevronRight, FileText, LockKeyhole } from 'lucide-react';
import { Sheet } from '../components/WorkspaceSheet';
import { useApiResource } from '../lib/useApiResource';
import { useMutation, useOperation } from '../lib/operation';
import { notePath, type Library } from '../notes/model';
import type { SourceList } from '../work/model';
import {
  kinds,
  localTime,
  type Evidence,
  type Kind,
  type Memory,
  type Receipt,
  type Scope,
  type Source,
} from './model';

type Props = {
  space: string;
  editing?: Memory;
  seed?: Source;
  close: () => void;
  done: (scope: Scope, id: string) => void;
};

function Sources({ space, choose }: { space: string; choose: (s: Source) => void }) {
  const [sourceKind, from] = useState<Source['sourceKind']>('note');
  const [query, set] = useState('');
  const [offset, page] = useState(0);
  const notes = useApiResource<Library>(sourceKind === 'note' ? '/spaces/' + space + '/notes/search' : null, {
    search: query,
    offset,
  });
  const pages = useOperation<SourceList>(space, sourceKind === 'page' ? 'find_issue_sources' : null, {
    kind: 'page',
    query,
    offset,
  });
  const response = sourceKind === 'note' ? notes : pages;
  const list =
    sourceKind === 'note'
      ? notes.data?.notes.map((n) => ({ id: n.id, title: notePath(n) }))
      : pages.data?.sources.map((s) => ({ id: s.ref.id, title: s.title }));
  const next = response.data?.nextOffset;
  const Icon = sourceKind === 'note' ? LockKeyhole : FileText;
  return (
    <div className="set-sheet-form memory-sources">
      <div className="memory-tabs" role="group" aria-label="Source">
        {(['note', 'page'] as const).map((k) => (
          <button
            key={k}
            aria-pressed={sourceKind === k}
            onClick={() => {
              from(k);
              page(0);
              set('');
            }}
          >
            {k === 'note' ? 'Private notes' : 'Workspace pages'}
          </button>
        ))}
      </div>
      <input
        className="set-input"
        type="search"
        placeholder="Find a source"
        aria-label="Find a source"
        autoFocus
        value={query}
        maxLength={180}
        onChange={(e) => {
          set(e.target.value);
          page(0);
        }}
      />
      {response.error ? (
        <button className="set-btn" onClick={response.reload}>
          Retry search
        </button>
      ) : response.loading ? (
        <p role="status">Searching…</p>
      ) : !list?.length ? (
        <p className="text-set-dim">
          {query
            ? 'No matching sources.'
            : sourceKind === 'note'
              ? 'No notes yet. Choose a workspace page or write a note first.'
              : 'No current pages to use.'}
        </p>
      ) : (
        <div>
          {list.map((item) => (
            <button
              key={item.id}
              className="memory-choice"
              onClick={() => choose({ sourceKind, sourceId: item.id })}
            >
              <Icon size={16} />
              <span>{item.title || 'Untitled'}</span>
              <ChevronRight size={15} />
            </button>
          ))}
        </div>
      )}
      <div className="flex gap-2">
        {offset > 0 && (
          <button className="set-btn" onClick={() => page(0)}>
            First results
          </button>
        )}
        {next != null && (
          <button className="set-btn" onClick={() => page(next)}>
            More results
          </button>
        )}
      </div>
    </div>
  );
}

function Passage({ doc, value, change }: { doc: Evidence; value: string; change: (s: string) => void }) {
  const [open, expand] = useState(!value);
  const [range, pick] = useState('');
  const paragraphs = doc.markdown
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  const current = !!value && doc.markdown.includes(value);
  return (
    <div className="memory-evidence">
      <div className="flex items-center justify-between gap-2">
        <strong>{doc.title || 'Untitled'}</strong>
        <button
          type="button"
          className="set-btn-ghost shrink-0"
          onClick={() => expand(!open)}
          aria-expanded={open}
        >
          {open ? 'Close source' : 'Change passage'}
        </button>
      </div>
      {doc.releaseId && <p className="text-sm text-set-dim">Approved edition · {doc.releaseId.slice(0, 8)}</p>}
      {value && <blockquote>{value}</blockquote>}
      {!!value && !current && <p role="alert">The source changed. Choose a current passage.</p>}
      {open && (
        <>
          {!paragraphs.length ? (
            <p>No text in this source. Choose a different one.</p>
          ) : (
            <>
              <label>
                Select a passage
                <textarea
                  readOnly
                  rows={5}
                  value={doc.markdown}
                  className="set-input"
                  onSelect={(e) => {
                    const el = e.currentTarget;
                    pick(el.value.slice(el.selectionStart, el.selectionEnd).trim());
                  }}
                />
              </label>
              <div className="flex gap-2 flex-wrap items-center">
                <button
                  type="button"
                  className="set-btn"
                  disabled={!range || range.length > 1600}
                  onClick={() => {
                    change(range);
                    expand(false);
                  }}
                >
                  Use selection
                </button>
                {range.length > 1600 ? (
                  <span>Choose up to 1,600 characters.</span>
                ) : (
                  paragraphs[0].length <= 1600 && (
                    <button
                      type="button"
                      className="set-btn-ghost"
                      onClick={() => {
                        change(paragraphs[0]);
                        expand(false);
                      }}
                    >
                      Use first paragraph
                    </button>
                  )
                )}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

function Capture({ space, editing, done, doc, back, close }: Props & { doc: Evidence; back: () => void }) {
  const prior = editing?.data;
  const [scope, share] = useState<Scope>(editing?.scope ?? 'personal');
  const [agentId, target] = useState(editing?.agentId ?? '');
  const [kind, type] = useState<Kind>(prior?.kind ?? (doc.releaseId ? 'instruction' : 'observation'));
  const [topic, name] = useState(prior?.topic ?? doc.title.slice(0, 140));
  // A blank summary follows the selected passage, including on correction.
  const [statement, set] = useState(prior && prior.statement !== prior.evidence ? prior.statement : '');
  const [quote, choose] = useState(prior?.evidence ?? '');
  const [project, assign] = useState(prior?.project ?? '');
  const [when, date] = useState(prior ? localTime(prior.observedAt) : '');
  const [expiry, expire] = useState(prior?.expiresAt ? localTime(prior.expiresAt) : '');
  const connection = useOperation<{ connections: { id: string; name: string }[] }>(
    space,
    !editing && scope === 'agent' ? 'observation_connections' : null,
    { sourceId: doc.sourceId, sourceKind: doc.sourceKind },
  );
  const mutation = useMutation<Receipt>(space);
  const exact = kind === 'instruction';
  const text = exact ? quote : statement.trim() || quote;
  const ready =
    topic.trim() &&
    quote &&
    doc.markdown.includes(quote) &&
    (scope !== 'agent' || agentId) &&
    (!exact || doc.releaseId) &&
    !mutation.busy;
  return (
    <Sheet title={editing ? 'Correct memory' : 'Save to memory'} close={close} busy={mutation.busy}>
      <form
        className="set-sheet-form memory-form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!ready) return;
          const change = editing
            ? { observationId: editing.observationId, version: editing.version }
            : { scope, sourceId: doc.sourceId, ...(scope === 'agent' && { agentId }) };
          const result = await mutation.send(editing ? 'correct_observation' : 'retain_observation', {
            ...change,
            sourceKind: doc.sourceKind,
            topic,
            statement: text,
            kind,
            evidence: quote,
            releaseId: doc.releaseId,
            revision: doc.revision,
            project: project.trim() || null,
            ...(when && {
              observedAt:
                prior && localTime(prior.observedAt) === when ? prior.observedAt : new Date(when).toISOString(),
            }),
            expiresAt: expiry ? new Date(expiry).toISOString() : null,
          });
          if (result) done(scope, result.observationId);
        }}
      >
        <fieldset className="grid gap-4 min-w-0" disabled={mutation.busy}>
          {!editing && (
            <button
              type="button"
              onClick={back}
              className="set-btn-ghost inline-flex items-center gap-2 justify-self-start"
            >
              <ArrowLeft size={15} />
              Change source
            </button>
          )}
          <Passage doc={doc} value={quote} change={choose} />
          <label>
            Topic
            <input
              required
              className="set-input"
              value={topic}
              maxLength={140}
              onChange={(e) => name(e.target.value)}
            />
          </label>
          <label>
            Type
            <select className="set-input" value={kind} onChange={(e) => type(e.target.value as Kind)}>
              {(Object.keys(kinds) as Kind[])
                .filter((k) => k !== 'instruction' || doc.releaseId || kind === k)
                .map((k) => (
                  <option key={k} value={k}>
                    {kinds[k]}
                  </option>
                ))}
            </select>
          </label>
          {!exact && (
            <label>
              What to remember
              <textarea
                className="set-input"
                rows={2}
                value={statement}
                placeholder="Leave blank to keep the passage as written"
                maxLength={2000}
                onChange={(e) => set(e.target.value)}
              />
            </label>
          )}
          {exact && !doc.releaseId && <p role="alert">An approved edition is required. Choose another type.</p>}
          {editing ? (
            <span className="text-set-dim">
              {scope === 'agent'
                ? editing.agentName
                : scope === 'personal'
                  ? 'Only you'
                  : 'Shared with the workspace'}
            </span>
          ) : (
            <label>
              Who can use this
              <select
                className="set-input"
                value={scope}
                onChange={(e) => {
                  share(e.target.value as Scope);
                  target('');
                }}
              >
                <option value="personal">Only me</option>
                {doc.sourceKind === 'page' && (
                  <option value="workspace">Workspace members and authorized agents</option>
                )}
                <option value="agent">Me and one connected agent</option>
              </select>
            </label>
          )}
          {!editing &&
            scope === 'agent' &&
            (connection.error ? (
              <button type="button" className="set-btn" onClick={connection.reload}>
                Retry connections
              </button>
            ) : connection.loading ? (
              <p role="status">Checking access…</p>
            ) : !connection.data?.connections.length ? (
              <p>None of your connections can read both this source and memory.</p>
            ) : (
              <label>
                Connection
                <select className="set-input" required value={agentId} onChange={(e) => target(e.target.value)}>
                  <option value="">Choose connection</option>
                  {connection.data.connections.map((a) => (
                    <option value={a.id} key={a.id}>
                      {a.name} · {a.id.slice(0, 8)}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          <details open={!!prior?.expiresAt}>
            <summary>Project and dates</summary>
            <div className="grid gap-3 pt-3">
              <label>
                Project
                <input
                  value={project}
                  className="set-input"
                  maxLength={100}
                  onChange={(e) => assign(e.target.value)}
                />
              </label>
              <label>
                Observed on
                <input
                  type="datetime-local"
                  className="set-input"
                  value={when}
                  onChange={(e) => date(e.target.value)}
                />
              </label>
              <label>
                Expires on
                <input
                  type="datetime-local"
                  className="set-input"
                  value={expiry}
                  onChange={(e) => expire(e.target.value)}
                />
              </label>
            </div>
          </details>
        </fieldset>
        {mutation.error && <p role="alert">{mutation.error}</p>}
        <footer>
          <button type="submit" className="set-btn-primary" disabled={!ready}>
            {mutation.busy
              ? 'Saving…'
              : editing
                ? 'Save correction'
                : scope === 'workspace'
                  ? 'Share with workspace'
                  : scope === 'agent'
                    ? 'Save for agent'
                    : 'Save memory'}
          </button>
        </footer>
      </form>
    </Sheet>
  );
}

export default function RecallForm(props: Props) {
  const [seed, choose] = useState<Source | undefined>(
    props.editing ? { sourceKind: props.editing.sourceKind, sourceId: props.editing.sourceId } : props.seed,
  );
  const doc = useOperation<Evidence>(props.space, seed ? 'observation_source' : null, seed);
  if (!seed)
    return (
      <Sheet title="Choose a source" close={props.close}>
        <Sources space={props.space} choose={choose} />
      </Sheet>
    );
  return doc.data ? (
    <Capture {...props} doc={doc.data} back={() => choose(undefined)} />
  ) : (
    <Sheet title="Source" close={props.close}>
      {doc.error ? (
        <p role="alert">
          Couldn’t open this source.{' '}
          <button className="set-btn" onClick={doc.reload}>
            Retry
          </button>
        </p>
      ) : (
        <p role="status">Opening source…</p>
      )}
    </Sheet>
  );
}
