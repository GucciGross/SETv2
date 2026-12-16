import { useEffect, useRef, useState } from 'react';
import { Cloud, ChevronRight, Folder, LoaderCircle } from 'lucide-react';
import { api } from '../lib/api';
import { forgetFolder } from '../lib/memoryFolder';

export type CloudOptions = { origin: string; relay: boolean; dropbox: boolean };
type Mode = 'relay' | 'dropbox';
type Selection = {
  choice: string;
  folders: { name: string; writable: boolean }[];
  target: { name: string; managed: boolean } | null;
};
type Start = { state: string; url: string };
const session = 'set-memory-authorization';
const services = { relay: 'Miyo', dropbox: 'Dropbox' };
const hosts = { relay: 'https://relay.miyo.md', dropbox: 'https://www.dropbox.com' };
const endpoint = (space: string) => '/spaces/' + space + '/memory-connect';
const problem = (e: unknown) => (e instanceof Error ? e.message : 'Could not connect. Try again.');

export function CloudButtons({ cloud, space, link }: { cloud: CloudOptions; space: string; link?: string }) {
  const [opening, setOpening] = useState<Mode | null>(null);
  const [issue, setIssue] = useState('');
  async function begin(mode: Mode) {
    if (opening) return;
    setOpening(mode);
    setIssue('');
    try {
      const result = await api.post<Start>(endpoint(space), {
        action: 'start',
        mode,
        link,
        origin: location.origin,
      });
      if (new URL(result.url).origin !== hosts[mode]) throw Error('Check the provider address.');
      sessionStorage.setItem(session, JSON.stringify({ state: result.state, mode, space, link }));
      location.assign(result.url);
    } catch (e) {
      setIssue(problem(e));
      setOpening(null);
    }
  }
  if (cloud.origin !== location.origin || (!cloud.relay && !cloud.dropbox)) {
    if (link) return null;
    return (
      <p className="mb-4 text-set-dim">
        Background sync through Miyo Relay or Dropbox is unavailable at this address. Your SET administrator
        can enable it on the server.
      </p>
    );
  }
  return (
    <div className={link ? 'mt-3' : 'mb-4'}>
      {!link && <p className="mb-2 font-semibold">Sync with SET closed</p>}
      <div
        className={
          link
            ? 'flex flex-wrap gap-2'
            : 'divide-y divide-set-border rounded-xl border border-set-border overflow-hidden'
        }
      >
        {(['relay', 'dropbox'] as const).map(
          (mode) =>
            cloud[mode] && (
              <button
                key={mode}
                disabled={!!opening}
                aria-label={(link ? 'Switch to ' : 'Connect ') + services[mode]}
                className={
                  link
                    ? 'set-btn inline-flex min-h-11 items-center gap-2'
                    : 'flex w-full items-center gap-3 p-3 text-left hover:bg-set-panel2'
                }
                onClick={() => begin(mode)}
              >
                {opening === mode ? (
                  <LoaderCircle size={18} className="shrink-0 animate-spin" aria-hidden />
                ) : (
                  <Cloud size={18} className="shrink-0 text-set-accent" aria-hidden />
                )}
                <span className="min-w-0 flex-1">
                  <span className="font-semibold">
                    {link ? 'Switch to ' : 'Connect '}
                    {services[mode]}
                  </span>
                  {!link && (
                    <span className="block text-sm text-set-dim">
                      {mode === 'relay'
                        ? 'Use an Obsidian vault or notes shared through Miyo Relay. Keep Miyo online.'
                        : 'Choose a cloud folder for your Obsidian vault or Miyo notes.'}
                    </span>
                  )}
                </span>
                {!link && <ChevronRight size={16} className="shrink-0" aria-hidden />}
              </button>
            ),
        )}
      </div>
      {cloud.dropbox && (
        <p className="mt-2 text-xs text-set-dim">
          Dropbox may grant access to your whole drive. SET lists folder names and syncs only the folder you
          choose.
        </p>
      )}
      {!!issue && (
        <p className="mt-2 text-set-err" role="alert">
          {issue}
        </p>
      )}
    </div>
  );
}

// Keep the provider return in this tab. Both the browser and SET must recognize
// the pending request before a code can be exchanged.
export function MemoryReturn() {
  const started = useRef(false);
  const [issue, setIssue] = useState('');
  const [selection, setSelection] = useState<Selection>();
  const [pending, setPending] = useState<{ space: string; mode: Mode; link?: string }>();
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState('');
  const route = pending ? '/app/space/' + pending.space + '/pages?showMemory=1' : '/app';
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const params = new URLSearchParams(location.search);
    history.replaceState(history.state, '', location.pathname);
    async function finish() {
      const stored = JSON.parse(sessionStorage.getItem(session) || 'null');
      if (
        !stored ||
        !/^[a-f0-9-]{36}$/.test(stored.space) ||
        !['relay', 'dropbox'].includes(stored.mode) ||
        '/memory/return/' + stored.mode !== location.pathname ||
        stored.state !== params.get('state')
      ) {
        throw Error('This sign-in did not start in this tab. Connect again from SET.');
      }
      sessionStorage.removeItem(session);
      const { mode, state, space } = stored;
      setPending(stored);
      const code = params.get('code');
      if (!code || params.has('error')) {
        await api.post(endpoint(space), { mode, state, action: 'cancel' }).catch(() => {});
        throw Error('Permission was not granted. Your connections are unchanged.');
      }
      const result = await api.post<Selection>(endpoint(space), { mode, state, code, action: 'return' });
      setSelection(result);
    }
    void finish().catch((e) => setIssue(problem(e)));
  }, []);
  async function choose(index?: number) {
    if (!selection || !pending || busy) return;
    setBusy(true);
    try {
      await api.post(endpoint(pending.space), {
        mode: pending.mode,
        state: selection.choice,
        action: index === undefined ? 'cancel' : 'pick',
        index,
      });
      if (index !== undefined && pending.link) await forgetFolder(pending.link).catch(() => {});
      location.replace(route);
    } catch (e) {
      setIssue(problem(e));
      setSelection(undefined);
      setBusy(false);
    }
  }
  return (
    <main className="h-dvh overflow-auto bg-set-bg px-4 py-12 text-set-text">
      <div className="set-card mx-auto max-w-xl space-y-4 p-6">
        <p className="font-semibold text-set-dim">SET Memory{pending && ' · ' + services[pending.mode]}</p>
        <h1 className="set-display text-3xl">
          {issue ? 'Connection paused' : selection ? 'Choose a folder to sync' : 'Opening folders…'}
        </h1>
        {issue && (
          <p role="alert" className="text-set-err">
            {issue}
          </p>
        )}
        {selection && (
          <>
            <p>
              Choose one folder. SET will sync its Markdown notes and subfolders both ways. Edits in SET
              change the original files.
            </p>
            {selection.target ? (
              <p className="font-semibold">
                Select the same folder for {selection.target.name}. This replaces its previous connection and
                keeps existing notes and permissions.
                {selection.target.managed && ' Workspace owners manage who can read and edit these notes.'}
              </p>
            ) : (
              <p>Only your SET account can read these notes until you choose to share them.</p>
            )}
            {pending?.mode === 'relay' && (
              <p className="text-sm text-set-dim">
                Keep Miyo online. If a folder is missing or read-only, enable read and write access for SET in
                Miyo and connect again.
              </p>
            )}
            {selection.folders.length > 6 && (
              <input
                className="set-input"
                aria-label="Filter folders"
                placeholder="Filter folders"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            )}
            <div className="max-h-[45dvh] divide-y divide-set-border overflow-y-auto">
              {!selection.folders.some((f) => f.name.toLowerCase().includes(filter.toLowerCase())) && (
                <p>No matching folders.</p>
              )}
              {selection.folders.map(
                (f, i) =>
                  f.name.toLowerCase().includes(filter.toLowerCase()) && (
                    <button
                      key={i}
                      disabled={busy || !f.writable}
                      className="flex w-full items-center gap-3 px-2 py-4 text-left hover:bg-set-panel2 disabled:opacity-60"
                      onClick={() => choose(i)}
                    >
                      <Folder size={19} aria-hidden className="shrink-0 text-set-accent" />
                      <span className="min-w-0 flex-1 break-words">{f.name}</span>
                      {f.writable ? (
                        <>
                          <span>Sync</span>
                          <ChevronRight size={16} aria-hidden />
                        </>
                      ) : (
                        <span>Read only</span>
                      )}
                    </button>
                  ),
              )}
            </div>
          </>
        )}
        {selection ? (
          <button className="set-btn min-h-11" disabled={busy} onClick={() => choose()}>
            Cancel
          </button>
        ) : (
          issue && (
            <a className="set-btn inline-block" href={route}>
              Return to SET
            </a>
          )
        )}
      </div>
    </main>
  );
}
