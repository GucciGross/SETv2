import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Bot,
  Check,
  ChevronRight,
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
import { ApiError } from '../lib/api';
import { approvedUrl, focusReaderTarget, useSourceReturn } from '../lib/sourceReturn';
import { workspaceLink } from '../lib/workspaceLink';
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
  allowDone = true,
  move,
}: {
  item: Card;
  disabled: boolean;
  allowDone?: boolean;
  move: (state: State) => void;
}) {
  const options = allowedMoves(item).filter(state => allowDone || state !== 'done');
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

function issueReturn(from: ReturnType<typeof useSourceReturn>, id: string, sources: Source[]) {
  if (!from) return;
  const { source, page } = from;
  const { approved } = source;
  const expected = approvedUrl(source) ?? page;
  const matches = sources.filter(s => s.status === 'current' && s.ref.kind === 'page' &&
    s.ref.id === source.pageId && s.ref.task === undefined && s.url === expected &&
    s.ref.releaseId === (approved?.releaseId ?? null));
  if (!matches.length) return;
  if (!approved) return { to: from.to, label: from.label };
  if (approved.issueId !== id || approved.index === undefined) return;
  return { to: expected, label: 'Back to lesson ' + (approved.index + 1), matches, state: { fromSource: source } };
}

function Sources({ items, space, returnTo }: { items: Source[]; space: string; returnTo?: ReturnType<typeof issueReturn> }) {
  return (
    <ul className="issue-sources">
      {items.map((s) => {
        const { ref, latest, status } = s;
        const unavailable = status !== 'current' && status !== 'changed';
        const replaced = status === 'changed' && ref.releaseId && latest?.releaseId && latest.releaseId !== ref.releaseId;
        // The server deliberately omits the URL for a changed checkbox.
        // Its ordinal might now point to an unrelated task.
        const url = !unavailable && s.url?.startsWith('/app/space/' + space + '/') &&
          workspaceLink(s.url) === s.url && !(ref.task !== undefined && status === 'changed') ? s.url : undefined;
        const kind = ref.task !== undefined ? 'Checkbox' : ref.releaseId ? 'Approved release'
          : ref.kind === 'activity' ? 'Published activity' : ref.kind === 'canvas' ? 'Canvas' : 'Page';
        return <li key={sourceKey(ref)}>
          <FileText size={16} aria-hidden />
          <div className="min-w-0 flex-1">
            {url ? <Link to={url} state={returnTo?.matches?.includes(s) ? returnTo.state : undefined}>
              {status === 'changed' && 'Open current version · '}{labelOf(s)} <ArrowRight size={14} aria-hidden />
            </Link> : <span className={unavailable ? 'font-medium text-set-warn' : undefined}>
              {unavailable ? 'Source unavailable' : labelOf(s)}
            </span>}
            <div className="flex flex-wrap items-baseline gap-x-3 text-sm">
              <span className={status === 'changed' ? 'font-medium text-set-warn' : 'text-set-dim'}>
                {replaced ? 'Release replaced' : kind + (unavailable ? '' : status === 'changed' ? ' · Source changed' : ' · Current')}
              </span>
              <details>
                <summary>Source IDs</summary>
                <p>Source {ref.id}</p>
                <p>Linked revision {ref.revision}</p>
                {ref.releaseId && <p>Linked release {ref.releaseId}</p>}
                {latest && <p>Current revision {latest.revision}</p>}
                {latest?.releaseId && <p>Current release {latest.releaseId}</p>}
              </details>
            </div>
            {status === 'changed' && <p className="text-sm text-set-warn">
              {ref.task !== undefined ? 'Check the task in My Tasks before linking it again.'
                : 'Check the current version before linking it again.'}
            </p>}
          </div>
        </li>;
      })}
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
function Log({ item, who, target }: { item: Receipt; who: string; target?: React.Ref<HTMLDetailsElement> }) {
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
      <details ref={target}>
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
  blocked,
  close,
  saved,
}: {
  space: string;
  issue: Issue;
  action: Action;
  canvas: boolean;
  blocked?: string;
  close: () => void;
  saved: (r: Receipt) => void;
}) {
  const [text, write] = useState('');
  const [sources, link] = useState<Source[]>([]);
  const { busy, error, send } = useMutation<Receipt>(space);
  // Pin the decision to the version the reviewer opened.
  const [version] = useState(issue.version);
  const unavailable = version !== issue.version ? 'This issue changed. Reopen it before deciding.' : blocked;
  const submit = action === 'submit';
  const label = submit ? 'Submit for review' : action === 'accept' ? 'Accept result' : 'Request changes';
  const commit = async () => {
    if (unavailable) return;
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
        {unavailable && <p role="status">{unavailable}</p>}
        {error && (
          <p role="alert" className="text-set-err">
            {error}
          </p>
        )}
        <footer>
          <button className="set-btn-primary" disabled={busy || !text.trim() || !!unavailable}>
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
  const from = useSourceReturn(space);
  const receipt = useRef<HTMLDetailsElement>(null);
  const list = useOperation<Detail>(space, 'read_issue', { issueId: id, offset });
  const mutation = useMutation<Receipt>(space);
  useRefresh(
    ['set:issue-updated', 'set:remote-page-update', 'set:training-changed', 'set:canvas-updated'],
    list.reload,
  );
  const base = '/app/space/' + space;
  const path = base + '/work/';
  const data = list.data?.issue.id === id ? list.data : undefined;
  const unchecked = list.loading || !!list.error;
  const denied = list.error instanceof ApiError && [401, 402, 403, 404].includes(list.error.status);
  useEffect(() => {
    if (denied || !canEdit) {
      show(undefined);
      decide(undefined);
    }
  }, [denied, canEdit]);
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
        {list.error || list.data ? (
          <p role="alert">
            {denied ? 'This issue is unavailable to this account.'
              : list.error instanceof TypeError && !navigator.onLine ? 'You’re offline. Reconnect to check this issue.'
              : list.error instanceof TypeError ? 'Can’t reach SET. Check your connection to the workspace.'
              : 'Couldn’t open this issue.'}{' '}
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
  const history = data.history.filter(event => event.issueId === id && event.version <= item.version);
  const current = history.find(event => event.version === item.version);
  const returnTo = unchecked ? undefined : issueReturn(from, id, [...data.sources, ...data.evidence]);
  const receiptLink = () => {
    const entry = receipt.current;
    if (!entry) return;
    entry.open = true;
    entry.querySelector('summary')?.focus({ preventScroll: true });
    entry.scrollIntoView({ block: 'start' });
  };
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
  const stale = data.sources.some(s => s.status !== 'current');
  const reviewStale = stale || data.evidence.some(s => s.status !== 'current');
  const hasReviewer = recipients?.people.some((person) => person.id !== user);
  const canSubmit =
    canEdit &&
    !pending &&
    !done &&
    (!item.assignee || (item.assignee.kind === 'person' && item.assignee.id === user));
  const canReview =
    canEdit && pending && !!item.outcome && (!!item.outcome.agentId || item.outcome.userId !== user);
  const blocker = item.blockedBy.length ? 'Resolve the blocking issues first.'
    : canReview && reviewStale ? 'Acceptance requires current sources and evidence.'
    : canSubmit && stale ? 'Update the linked sources before finishing.' : undefined;
  return (
    <div className="set-view issue-detail">
      <div className="work-top">
        {returnTo && <Link className="issue-link" to={returnTo.to} state={returnTo.state}>
          <ArrowLeft size={16} aria-hidden /> {returnTo.label}
        </Link>}
        {goBack}
        {canEdit && !unchecked && !done && !pending && (
          <button className="set-btn" onClick={() => show(data)}>
            <Pencil size={15} /> Edit issue
          </button>
        )}
      </div>
      {list.error && (
        <div className="issue-alert" role="alert">
          {list.error instanceof TypeError && !navigator.onLine ? 'You’re offline.'
            : list.error instanceof TypeError ? 'Can’t reach SET.' : 'Couldn’t refresh this issue.'}
          {' '}Showing the last version you opened. <button onClick={list.reload}>Retry</button>
        </div>
      )}
      {mutation.error && (
        <div className="issue-alert" role="alert">
          {mutation.error} <button onClick={refresh}>Reload</button>
        </div>
      )}
      <div className="issue-layout">
        <header>
          <h1 className="set-display mb-2" tabIndex={-1} ref={from ? focusReaderTarget : undefined}>{item.title}</h1>
          <div className="issue-receipt">
            <span className="issue-version">Version {item.version}</span>
            {unchecked ? list.loading && <span role="status">Checking issue…</span> : current && <>
              <time dateTime={current.createdAt}>{new Date(current.createdAt).toLocaleString()}</time>
              <button type="button" className="issue-link" onClick={receiptLink}>
                <History size={15} aria-hidden />View receipt
              </button>
            </>}
          </div>
        </header>
        <aside>
          <dl>
            <dt>State</dt>
            <dd>
              <StatePicker item={item} disabled={!canEdit || mutation.busy || unchecked} allowDone={!stale} move={move} />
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
          {!!data.sources.length && !unchecked && (
            <section>
              <h2>Sources</h2>
              <Sources items={data.sources} space={space} returnTo={returnTo} />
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
              {!!data.evidence.length && !unchecked && <>
                <h3 className="my-2 font-semibold">Evidence</h3>
                <Sources items={data.evidence} space={space} returnTo={returnTo} />
              </>}
              {item.outcome.reason && (
                <p className="whitespace-pre-wrap">
                  <strong>Decision</strong> · {item.outcome.reason}
                </p>
              )}
              {canReview ? (
                <div className="work-top">
                  <button
                    className="set-btn-primary"
                    disabled={unchecked || !!blocker}
                    onClick={() => decide('accept')}
                  >
                    <Check size={16} /> Accept result
                  </button>
                  <button className="set-btn" disabled={unchecked} onClick={() => decide('reject')}>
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
              disabled={mutation.busy || unchecked || !!blocker}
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
          {!unchecked && (canReview || canSubmit) && blocker && <p className="text-sm text-set-warn">{blocker}</p>}
          <section className="issue-discussion">
            <h2>Discussion and history</h2>
            {canEdit && !list.error && <Comment space={space} user={user} issueId={id} saved={refresh} />}
            <ol>
              {history.map((item) => (
                <Log key={item.eventId} item={item} target={item === current ? receipt : undefined}
                  who={who(item.userId, item.agentId)} />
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
      {edit && canEdit && !pending && !done && !list.error &&
        <IssueForm {...props} original={edit} close={() => show(undefined)} saved={refresh} />}
      {review && (review === 'submit' ? canSubmit : canReview) && (
        <Review
          space={space}
          issue={item}
          action={review}
          blocked={list.error ? 'Close this review and retry the issue.' : list.loading ? 'Checking issue…'
            : review === 'reject' ? undefined : blocker}
          canvas={canvas}
          close={() => decide(undefined)}
          saved={refresh}
        />
      )}
    </div>
  );
}
