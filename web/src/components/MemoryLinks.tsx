import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowLeftRight, Download, X } from 'lucide-react';
import { api } from '../lib/api';
import { chooseFolder, forgetFolder, grantFolder, hasFolder, pairFolder } from '../lib/memoryFolder';
import { useApp } from '../stores/app';
import { confirmDialog } from './Confirm';

const providers = { obsidian: 'Obsidian', notion: 'Notion', miyo: 'Miyo', markdown: 'Markdown folder' };
type Provider = keyof typeof providers;
type Grant = { userId: string; permission: 'none' | 'read' | 'edit' };
type Connection = {
  id: string;
  creator: string;
  name: string;
  provider: Provider;
  mode: 'browser' | 'windows' | 'notion';
  mine: boolean;
  manage: boolean;
  managed: boolean;
  agents: boolean;
  audience: string;
  grants: Grant[] | null;
  checkedAt: string | null;
  count: number;
  failed: boolean;
  issues: { title?: string; reason: 'missing' | 'conflict' | 'error' }[];
};
type Props = { spaceId: string; canEdit: boolean };
const problem = (e: unknown) => (e instanceof Error ? e.message : 'Try again.');
const action = 'set-btn inline-flex items-center gap-2 min-h-11';
const primary = 'set-btn-primary min-h-11';

export default function MemoryLinks(props: Props) {
  const [params, setParams] = useSearchParams();
  const id = params.get('memory');
  const user = useApp((s) => s.user);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className={action} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <ArrowLeftRight size={16} aria-hidden />
        Memory
      </button>
      {(open || id) &&
        user &&
        createPortal(
          <Room
            key={user.id + props.spaceId + (id ?? '')}
            {...props}
            account={user.id}
            initial={id}
            close={() => {
              setOpen(false);
              if (id) {
                params.delete('memory');
                setParams(params, { replace: true });
              }
            }}
          />,
          document.body,
        )}
    </>
  );
}

function Room({
  spaceId,
  canEdit,
  account,
  initial,
  close,
}: Props & { account: string; initial: string | null; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [links, setLinks] = useState<Connection[]>([]);
  const [mode, setMode] = useState<'list' | 'add' | 'access' | 'notes' | 'windows' | 'note'>(
    initial ? 'note' : 'list',
  );
  const [linkId, select] = useState('');
  const [note, setNote] = useState(initial);
  const [pairing, setPairing] = useState('');
  const [saving, setSaving] = useState('');
  const [issue, error] = useState('');
  const [tick, bump] = useState(0);
  const url = '/spaces/' + spaceId + '/memory-links';
  const current = links.find((l) => l.id === linkId);
  function back() {
    setMode('list');
    error('');
    setPairing('');
    bump((n) => n + 1);
  }
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    dialog.current?.scrollTo(0, 0);
  }, [mode]);
  useEffect(() => {
    const controller = new AbortController();
    const load = () =>
      api
        .get<{ links: Connection[] }>(url, controller.signal)
        .then((result) => {
          if (!controller.signal.aborted) setLinks(result.links ?? []);
        })
        .catch(() => {
          if (!controller.signal.aborted) error('Cannot check memory access.');
        });
    void load();
    const interval = setInterval(load, 8000);
    return () => {
      controller.abort();
      clearInterval(interval);
    };
  }, [url, tick]);
  async function change(link: Connection, patch?: Partial<Connection>) {
    try {
      if (patch) {
        setSaving(link.id);
        setLinks((rows) => rows.map((l) => (l.id === link.id ? { ...l, ...patch } : l)));
        await api.patch(url + '/' + link.id, patch);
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
        await api.del(url + '/' + link.id);
        await forgetFolder(link.id);
      }
      back();
    } catch (e) {
      setLinks((rows) => rows.map((l) => (l.id === link.id ? link : l)));
      error(problem(e));
    } finally {
      setSaving('');
    }
  }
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
      <div className="mb-4 flex items-center justify-between gap-3">
        {mode !== 'list' && (
          <button className={action} aria-label="All connections" onClick={back}>
            <ArrowLeft size={17} />
          </button>
        )}
        <h2 id="memory-heading" className="set-display mr-auto text-3xl">
          Memory
        </h2>
        <button className="set-btn-ghost min-h-11" aria-label="Close" onClick={close}>
          <X size={18} />
        </button>
      </div>
      {issue && (
        <p role="alert" className="mb-3 text-set-err">
          {issue}
        </p>
      )}
      {mode === 'list' && (
        <>
          <p className="mb-4 text-set-dim">
            {canEdit
              ? 'Your connections are private until you turn on sharing. Edits sync both ways.'
              : 'You can read the notes shared with your account.'}
          </p>
          {canEdit && (
            <button className={primary} onClick={() => setMode('add')}>
              Connect a source
            </button>
          )}
          <ul className="mt-4 divide-y divide-set-border">
            {links.map((l) => (
              <li className="space-y-2 py-4" key={l.id}>
                <p className="break-words text-lg font-semibold">{l.name}</p>
                <p className="text-set-dim">
                  {providers[l.provider]} · {l.managed ? 'Managed by owners' : 'Private'} · {l.count} notes
                </p>
                <p>
                  {l.failed
                    ? 'Connection failed. Check source access.'
                    : l.checkedAt
                      ? 'Last checked ' + new Date(l.checkedAt).toLocaleString()
                      : l.mode === 'windows'
                        ? 'Waiting for Windows setup'
                        : 'Waiting for first sync'}
                </p>
                {!!l.issues.length && (
                  <details>
                    <summary className="cursor-pointer text-set-accent">{l.issues.length} need attention</summary>
                    <p>
                      For conflicts, save matching text in both copies to resume. Restore missing originals at the
                      same location.
                    </p>
                    {l.issues.map((i, j) => (
                      <p key={j}>
                        {i.title || 'Source note'} · {i.reason}
                      </p>
                    ))}
                  </details>
                )}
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
                    <button className={action} onClick={() => grantFolder(l.id)?.catch((e) => error(problem(e)))}>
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
                        disabled={saving === l.id || !canEdit}
                        onChange={(e) => change(l, { managed: e.target.checked })}
                      />
                      Let workspace owners read these notes and grant others access, including permission to edit
                      my originals.
                    </label>
                    <label className="flex items-start gap-2 py-2">
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={l.agents}
                        disabled={saving === l.id || !canEdit}
                        onChange={(e) => change(l, { agents: e.target.checked })}
                      />
                      Include excerpts in agent recall for accounts with access.
                    </label>
                    <button className="set-btn-ghost min-h-11 text-set-err" onClick={() => change(l)}>
                      Disconnect
                    </button>
                  </details>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {mode === 'add' && canEdit && (
        <Connect
          url={url}
          account={account}
          space={spaceId}
          done={(key) => {
            back();
            if (key) {
              setPairing(location.origin + ' ' + key);
              setMode('windows');
            }
          }}
        />
      )}
      {mode === 'windows' && (
        <div className="space-y-4">
          <p>
            Open SET Memory once on the Windows PC with your folder. Choose the folder and allow startup at sign-in
            to keep syncing when SET is closed.
          </p>
          <a className={action} href="/SET-Memory.exe" download>
            <Download size={16} /> Download SET Memory
          </a>
          <p>Copy the pairing code into the app. Keep it private. It works only with this connection.</p>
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
    </dialog>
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
  done: (key?: string) => void;
}) {
  const [provider, setProvider] = useState<Provider>('obsidian');
  const [name, setName] = useState('');
  const [mode, setMode] = useState(chooseFolder ? 'browser' : 'windows');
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
          done(result.key);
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
          onChange={(e) => setProvider(e.target.value as Provider)}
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
            Give the integration read and update access to these text pages. SET stores the secret encrypted and
            checks the pages in the background.
          </p>
        </>
      ) : (
        <>
          <label className="block">
            Sync method
            <select className="set-input mt-1 min-h-11" value={mode} onChange={(e) => setMode(e.target.value)}>
              <option value="windows">Windows · Run at sign-in</option>
              {chooseFolder && <option value="browser">This browser · While SET is open</option>}
            </select>
          </label>
          <p>
            Choose a dedicated folder. All Markdown files in it and its subfolders, including new ones, will sync.
            SET edits change the originals.
          </p>
          {mode === 'browser' ? (
            <p>
              Allow access on every visit if prompted. This browser checks while SET is open and catches up
              automatically when you return.
            </p>
          ) : (
            <p>
              Install the Windows app once for background sync. For direct folder access, use a desktop browser
              that supports the folder picker.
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
        {notion ? 'Connect Notion' : mode === 'browser' ? 'Choose folder' : 'Set up Windows sync'}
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
        Owners and the source account always have access. Viewers can only read. Edit access changes the original
        notes.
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
                  ...(e.target.value ? [{ userId: m.id, permission: e.target.value as Grant['permission'] }] : []),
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
  const [note, setNote] = useState<{ title: string; markdown: string; editable: boolean; revision: string }>();
  const [text, edit] = useState('');
  const [message, notify] = useState('');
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
                  const r = await api.patch(url, { revision: note.revision, markdown: text });
                  setNote({ ...note, markdown: text, revision: r.revision });
                  notify('Saved. The next sync will check the original.');
                } catch (e) {
                  notify(problem(e));
                }
              }}
            >
              Save note
            </button>
          )}
        </>
      )}
      <p role="status">{message}</p>
    </div>
  );
}
