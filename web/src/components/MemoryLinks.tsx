import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowLeftRight, Download, X } from 'lucide-react';
import { api } from '../lib/api';
import { uuid } from '../lib/utils';
import { chooseFolder, forgetFolder, grantFolder, hasFolder, pairFolder } from '../lib/memoryFolder';
import { useApp } from '../stores/app';
import { confirmDialog } from './Confirm';
import { CloudButtons, type CloudOptions } from './MemoryCloud';

const providers = { obsidian: 'Obsidian', notion: 'Notion', miyo: 'Miyo', markdown: 'Markdown folder' };
type Provider = keyof typeof providers;
const methods = {
  relay: 'Miyo Relay',
  dropbox: 'Dropbox',
  obsidian: 'Obsidian plugin',
  extension: 'Chrome or Edge extension',
  browser: 'Open SET tab',
  windows: 'Windows app',
  notion: 'Notion server sync',
};
type Method = keyof typeof methods;
type Addon = 'obsidian' | 'extension';
type Grant = { userId: string; permission: 'none' | 'read' | 'edit' };
type Connection = {
  id: string;
  creator: string;
  name: string;
  provider: Provider;
  mode: Method;
  mine: boolean;
  manage: boolean;
  managed: boolean;
  agents: boolean;
  audience: string;
  grants: Grant[] | null;
  checkedAt: string | null;
  syncedAt: string | null;
  count: number;
  failed: boolean;
  issues: { title?: string; reason: 'missing' | 'conflict' | 'error' }[];
};
type Props = { spaceId: string; canEdit: boolean; inline?: boolean };
const problem = (e: unknown) => (e instanceof Error ? e.message : 'Try again.');
const action = 'set-btn inline-flex items-center gap-2 min-h-11';
const primary = 'set-btn-primary min-h-11';

export default function MemoryLinks(props: Props) {
  const [params, setParams] = useSearchParams();
  const id = params.get('memory');
  const user = useApp((s) => s.user);
  const [open, setOpen] = useState(params.get('showMemory') === '1');
  const close = () => {
    setOpen(false);
    if (id || params.has('showMemory')) {
      params.delete('memory');
      params.delete('showMemory');
      setParams(params, { replace: true });
    }
  };
  const room = user && (
    <SyncedNotes key={user.id + props.spaceId + (id ?? '')} {...props} account={user.id} initial={id} close={close} />
  );
  if (props.inline) return room;
  return (
    <>
      <button className={action} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <ArrowLeftRight size={16} aria-hidden />
        Synced notes
      </button>
      {(open || id) && createPortal(room, document.body)}
    </>
  );
}

export function SyncedNotes({
  spaceId,
  canEdit,
  account,
  inline,
  initial,
  close,
}: Props & { account: string; initial: string | null; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [links, setLinks] = useState<Connection[]>([]);
  const heading = useRef<HTMLHeadingElement>(null);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [feedback, setFeedback] = useState<{ id: string; message: string; failed?: boolean }>();
  const [cloud, setCloud] = useState<CloudOptions>();
  const [mode, setMode] = useState<'list' | 'add' | 'access' | 'notes' | 'pair' | 'note'>(
    initial ? 'note' : 'list',
  );
  const [linkId, select] = useState('');
  const [note, setNote] = useState(initial);
  const [pairing, setPairing] = useState('');
  const [method, setMethod] = useState<Method>('obsidian');
  const [saving, setSaving] = useState('');
  const [issue, error] = useState('');
  const [tick, bump] = useState(0);
  const url = '/spaces/' + spaceId + '/memory-links';
  const current = links.find((l) => l.id === linkId);
  function back() {
    if (inline && initial) close();
    setMode('list');
    error('');
    setPairing('');
    bump((n) => n + 1);
  }
  function paired(id: string, method: Method, key?: string) {
    back();
    if (key) {
      select(id);
      setPairing(location.origin + ' ' + key);
      setMethod(method);
      setMode('pair');
    }
  }
  async function local() {
    if (!chooseFolder || saving) return;
    setSaving('local');
    error('');
    try {
      const dir = await chooseFolder({ mode: 'readwrite' });
      const { id } = await api.post(url, {
        name: dir.name.trim().slice(0, 100) || 'Local notes',
        provider: 'markdown',
        mode: 'browser',
      });
      try {
        await pairFolder(dir, id, account, spaceId);
      } catch {
        await api.del(url + '/' + id);
        throw Error('Allow site storage so SET can remember this folder.');
      }
      back();
    } catch (e) {
      if ((e as Error).name !== 'AbortError') error(problem(e));
    } finally {
      setSaving('');
    }
  }
  async function replace(link: Connection, next: Addon) {
    if (
      !(await confirmDialog({
        title: 'Pair with the ' + methods[next] + '?',
        body: 'This stops the previous connection. Choose the same folder when pairing. All existing notes and access settings stay in place, including permission to edit your files.',
        confirmLabel: 'Replace pairing',
      }))
    )
      return;
    setSaving(link.id);
    try {
      const result = await api.post(url + '/' + link.id + '/pair', { mode: next });
      setLinks((rows) =>
        rows.map((row) => (row.id === link.id ? { ...row, checkedAt: null, syncedAt: null, issues: [], mode: next } : row)),
      );
      await forgetFolder(link.id).catch(() => {});
      paired(link.id, next, result.key);
    } catch (e) {
      error(problem(e));
    } finally {
      setSaving('');
    }
  }
  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    el.showModal();
    return () => el.close();
  }, [inline]);
  const priorMode = useRef(mode);
  useEffect(() => {
    dialog.current?.scrollTo(0, 0);
    if (priorMode.current !== mode) {
      priorMode.current = mode;
      heading.current?.focus({ preventScroll: true });
      if (inline) heading.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [inline, mode]);
  useEffect(() => {
    const controller = new AbortController();
    if (saving) return;
    const load = () =>
      api
        .get<{ links: Connection[]; cloud?: CloudOptions }>(url, controller.signal)
        .then((result) => {
          if (!controller.signal.aborted) {
            setLinks(result.links ?? []);
            setCloud(result.cloud);
            setLoadState('ready');
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) setLoadState('failed');
        });
    void load();
    const interval = setInterval(() => { if (!document.hidden) void load(); }, 8000);
    return () => {
      controller.abort();
      clearInterval(interval);
    };
  }, [url, tick, saving]);
  async function change(link: Connection, patch?: Pick<Connection, 'agents'> | Pick<Connection, 'managed'>) {
    if (saving) return;
    setFeedback(undefined);
    try {
      if (patch) {
        setSaving(link.id);
        await api.patch(url + '/' + link.id, patch);
        setLinks((rows) => rows.map((l) => (l.id === link.id ? { ...l, ...patch } : l)));
        const message = 'agents' in patch
          ? (patch.agents ? 'Agent recall on.' : 'Agent recall off.')
          : (patch.managed ? 'Owners can now manage access.' : 'All shares removed.');
        setFeedback({ id: link.id, message });
        return;
      } else {
        if (
          !(await confirmDialog({
            title: 'Disconnect ' + link.name + '?',
            body: 'This removes the synced copies from SET, including any changes still waiting to sync. The source stays intact.',
            confirmLabel: 'Disconnect',
            danger: true,
          }))
        )
          return;
        setSaving(link.id);
        await api.del(url + '/' + link.id);
        await forgetFolder(link.id);
      }
      back();
    } catch (e) {
      setFeedback({ id: link.id, failed: true, message: problem(e) });
    } finally {
      setSaving('');
    }
  }
  const content = (
    <>
      <div className="mb-4 flex items-center justify-between gap-3">
        {mode !== 'list' && (
          <button className={action} aria-label="All connections" onClick={back}>
            <ArrowLeft size={17} />
          </button>
        )}
        <h2 id="memory-heading" ref={heading} tabIndex={-1}
          className={inline ? 'mr-auto text-lg font-semibold' : 'set-display mr-auto text-2xl'}>
          {mode === 'list' ? 'Synced notes'
            : { add: 'Connect a source', pair: 'Pair a device', notes: 'Notes', note: 'Note', access: 'Manage access' }[mode]}
        </h2>
        {!inline && <button className="set-btn-ghost min-h-11" aria-label="Close" onClick={close}>
          <X size={18} />
        </button>}
      </div>
      {loadState === 'failed' && (
        <div role="alert" className="mb-3 flex flex-wrap items-center gap-x-3">
          Couldn’t refresh sources.
          <button className={action} onClick={() => { setLoadState('loading'); bump(n => n + 1); }}>Retry</button>
        </div>
      )}
      {issue && (
        <p role="alert" className="mb-3 text-set-err">
          {issue}
        </p>
      )}
      {mode === 'list' && (
        <>
          {loadState === 'loading' && <p role="status" className="mb-3 text-set-dim">Loading sources…</p>}
          {canEdit ? <p className="mb-4 text-set-dim">New sources are private. Edits sync both ways.</p>
            : loadState === 'ready' && !links.length && <p className="text-set-dim">No notes shared with you yet.</p>}
          {canEdit && cloud && <CloudButtons cloud={cloud} space={spaceId} />}
          {canEdit && chooseFolder && (
            <div className="mb-4">
              <p className="mb-2 text-set-dim">
                While SET is open, edits update Markdown files in this folder and its subfolders.
              </p>
              <button className={action} disabled={!!saving} onClick={local}>
                Choose local folder
              </button>
            </div>
          )}
          {canEdit && (
            <div className="flex flex-wrap items-center gap-2">
              <button className={primary} onClick={() => setMode('add')}>
                Connect a source
              </button>
              <span className="text-set-dim">Obsidian, Notion, Miyo or Markdown</span>
            </div>
          )}
          <ul className="mt-4 divide-y divide-set-border">
            {links.map((l) => (
              <li className="space-y-2 py-4" key={l.id} aria-label={l.name}>
                <p className="break-words text-lg font-semibold">{l.name}</p>
                <p className="text-set-dim">
                  {l.mode === 'relay' || l.mode === 'dropbox'
                    ? methods[l.mode]
                    : providers[l.provider] + ' · ' + methods[l.mode]}{' '}
                  · {l.managed ? 'Managed by owners' : 'Private'} · {l.count} {l.count===1?'note':'notes'}
                </p>
                <p>{l.syncedAt ? 'Last successful sync ' + new Date(l.syncedAt).toLocaleString() : 'No successful sync yet'}</p>
                {l.failed && <p role="status">Connection failed. Check source access.</p>}
                {l.checkedAt && l.checkedAt!==l.syncedAt && <p className="text-set-dim">Last checked {new Date(l.checkedAt).toLocaleString()}</p>}
                {!!l.issues.length && (
                  <details>
                    <summary className="cursor-pointer text-set-accent">
                      Review {l.issues.length} {l.issues.length===1?'issue':'issues'} · {l.issues.filter(i=>i.reason==='conflict').length} conflicts
                    </summary>
                    <p>
                      For conflicts, save matching text in both copies to resume. Restore missing originals at
                      the same location.
                    </p>
                    {l.issues.map((i, j) => (
                      <p key={j}>
                        {i.title || 'Source note'} · {i.reason}
                      </p>
                    ))}
                  </details>
                )}
                {l.mine && canEdit ? (
                  <label className="flex min-h-11 cursor-pointer items-start gap-3 py-2">
                    <input type="checkbox" className="mt-1" checked={l.agents} disabled={!!saving}
                      aria-label={'Agent recall for ' + l.name} aria-describedby={'recall-' + l.id}
                      onChange={e => change(l, { agents: e.target.checked })} />
                    <span>
                      <span className="block font-semibold">Agent recall</span>
                      <span id={'recall-' + l.id} className="text-set-dim">
                        Allow agents to retrieve excerpts for people with access. Turning this off stops future requests only.
                      </span>
                    </span>
                  </label>
                ) : <p className="text-set-dim">Agent recall {l.agents ? 'on' : 'off'}</p>}
                {saving === l.id && <p role="status">Saving…</p>}
                {feedback?.id === l.id && <p role={feedback.failed ? 'alert' : 'status'}>{feedback.message}</p>}
                <div className="flex flex-wrap gap-2">
                  <button
                    className={action}
                    onClick={() => {
                      select(l.id);
                      setMode('notes');
                    }}
                  >
                    Open notes
                  </button>
                  {l.manage && (
                    <button
                      className={action}
                      onClick={() => {
                        select(l.id);
                        setMode('access');
                      }}
                    >
                      Manage access
                    </button>
                  )}
                  {l.mine && l.mode === 'browser' && hasFolder(l.id) && (
                    <button
                      className={action}
                      onClick={() => grantFolder(l.id)?.catch((e) => error(problem(e)))}
                    >
                      Renew folder access
                    </button>
                  )}
                </div>
                {l.mine && (
                  <details>
                    <summary className="cursor-pointer py-2">Privacy and connection</summary>
                    <label className="flex items-start gap-2 py-2">
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={l.managed}
                        disabled={!!saving || !canEdit}
                        onChange={(e) => change(l, { managed: e.target.checked })}
                      />
                      Let workspace owners read these notes and grant others access, including permission to
                      edit my originals. Turning this off removes all shares.
                    </label>
                    {canEdit && l.mode !== 'notion' && cloud && (
                      <CloudButtons cloud={cloud} space={spaceId} link={l.id} />
                    )}
                    {canEdit && l.mode !== 'notion' && (
                      <div className="my-2 flex flex-wrap gap-2">
                        {(['obsidian', 'extension'] as const).map((next) => (
                          <button
                            key={next}
                            className={action}
                            disabled={!!saving}
                            onClick={() => replace(l, next)}
                          >
                            {l.mode === next ? 'Pair again' : 'Use ' + methods[next]}
                          </button>
                        ))}
                      </div>
                    )}
                    <button
                      className="set-btn-ghost min-h-11 text-set-err"
                      disabled={!!saving}
                      onClick={() => change(l)}
                    >
                      Disconnect
                    </button>
                  </details>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {mode === 'add' && canEdit && <Connect url={url} account={account} space={spaceId} done={paired} />}
      {mode === 'pair' && current?.checkedAt && current.mode === method ? (
        <div className="space-y-4" role="status">
          <p>
            {current.name} connected. {current.count} notes. You can close SET.
          </p>
          <button className={primary} onClick={back}>
            View connections
          </button>
        </div>
      ) : (
        mode === 'pair' && (
          <div className="space-y-4">
            {method === 'extension' || method === 'obsidian' ? (
              <Setup method={method} error={error} />
            ) : (
              <>
                <p>
                  Open SET Memory once on the Windows PC with your folder. Choose the folder and allow startup
                  at sign-in to keep syncing when SET is closed.
                </p>
                <a className={action} href="/SET-Memory.exe" download>
                  <Download size={16} /> Download SET Memory
                </a>
              </>
            )}
            <p>
              Paste this private code only into{' '}
              {method === 'windows' ? 'SET Memory' : 'the SET Memory add-on'} for {location.host}. It grants
              access to this connection.
            </p>
            <button
              className={primary}
              onClick={async (e) => {
                const el = e.currentTarget;
                try {
                  await navigator.clipboard.writeText(pairing);
                  el.textContent = 'Copied';
                } catch {
                  error('Select the code below to copy it.');
                }
              }}
            >
              Copy pairing code
            </button>
            <details>
              <summary>Show code</summary>
              <input
                className="set-input"
                aria-label="Pairing code"
                readOnly
                value={pairing}
                onFocus={(e) => e.currentTarget.select()}
              />
            </details>
          </div>
        )
      )}
      {mode === 'access' && current?.manage && <Access link={current} space={spaceId} done={back} />}
      {mode === 'notes' && current && (
        <Notes
          link={current}
          url={url}
          open={(id) => {
            setNote(id);
            setMode('note');
          }}
        />
      )}
      {mode === 'note' && note && (
        <Note url={'/spaces/' + spaceId + '/memory-notes/' + encodeURIComponent(note)} />
      )}
    </>
  );
  if (inline) return <section aria-labelledby="memory-heading" className="min-w-0 text-sm leading-relaxed">{content}</section>;
  return (
    <dialog
      ref={dialog}
      aria-labelledby="memory-heading"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      className="set-card m-auto max-h-[90dvh] w-[min(40rem,calc(100%-1.5rem))] overflow-y-auto overscroll-contain p-5 text-left text-sm leading-relaxed text-set-text backdrop:bg-black/60 sm:p-7"
    >
      {content}
    </dialog>
  );
}

function Setup({ method, error }: { method: Addon; error: (msg: string) => void }) {
  const plugin = method === 'obsidian';
  return (
    <>
      <h3 className="font-semibold">{methods[method]} · Mac and Windows</h3>
      <button
        className={action}
        onClick={async () => {
          try {
            const { downloadAddon } = await import('../lib/memoryDownload');
            await downloadAddon(method);
          } catch (e) {
            error(problem(e));
          }
        }}
      >
        <Download size={16} /> Download {plugin ? 'plugin' : 'extension'}
      </button>
      <ol className="list-decimal space-y-2 pl-5">
        {plugin ? (
          <>
            <li>
              Unzip and put the <strong>set-memory</strong> folder in your vault’s{' '}
              <strong>.obsidian/plugins</strong> folder. On Mac, press ⌘ Shift . in Finder to show hidden
              folders.
            </li>
            <li>Restart Obsidian. Under Settings → Community plugins, enable SET Memory.</li>
            <li>
              In SET Memory settings, choose a folder, paste your code and select{' '}
              <strong>Connect and sync</strong>. Sync resumes whenever you open the vault.
            </li>
          </>
        ) : (
          <>
            <li>Unzip the download and keep the folder on this computer.</li>
            <li>
              Open <strong>chrome://extensions</strong> or <strong>edge://extensions</strong>. Turn on
              Developer mode and choose <strong>Load unpacked</strong>. Select the folder containing
              manifest.json.
            </li>
            <li>
              In SET Memory, paste the code and choose your folder. Allow access on every visit if offered.
              Sync runs while the browser is running.
            </li>
          </>
        )}
      </ol>
    </>
  );
}

function Connect({
  space,
  account,
  url,
  done,
}: {
  space: string;
  account: string;
  url: string;
  done: (id: string, mode: Method, key?: string) => void;
}) {
  const [provider, setProvider] = useState<Provider>('obsidian');
  const [name, setName] = useState('');
  const [mode, setMode] = useState<Method>('obsidian');
  const [busy, setBusy] = useState(false);
  const [issue, error] = useState('');
  const notion = provider === 'notion';
  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        error('');
        const form = new FormData(e.currentTarget);
        try {
          const ids = notion
            ? String(form.get('pages'))
                .trim()
                .split(/[\s,]+/)
                .map((s) => {
                  const id = s
                    .split(/[?#]/)[0]
                    .replace(/\/$/, '')
                    .replaceAll('-', '')
                    .match(/[0-9a-f]{32}$/i);
                  if (!id) throw Error('Enter a Notion page link or page ID.');
                  return id[0].toLowerCase();
                })
            : [];
          const dir = !notion && mode === 'browser' ? await chooseFolder!({ mode: 'readwrite' }) : undefined;
          const result = await api.post(url, {
            name,
            provider,
            mode: notion ? 'notion' : mode,
            notion: notion ? { ids, token: String(form.get('token')) } : undefined,
          });
          if (dir) {
            try {
              await pairFolder(dir, result.id, account, space);
            } catch {
              await api.del(url + '/' + result.id);
              throw Error('Allow site storage so SET can remember your folder.');
            }
          }
          done(result.id, notion ? 'notion' : mode, result.key);
        } catch (e) {
          if ((e as Error).name !== 'AbortError') error(problem(e));
        } finally {
          setBusy(false);
        }
      }}
    >
      <label className="block">
        Source
        <select
          className="set-input mt-1 min-h-11"
          value={provider}
          onChange={(e) => {
            setProvider(e.target.value as Provider);
            setMode(e.target.value === 'obsidian' ? 'obsidian' : 'extension');
          }}
        >
          {Object.entries(providers).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        Connection name
        <input
          className="set-input mt-1 min-h-11"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={100}
          required
          placeholder="Field notes"
        />
      </label>
      {notion ? (
        <>
          <label className="block">
            Notion page links or IDs
            <textarea className="set-input mt-1" name="pages" required placeholder="One per line, up to 30" />
          </label>
          <label className="block">
            Notion integration secret
            <input className="set-input mt-1" name="token" type="password" required autoComplete="off" />
          </label>
          <p>
            Give the integration read and update access to each text page. SET encrypts the secret and syncs in the background.
          </p>
        </>
      ) : (
        <>
          <label className="block">
            Sync method
            <select
              className="set-input mt-1 min-h-11"
              value={mode}
              onChange={(e) => setMode(e.target.value as Method)}
            >
              <option value="obsidian">Obsidian plugin · Mac and Windows</option>
              <option value="extension">Chrome or Edge extension · Mac and Windows</option>
              {chooseFolder && <option value="browser">This browser · While SET is open</option>}
              <option value="windows">Windows app · Run at sign-in</option>
            </select>
          </label>
          <p>
            Use a dedicated folder. SET syncs all current and future Markdown files, including subfolders.
            Edits change the originals.
          </p>
          {mode === 'obsidian' ? (
            <p>
              Enable the plugin in Obsidian. Sync runs while the vault is open.
              {provider === 'miyo' && ' Choose a folder inside the vault.'}
            </p>
          ) : mode === 'extension' ? (
            <p>
              Load the extension in Developer mode. Sync runs while Chrome or Edge is open.
              {provider === 'miyo' && ' Choose the folder where Miyo saves Markdown.'}
            </p>
          ) : mode === 'browser' ? (
            <p>
              Allow access on every visit if prompted. Sync resumes when you reopen SET.
            </p>
          ) : (
            <p>
              Install SET Memory on Windows for background sync.
            </p>
          )}
        </>
      )}
      {issue && (
        <p role="alert" className="text-set-err">
          {issue}
        </p>
      )}
      <button className={primary} disabled={busy || !name.trim()}>
        {busy ? 'Connecting…' : notion ? 'Connect Notion' : mode === 'browser' ? 'Choose folder' : 'Set up ' + methods[mode]}
      </button>
    </form>
  );
}

function Access({ space, link, done }: { space: string; link: Connection; done: () => void }) {
  const [members, setMembers] = useState<{ id: string; name: string; role: string }[]>([]);
  const [audience, setAudience] = useState(link.audience);
  const [grants, setGrants] = useState(link.grants ?? []);
  const [issue, error] = useState('');
  useEffect(() => {
    api
      .get('/spaces/' + space + '/members')
      .then((r) => setMembers(r.members))
      .catch((e) => error(problem(e)));
  }, [space]);
  return (
    <div className="space-y-3">
      <h3 className="font-semibold">{link.name}</h3>
      <p>
        Owners and the source account always have access. Viewers can only read. Edit access changes the
        original notes.
      </p>
      <label className="block">
        Read access
        <select className="set-input mt-1" value={audience} onChange={(e) => setAudience(e.target.value)}>
          <option value="owners">Owners and selected people</option>
          <option value="editors">Owners and editors</option>
          <option value="members">All workspace members</option>
        </select>
      </label>
      {members
        .filter((m) => m.id !== link.creator)
        .map((m) => (
          <label className="flex items-center justify-between gap-2" key={m.id}>
            <span className="min-w-0 break-words">
              {m.name} · {m.role}
            </span>
            <select
              className="set-input max-w-36"
              value={grants.find((g) => g.userId === m.id)?.permission ?? ''}
              onChange={(e) =>
                setGrants([
                  ...grants.filter((g) => g.userId !== m.id),
                  ...(e.target.value
                    ? [{ userId: m.id, permission: e.target.value as Grant['permission'] }]
                    : []),
                ])
              }
            >
              <option value="">Use role</option>
              {m.role !== 'owner' && <option value="none">No access</option>}
              <option value="read">Read</option>
              {m.role !== 'viewer' && <option value="edit">Edit</option>}
            </select>
          </label>
        ))}
      {issue && <p role="alert">{issue}</p>}
      <button
        className={primary}
        onClick={() =>
          api
            .put('/spaces/' + space + '/memory-links/' + link.id + '/access', { audience, grants })
            .then(done)
            .catch((e) => error(problem(e)))
        }
      >
        Save access
      </button>
    </div>
  );
}

function Notes({ link, url, open }: { link: Connection; url: string; open: (id: string) => void }) {
  const [notes, setNotes] = useState<{ id: string; title: string }[]>([]);
  const [query, search] = useState('');
  const [issue, error] = useState('');
  useEffect(() => {
    api
      .get(url + '/' + link.id + '/notes')
      .then((r) => setNotes(r.notes))
      .catch((e) => error(problem(e)));
  }, [url, link.id, link.checkedAt]);
  return (
    <>
      <h3 className="mb-3 text-lg">{link.name}</h3>
      <input
        aria-label="Search notes"
        placeholder="Search note titles"
        className="set-input"
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      {!notes.length && <p className="mt-2">{issue || 'No notes synced yet.'}</p>}
      {notes
        .filter((n) => n.title.toLowerCase().includes(query.toLowerCase()))
        .map((n) => (
          <button
            className="block min-h-11 w-full break-words border-b border-set-border text-left hover:text-set-accent"
            key={n.id}
            onClick={() => open(n.id)}
          >
            {n.title}
          </button>
        ))}
    </>
  );
}

function Note({ url }: { url: string }) {
  type Version = { id: string; created_at: string; source: string; current: boolean; markdown?: string };
  const [versions, setVersions] = useState<Version[]>([]);
  const [preview, setPreview] = useState<Version>();
  const [more, setMore] = useState(false);
  const [requestId, setKey] = useState(uuid);
  const [note, setNote] = useState<{
    title: string;
    markdown: string;
    editable: boolean;
    revision: string;
    history_id: string;
  }>();
  const [text, edit] = useState('');
  const [message, notify] = useState('');
  async function loadVersions(offset = 0) {
    try {
      const result = await api.get(url + '/revisions?offset=' + offset);
      setVersions(previous => offset ? [...previous, ...result.versions] : result.versions);
      setMore(result.versions.length === 50);
    } catch (error) { notify(problem(error)); }
  }
  useEffect(() => {
    api
      .get(url)
      .then((n) => {
        setNote(n);
        edit(n.markdown);
      })
      .catch((e) => notify(problem(e)));
  }, [url]);
  return (
    <div className="space-y-3">
      {note && (
        <>
          <h3 className="break-words text-lg font-semibold">{note.title}</h3>
          <textarea
            className="set-input h-[44dvh] resize-y"
            aria-label="Markdown"
            value={text}
            readOnly={!note.editable}
            onChange={(e) => {
              setKey(uuid());
              edit(e.target.value);
              notify('');
            }}
          />
          {note.editable && (
            <button
              className={primary}
              disabled={!text.trim() || text === note.markdown}
              onClick={async () => {
                try {
                  const r = await api.patch(url, { revision: note.revision, markdown: text, baseId: note.history_id, requestId });
                  setNote({ ...note, markdown: text, revision: r.revision, history_id: r.history_id });
                  setPreview(undefined);
                  if (versions.length) void loadVersions();
                  notify('Saved. The next sync will check the original.');
                } catch (e) {
                  notify(problem(e));
                }
              }}
            >
              Save note
            </button>
          )}
          <details onToggle={e => { if (e.currentTarget.open) void loadVersions(); }}>
            <summary className="cursor-pointer py-2 font-medium">Note history</summary>
            {versions.map(v => <button key={v.id} className="block min-h-11 w-full text-left text-sm"
              aria-pressed={preview?.id === v.id} onClick={async () => {
                try {
                  const result = await api.get(url + '/revisions?version=' + v.id);
                  setPreview(result.versions[0]);
                } catch (error) { notify(problem(error)); }
              }}>{new Date(v.created_at).toLocaleString()} · {v.source}{v.current ? ' · Current' : ''}</button>)}
            {more && <button className="set-btn" onClick={() => loadVersions(versions.length)}>Load older versions</button>}
            {preview?.markdown && <div>
              <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-words p-2 text-sm">{preview.markdown}</pre>
              {note.editable && !preview.current && <button className="set-btn" onClick={async () => {
                if (text !== note.markdown && !await confirmDialog({ title: 'Replace unsaved text?',
                  body: 'This loads the selected version into the editor. Save to create a revision.', confirmLabel: 'Load text' })) return;
                setKey(uuid());
                edit(preview.markdown!);
                notify('Earlier text loaded. Review it before saving.');
              }}>Use this text</button>}
            </div>}
          </details>
        </>
      )}
      <p role="status">{message}</p>
    </div>
  );
}
