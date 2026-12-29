import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  Bot,
  Check,
  ChevronRight,
  ExternalLink,
  FileText,
  History,
  MessageSquare,
  Pencil,
  Send,
} from 'lucide-react';
import { Sheet } from '../components/WorkspaceSheet';
import { LinkedNotes } from '../notes/LinkedNotes';
import { useMutation, useOperation, useRefresh } from '../lib/operation';
import { uuid } from '../lib/utils';
import { useTabDraft } from './useTabDraft';
import { IssueForm, SourcePicker, type FormProps } from './IssueForm';
import {
  allowedMoves,
  labelOf,
  priority,
  sourceKey,
  states,
  type Card,
  type Detail,
  type Issue,
  type Receipt,
  type Source,
  type State,
} from './model';

export function StateIcon({ state, size = 16 }: { state: State; size?: number }) {
  const Icon = states[state].icon;
  return <Icon size={size} aria-hidden className={'issue-state issue-' + state} />;
}
export function StatePicker({
  item,
  disabled,
  move,
}: {
  item: Card;
  disabled: boolean;
  move: (state: State) => void;
}) {
  const options = allowedMoves(item);
  if (disabled || !options.length)
    return (
      <span className="issue-fixed">
        <StateIcon state={item.state} />
        {states[item.state].label}
      </span>
    );
  return (
    <label className="issue-move">
      <StateIcon state={item.state} />
      <select
        aria-label={'Move ' + item.title}
        value={item.state}
        onChange={(e) => move(e.target.value as State)}
      >
        <option value={item.state}>{states[item.state].label}</option>
        {options.map((s) => (
          <option key={s} value={s}>
            {item.state === 'done' ? 'Reopen' : states[s].label}
          </option>
        ))}
      </select>
    </label>
  );
}

function Sources({ items }: { items: Source[] }) {
  return (
    <ul className="issue-sources">
      {items.map((s) => (
        <li key={sourceKey(s.ref)}>
          <FileText size={16} aria-hidden />
          <div>
            {s.url ? (
              <Link to={s.url}>
                {labelOf(s)} <ExternalLink size={13} />
              </Link>
            ) : (
              <span>{labelOf(s)}</span>
            )}
            <small>
              {s.ref.releaseId
                ? 'Approved release ' + s.ref.releaseId.slice(0, 8)
                : s.ref.task !== undefined
                  ? 'Checkbox'
                  : s.ref.kind === 'activity'
                    ? 'Published activity'
                    : s.ref.kind === 'canvas'
                      ? 'Canvas'
                      : 'Page'}
              {' · Revision '}
              <code title={s.ref.revision}>{s.ref.revision.slice(0, 8)}</code>
            </small>
            {s.status !== 'current' && (
              <p className="text-set-warn">
                {s.status === 'changed'
                  ? 'This source changed. Check the current version before linking it again.'
                  : 'This source is unavailable.'}
              </p>
            )}
            <details>
              <summary>Source IDs</summary>
              <p>
                {s.ref.id}
                <br />
                {s.ref.revision}
                {s.ref.releaseId && (
                  <>
                    <br />
                    {s.ref.releaseId}
                  </>
                )}
              </p>
            </details>
          </div>
        </li>
      ))}
    </ul>
  );
}

const verbs = {
  created: 'created this issue',
  edited: 'edited',
  commented: 'commented',
  submitted: 'submitted a result',
  accepted: 'accepted the result',
  rejected: 'requested changes',
};
function Log({ item, who }: { item: Receipt; who: string }) {
  const changed = Object.keys(item.changes);
  return (
    <li>
      <div className="issue-by">
        {item.agentId ? (
          <Bot size={15} />
        ) : item.action === 'commented' ? (
          <MessageSquare size={15} />
        ) : (
          <History size={15} />
        )}
        <span>
          <b>{who}</b> {verbs[item.action]}
          {item.action === 'edited' && ' ' + changed.join(', ')}
        </span>
        <time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString()}</time>
      </div>
      {item.message && <p>{item.message}</p>}
      <details>
        <summary>Version {item.version} · Receipt</summary>
        <p>Event {item.eventId}</p>
        <p>Request {item.requestId}</p>
        {item.agentId && <p>Connection {item.agentId}</p>}
        {!!changed.length && <pre>{JSON.stringify(item.changes, null, 2)}</pre>}
      </details>
    </li>
  );
}

function Comment({
  space,
  user,
  issueId,
  saved,
}: {
  space: string;
  user: string;
  issueId: string;
  saved: () => void;
}) {
  const { initial, store, failed } = useTabDraft<{ message: string; requestId?: string }>(
    'set_comment:' + user + ':' + space + ':' + issueId,
  );
  const [message, write] = useState(initial?.message ?? '');
  const [attempt, pin] = useState(initial?.requestId);
  const { busy, error, send, clear } = useMutation<Receipt>(space);
  const reset = () => {
    store();
    write('');
    pin(undefined);
    clear();
  };
  const post = async () => {
    if (busy || !message.trim()) return;
    const id = attempt ?? uuid();
    pin(id);
    store({ message, requestId: id });
    const receipt = await send(
      'comment_issue',
      { issueId, message },
      {
        id,
        rejected: () => {
          pin(undefined);
          store({ message });
        },
      },
    );
    if (receipt) {
      reset();
      saved();
    }
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void post();
      }}
    >
      <textarea
        aria-label="Comment"
        className="set-input"
        rows={2}
        maxLength={6000}
        value={message}
        readOnly={busy || !!attempt}
        placeholder="Add a comment"
        onChange={(e) => {
          write(e.target.value);
          store(e.target.value ? { message: e.target.value } : undefined);
        }}
      />
      {failed && <p role="alert">This browser can’t keep a draft.</p>}
      {error ? (
        <p className="issue-alert" role="alert">
          {error}
        </p>
      ) : (
        attempt && !busy && <p role="status">Comment unconfirmed. Retry to check whether it went through.</p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        {attempt && (
          <button type="button" className="set-btn-ghost" disabled={busy} onClick={reset}>
            Discard draft
          </button>
        )}
        <button className="set-btn" type="submit" disabled={!message.trim() || busy}>
          {busy ? 'Posting…' : attempt ? 'Retry comment' : 'Comment'}
        </button>
      </div>
    </form>
  );
}

type Action = 'submit' | 'accept' | 'reject';
function Review({
  space,
  issue,
  action,
  canvas,
  close,
  saved,
}: {
  space: string;
  issue: Issue;
  action: Action;
  canvas: boolean;
  close: () => void;
  saved: (r: Receipt) => void;
}) {
  const [text, write] = useState('');
  const [sources, link] = useState<Source[]>([]);
  const { busy, error, send } = useMutation<Receipt>(space);
  // Pin the decision to the version the reviewer opened.
  const [version] = useState(issue.version);
  const submit = action === 'submit';
  const label = submit ? 'Submit for review' : action === 'accept' ? 'Accept result' : 'Request changes';
  const commit = async () => {
    const result = await send(submit ? 'submit_issue' : 'review_issue', {
      issueId: issue.id,
      version,
      ...(submit ? { summary: text, evidence: sources.map((s) => s.ref) } : { decision: action, reason: text }),
    });
    if (result) saved(result);
  };
  return (
    <Sheet title={label} close={close} busy={busy}>
      <form
        className="set-sheet-form"
        onSubmit={(e) => {
          e.preventDefault();
          void commit();
        }}
      >
        <p>
          {issue.title} · Version {version}
        </p>
        {!submit && <p className="whitespace-pre-wrap">{issue.outcome?.summary}</p>}
        <label>
          {submit ? 'What changed?' : action === 'accept' ? 'What did you verify?' : 'What needs to change?'}
          <textarea
            autoFocus
            className="set-input"
            required
            rows={4}
            value={text}
            maxLength={6000}
            onChange={(e) => write(e.target.value)}
          />
        </label>
        {submit && <SourcePicker space={space} sources={sources} update={link} canvas={canvas} />}
        {action === 'accept' && (
          <p>Accepting closes this issue. Linked material keeps its current approval and sharing settings.</p>
        )}
        {action === 'reject' && issue.outcome?.agentId && (
          <p>The assignment returns to the agent’s inbox. The agent must accept it again.</p>
        )}
        {error && (
          <p role="alert" className="text-set-err">
            {error}
          </p>
        )}
        <footer>
          <button className="set-btn-primary" disabled={busy || !text.trim()}>
            {busy ? 'Saving…' : label}
          </button>
        </footer>
      </form>
    </Sheet>
  );
}

export default function IssueDetail({
  id,
  canEdit,
  ...props
}: Omit<FormProps, 'close' | 'saved'> & {
  id: string;
  canEdit: boolean;
  back: () => void;
  changed: () => void;
}) {
  const { space, user, items, recipients, canvas, back, changed } = props;
  const [offset, page] = useState(0);
  const [edit, show] = useState<Detail>();
  const [review, decide] = useState<Action>();
  const list = useOperation<Detail>(space, 'read_issue', { issueId: id, offset });
  const mutation = useMutation<Receipt>(space);
  useRefresh(
    ['set:issue-updated', 'set:remote-page-update', 'set:training-changed', 'set:canvas-updated'],
    list.reload,
  );
  const base = '/app/space/' + space;
  const path = base + '/work/';
  const data = list.data;
  useEffect(() => {
    document.querySelector('[data-scroll-root]')?.scrollTo(0, 0);
  }, [id]);
  const refresh = () => {
    page(0);
    show(undefined);
    decide(undefined);
    mutation.clear();
    list.reload();
    changed();
  };
  const goBack = (
    <button type="button" className="issue-link" onClick={back}>
      <ArrowLeft size={16} /> All issues
    </button>
  );
  if (!data)
    return (
      <div className="set-view">
        {goBack}
        {list.error ? (
          <p role="alert">
            Couldn’t open this issue.{' '}
            <button className="underline" onClick={list.reload}>
              Retry
            </button>
          </p>
        ) : (
          <p role="status">Opening issue…</p>
        )}
      </div>
    );
  const item = data.issue;
  const done = item.state === 'done',
    pending = item.state === 'review';
  const move = async (state: State) => {
    if (await mutation.send('update_issue', { issueId: id, version: item.version, changes: { state } }))
      refresh();
  };
  const who = (u: string, a?: string | null) =>
    a
      ? (recipients?.agents.find((agent) => agent.id === a)?.name ?? 'Agent ' + a.slice(0, 6))
      : u === user
        ? 'You'
        : (recipients?.people.find((person) => person.id === u)?.name ?? 'Member');
  const task = (key: string) => items.find((i) => i.id === key);
  const stale = [...data.sources, ...data.evidence].some((s) => s.status !== 'current');
  const hasReviewer = recipients?.people.some((person) => person.id !== user);
  const canSubmit =
    canEdit &&
    !pending &&
    !done &&
    (!item.assignee || (item.assignee.kind === 'person' && item.assignee.id === user));
  const canReview =
    canEdit && pending && !!item.outcome && (!!item.outcome.agentId || item.outcome.userId !== user);
  return (
    <div className="set-view issue-detail">
      <div className="work-top">
        {goBack}
        <span className="issue-version">Version {item.version}</span>
        {canEdit && !done && !pending && (
          <button className="set-btn" onClick={() => show(data)}>
            <Pencil size={15} /> Edit issue
          </button>
        )}
      </div>
      {list.error && (
        <div className="issue-alert" role="alert">
          Couldn’t refresh this issue. <button onClick={list.reload}>Retry</button>
        </div>
      )}
      {mutation.error && (
        <div className="issue-alert" role="alert">
          {mutation.error} <button onClick={refresh}>Reload</button>
        </div>
      )}
      <div className="issue-layout">
        <header>
          <h1 className="set-display">{item.title}</h1>
        </header>
        <aside>
          <dl>
            <dt>State</dt>
            <dd>
              <StatePicker item={item} disabled={!canEdit || mutation.busy} move={move} />
            </dd>
            <dt>Assignee</dt>
            <dd>
              {item.assignee?.kind === 'agent' && <Bot size={16} />}
              {item.assigneeName || (item.assignee ? 'Unavailable' : 'Unassigned')}
            </dd>
            {item.handoffState && (
              <>
                <dt>Handoff</dt>
                <dd>
                  {item.handoffId ? (
                    <Link to={base + '/inbox?view=agents'}>
                      {item.handoffState} <ChevronRight size={14} />
                    </Link>
                  ) : (
                    item.handoffState
                  )}
                </dd>
              </>
            )}
            <dt>Priority</dt>
            <dd>{priority[item.priority]}</dd>
            <dt>Due</dt>
            <dd>{item.due || 'No due date'}</dd>
            {item.project && (
              <>
                <dt>Project</dt>
                <dd>{item.project}</dd>
              </>
            )}
            {item.milestone && (
              <>
                <dt>Milestone</dt>
                <dd>{item.milestone}</dd>
              </>
            )}
            {!!item.labels.length && (
              <>
                <dt>Labels</dt>
                <dd>{item.labels.join(', ')}</dd>
              </>
            )}
          </dl>
          <LinkedNotes space={space} kind="issue" id={id} title={item.title} />
          {!!item.blockers.length && (
            <section>
              <h2>Depends on</h2>
              {item.blockers.map((key) => (
                <Link key={key} to={path + key}>
                  <StateIcon state={task(key)?.state ?? 'backlog'} />
                  {task(key)?.title ?? 'Open issue'}
                </Link>
              ))}
            </section>
          )}
          {items.some((i) => i.blockers.includes(item.id)) && (
            <section>
              <h2>Blocks</h2>
              {items
                .filter((i) => i.blockers.includes(item.id))
                .map((i) => (
                  <Link key={i.id} to={path + i.id}>
                    <StateIcon state={i.state} />
                    {i.title}
                  </Link>
                ))}
            </section>
          )}
        </aside>
        <div className="issue-body">
          {item.description && <p className="whitespace-pre-wrap">{item.description}</p>}
          {!!data.sources.length && (
            <section>
              <h2>Sources</h2>
              <Sources items={data.sources} />
            </section>
          )}
          {item.outcome && (
            <section>
              <h2>
                {pending
                  ? 'Result for review'
                  : item.outcome.decision === 'accepted'
                    ? 'Accepted result'
                    : 'Changes requested'}
              </h2>
              <p className="issue-version">
                {who(item.outcome.userId, item.outcome.agentId)} submitted this result
              </p>
              <p className="whitespace-pre-wrap">{item.outcome.summary}</p>
              {!!data.evidence.length && <Sources items={data.evidence} />}
              {item.outcome.reason && (
                <p className="whitespace-pre-wrap">
                  <strong>Decision</strong> · {item.outcome.reason}
                </p>
              )}
              {canReview ? (
                <div className="work-top">
                  <button
                    className="set-btn-primary"
                    disabled={stale || !!item.blockedBy.length}
                    onClick={() => decide('accept')}
                  >
                    <Check size={16} /> Accept result
                  </button>
                  <button className="set-btn" onClick={() => decide('reject')}>
                    Request changes
                  </button>
                </div>
              ) : (
                pending && <p>Waiting for another member to review.</p>
              )}
            </section>
          )}
          {canSubmit && recipients && (
            <button
              className="set-btn"
              disabled={
                mutation.busy || data.sources.some((s) => s.status !== 'current') || !!item.blockedBy.length
              }
              onClick={() => (hasReviewer ? decide('submit') : move('done'))}
            >
              {hasReviewer ? (
                <>
                  <Send size={15} /> Submit for review
                </>
              ) : (
                <>
                  <Check size={15} /> Mark done
                </>
              )}
            </button>
          )}
          <section className="issue-discussion">
            <h2>Discussion and history</h2>
            {canEdit && <Comment space={space} user={user} issueId={id} saved={refresh} />}
            <ol>
              {data.history.map((item) => (
                <Log key={item.eventId} item={item} who={who(item.userId, item.agentId)} />
              ))}
            </ol>
            {!!offset && (
              <button className="set-btn" onClick={() => page(offset - 50)}>
                Newer entries
              </button>
            )}
            {!!data.nextOffset && (
              <button className="set-btn" onClick={() => page(offset + 50)}>
                Older entries
              </button>
            )}
          </section>
        </div>
      </div>
      {edit && <IssueForm {...props} original={edit} close={() => show(undefined)} saved={refresh} />}
      {review && (
        <Review
          space={space}
          issue={item}
          action={review}
          canvas={canvas}
          close={() => decide(undefined)}
          saved={refresh}
        />
      )}
    </div>
  );
}
