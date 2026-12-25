import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useApiResource } from '../lib/useApiResource';
import { api } from '../lib/api';
import { confirmDialog } from './Confirm';
import { ChevronDown, Inbox, RefreshCw, Slack } from 'lucide-react';

type Work = {
  id: string;
  summary: string;
  version: number;
  kind: string;
  state: string;
  due_at: string;
  overdue: boolean;
  detail?: unknown;
};
type Binding = { team: string; member: string; channel: string };

export function AgentOperations({ spaceId }: { spaceId: string }) {
  const [items, set] = useState<Work[]>([]),
    [current, select] = useState<Work>(),
    [error, report] = useState(''),
    [busy, lock] = useState(false);
  const [offset, page] = useState(0);
  async function run(fn: () => Promise<void>) {
    if (busy) return;
    lock(true);
    report('');
    try {
      await fn();
    } catch {
      report('Could not complete this request. Refresh to check the latest version and your access.');
    } finally {
      lock(false);
    }
  }
  const call = async (name: string, args: object) =>
    (await api.post('/v1/spaces/' + spaceId + '/tools/' + name, { arguments: args })).result;
  async function load(n: number) {
    const data = await call('get_agent_inbox', { offset: n });
    set(data.items);
    page(n);
    select(undefined);
  }
  useEffect(() => {
    void run(() => load(0));
  }, [spaceId]);
  const decide = (work: Work, decision: 'approve' | 'reject') =>
    run(async () => {
      if (
        !(await confirmDialog({
          title: decision === 'approve' ? 'Apply this exact change?' : 'Reject this request?',
          body: work.summary,
          confirmLabel: decision === 'approve' ? 'Approve and apply' : 'Reject',
        }))
      )
        return;
      const result = await call('decide_approval', { id: work.id, version: work.version, decision });
      await load(offset);
      report(
        result.state === 'failed'
          ? 'The change failed. Check the latest revision before creating a new request.'
          : 'Request ' + result.state + '.',
      );
    });
  return (
    <>
      <section className="set-card mb-4 p-4">
        <div className="flex items-center gap-2">
          <Inbox size={17} />
          <h3 className="font-semibold flex-1">Agent inbox</h3>
          <button type="button" className="set-btn" disabled={busy} onClick={() => run(() => load(offset))}>
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
        {!busy && !items.length && !error && (
          <p className="mt-2 text-sm text-set-dim">No pending handoffs or decisions.</p>
        )}
        {items.map((w) => (
          <div className="mt-3 border-t border-set-border pt-2" key={w.id}>
            <button
              type="button"
              className="flex w-full items-center gap-3 py-2 text-left"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  if (current?.id === w.id) {
                    select(undefined);
                    return;
                  }
                  select((await call('get_handoff_history', { id: w.id })).work);
                })
              }
            >
              <span className="min-w-0 flex-1 break-words">
                {w.summary}
                <span className="block text-xs text-set-dim">
                  {w.kind} · {w.state} · Due {new Date(w.due_at).toLocaleString()}
                </span>
              </span>
              <ChevronDown size={16} />
            </button>
            {current?.id === w.id && (
              <>
                <pre
                  className="my-3 max-h-80 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-black/10 p-3 text-xs"
                  dir="ltr"
                >
                  {JSON.stringify(current.detail, null, 2)}
                </pre>
                {current.kind === 'approval' && current.state === 'pending' && (
                  <div className="flex flex-wrap gap-2">
                    <button
                      className="set-btn-primary"
                      disabled={busy}
                      onClick={() => decide(current, 'approve')}
                    >
                      Approve and apply
                    </button>
                    <button className="set-btn" disabled={busy} onClick={() => decide(current, 'reject')}>
                      Reject
                    </button>
                  </div>
                )}
                {current.kind === 'handoff' && (
                  <form
                    className="flex flex-wrap gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const form = new FormData(e.currentTarget);
                      void run(async () => {
                        await call(form.get('action') + '_handoff', {
                          id: current.id,
                          version: current.version,
                          note: form.get('note'),
                        });
                        await load(offset);
                      });
                    }}
                  >
                    <input
                      className="set-input min-w-0 flex-1"
                      name="note"
                      required
                      maxLength={2000}
                      placeholder="Note for the handoff"
                      aria-label="Handoff note"
                    />
                    <select className="set-input" name="action" aria-label="Handoff action">
                      {(current.state === 'pending'
                        ? ['accept', 'decline', 'cancel']
                        : ['update', 'complete', 'cancel']
                      ).map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </select>
                    <button disabled={busy} className="set-btn">
                      Save
                    </button>
                  </form>
                )}
              </>
            )}
          </div>
        ))}
        {offset > 0 && (
          <button className="set-btn mt-2" disabled={busy} onClick={() => run(() => load(offset - 50))}>
            Previous
          </button>
        )}
        {items.length === 50 && (
          <button className="set-btn mt-2" disabled={busy} onClick={() => run(() => load(offset + 50))}>
            Next
          </button>
        )}
        <p role="status" className="text-sm">
          {error}
        </p>
      </section>
    </>
  );
}
export function SlackSetup({ spaceId, owner }: { spaceId: string; owner: boolean }) {
  const path = '/spaces/' + spaceId + '/hermes';
  const { data, error, reload, update } = useApiResource<{ binding: Binding | null }>(path);
  const linked = data ? data.binding ?? null : undefined;
  const { hash } = useLocation();
  const panel = useRef<HTMLDetailsElement>(null);
  const [message, status] = useState(''),
    [busy, lock] = useState(false),
    [secret, show] = useState('');
  useEffect(() => {
    if (hash !== '#slack' || !panel.current) return;
    panel.current.open = true;
    panel.current.querySelector('summary')?.focus({ preventScroll: true });
    panel.current.scrollIntoView({ block: 'start' });
  }, [hash]);
  async function sendWorkspace() {
    if (busy || !linked?.channel.startsWith('D')) return;
    if (!(await confirmDialog({
      title: 'Open SET in your Hermes DM?',
      body: 'For eight hours, the connected gateway can load workspace content and submit actions as you. Slack can retain messages. Use a private, trusted gateway and DM.',
      confirmLabel: 'Send workspace card',
    }))) return;
    lock(true);
    try {
      await api.post(path + '/workspace', {});
      status('Card queued. If you already have one, it will update in place.');
    } catch {
      status('Check your Slack connection, permissions and the current delivery before retrying.');
    } finally {
      lock(false);
    }
  }
  async function save(data?: Binding) {
    if (busy) return;
    if (
      linked &&
      !(await confirmDialog({
        title: data ? 'Replace this connection?' : 'Disconnect Hermes?',
        body: 'The previous key will stop working and queued Slack cards will be removed.',
        confirmLabel: data ? 'Replace' : 'Disconnect',
        danger: true,
      }))
    )
      return;
    lock(true);
    status('');
    show('');
    try {
      if (!data) {
        await api.del(path);
        update(() => ({ binding: null }));
        status('Hermes disconnected.');
        return;
      }
      const result = await api.post(path, data);
      update(() => ({ binding: data }));
      show(
        [
          'SET_ORIGIN=' + window.location.origin,
          'SET_BINDING=' + result.binding,
          'SET_CONNECTOR_KEY=' + result.secret,
          'SET_SLACK_TEAM=' + data.team,
          'SET_SLACK_MEMBER=' + data.member,
          'SET_SLACK_CHANNEL=' + data.channel,
        ].join('\n'),
      );
    } catch {
      status(data ? 'Couldn’t save the connection. Check the Slack IDs and try again.'
        : 'Couldn’t confirm the disconnect. Reload to check your connection.');
    } finally {
      lock(false);
    }
  }
  return (
    <details
      ref={panel}
      className="set-card mb-4 scroll-mt-4 p-4"
      onToggle={(e) => {
        if (!e.currentTarget.open) show('');
      }}
    >
      <summary className="cursor-pointer font-semibold">
        <Slack className="inline mr-2" size={16} />
        Hermes on Slack {linked ? '· ' + linked.channel : ''}
      </summary>
      <p className="mt-2 text-sm text-set-dim">
        Use your own Slack member ID and a private bot DM with the latest Hermes plugin.
        {owner && ' Shared channels only receive summaries. Everyone in the channel can read them.'}
      </p>
      {error ? <p className="mt-3 text-sm" role="alert">
        Couldn’t load the Slack connection.{' '}
        <button className="set-btn min-h-11" onClick={reload}>Try again</button>
      </p> : !data && <p role="status" className="mt-3 text-sm">Checking Slack connection…</p>}
      {linked !== undefined && (
        <form
          key={linked?.channel || 'new'}
          className="mt-3 grid gap-3 sm:grid-cols-3"
          onSubmit={(e) => {
            e.preventDefault();
            void save(Object.fromEntries(new FormData(e.currentTarget)) as Binding);
          }}
        >
          {(['team', 'member', 'channel'] as const).map((key, i) => (
            <label key={key} className="text-sm">
              {['Workspace ID', 'Your member ID', owner ? 'DM or channel ID' : 'Bot DM ID'][i]}
              <input
                name={key}
                required
                autoComplete="off"
                defaultValue={linked?.[key]}
                className="set-input mt-1 w-full"
                placeholder={['T…', 'U…', 'D…'][i]}
                pattern={['T[A-Z0-9]{5,30}', '[UW][A-Z0-9]{5,30}', owner ? '[DCG][A-Z0-9]{5,30}' : 'D[A-Z0-9]{5,30}'][i]}
              />
            </label>
          ))}
          <div className="sm:col-span-3 flex flex-wrap gap-2">
            <button disabled={busy} className="set-btn">
              {linked ? 'Rotate connector key' : 'Create connector key'}
            </button>
            {linked && (
              <button type="button" disabled={busy} className="set-btn" onClick={() => save()}>
                Disconnect
              </button>
            )}
          </div>
        </form>
      )}
      {linked?.channel.startsWith('D') && (
        <button type="button" className="set-btn mt-3" disabled={busy} onClick={sendWorkspace}>
          Send workspace card to my DM
        </button>
      )}
      {secret && (
        <div className="mt-3 space-y-2">
          <p className="text-sm">
            Save these settings in your private Hermes gateway environment. The key appears once. Never paste it into chat.
          </p>
          <textarea
            className="set-input w-full font-mono text-xs"
            readOnly
            rows={6}
            value={secret}
            onFocus={(e) => e.target.select()}
            aria-label="Private Hermes settings"
          />
          <button type="button" className="set-btn" onClick={() => show('')}>
            Hide key
          </button>
        </div>
      )}
      <p role="status" className="text-sm">
        {message}
      </p>
    </details>
  );
}
