import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { confirmDialog } from './Confirm';
import ConnectDevices from './ConnectDevices';

const options = {
  browser: ['Browser', 'Read and edit Markdown, review agent requests and track lessons.'],
  mobile: ['Mobile', 'Pair encrypted SET Connect devices using a QR code.'],
  slack: ['Slack', 'Deliver signed Hermes actions. Enable Browser for links on new cards.'],
  mcp: ['MCP', 'Connect agents with scoped, revocable bearer keys.'],
};
type Channel = keyof typeof options;
type Device = {
  id: string;
  name: string;
  label: string;
  kind: string;
  paired: boolean;
  expires: string;
  seen?: string;
};
type Status = {
  available: boolean;
  links: { route: string; url: string; seen?: string }[];
  enabled: boolean;
  cloud: string;
  standalone?: boolean;
  manage: boolean;
  owner: boolean;
  browser: boolean;
  mobile: boolean;
  mcp: boolean;
  write: boolean;
  link?: { url: string; state: string; features: Record<Channel, boolean> };
  events: { created: string; name: string; event: string }[];
  devices: Device[];
};
const box = 'space-y-3 rounded-xl border border-set-border p-4';
const row = 'flex flex-wrap items-center justify-between gap-3';
const secondary = 'set-btn-ghost min-h-11';
const primary = 'set-btn set-btn-primary min-h-11';
const time = (date?: string) => (date ? new Date(date).toLocaleString() : 'Never');

const pairingCommand = 'node scripts/ops/relay.mjs host code';

function Command({ text, label }: { text: string; label: string }) {
  const [result, setResult] = useState('');
  return (
    <div className="my-2 flex flex-wrap items-center gap-x-3 rounded-lg bg-set-panel2 px-3">
      <code className="min-w-0 flex-1 basis-64 select-all py-2 text-xs [overflow-wrap:anywhere]">{text}</code>
      <button
        type="button"
        className={secondary}
        aria-label={'Copy ' + label}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text);
            setResult('Copied');
          } catch {
            setResult('Select the command to copy it manually.');
          }
        }}
      >
        Copy
      </button>
      <span className="text-xs text-set-dim empty:sr-only" role="status">{result}</span>
    </div>
  );
}

export function RelaySetup({ spaceId, owner }: { spaceId?: string; owner: boolean }) {
  if (!spaceId || !owner) return null;
  return (
    <details className="border-y border-set-border">
      <summary className="min-h-11 cursor-pointer py-3 font-semibold">Run your own relay or switch operators</summary>
      <div className="space-y-3 pb-4">
        <p>
          Your relay works independently of trainwithset.com, even during an outage. No Cloud account is
          required. Use a server you trust and replace <code>relay.example.org</code> with your own domain.
        </p>
        <ol className="list-decimal space-y-3 pl-5 marker:text-set-dim">
          <li>
            <strong>On the relay host</strong>, run this from the SET folder with Node 22 and Docker Compose.
            <Command label="relay startup command" text="node scripts/ops/relay.mjs host up relay.example.org" />
            Set up public HTTPS for <code>relay.example.org</code> and <code>*.relay.example.org</code>.
            Proxy both to <code>127.0.0.1:8790</code> and preserve the Host header.
          </li>
          <li>
            <strong>On your local SET server</strong>, check the new relay before changing anything.
            <Command label="relay check command" text="node scripts/ops/relay.mjs check https://relay.example.org" />
            If switching, choose <strong>Disconnect workspace</strong> here for each paired workspace.
            This revokes the local keys even if the old relay is down.
          </li>
          <li>
            To use the helper, run the command below. If it configured the previous relay, first run{' '}
            <code>node scripts/ops/relay.mjs off</code>.
            <Command label="relay connection command" text="node scripts/ops/relay.mjs on https://relay.example.org" />
            For manually managed settings, update both relay values in your existing configuration instead.
            Recreate the server container with your usual Compose project and files.
          </li>
          <li>
            <strong>On the relay host</strong>, generate a private one-time code.
            <Command label="relay host code command" text={pairingCommand} />
            Return here to pair each workspace with its own code. Enable only the channels you need, reconnect devices and
            replace old links.
          </li>
        </ol>
        <p>
          See <code>docs/CLOUD_RELAY.md</code> in your SET folder or{' '}
          <a
            className="text-set-accent underline"
            href="https://github.com/GucciGross/SETv2/blob/main/docs/CLOUD_RELAY.md#run-your-own-relay"
            target="_blank"
            rel="noreferrer"
          >
            read the relay setup guide on GitHub
          </a>.
        </p>
      </div>
    </details>
  );
}

export default function RemoteAccess({ spaceId }: { spaceId?: string }) {
  const base = spaceId ? '/spaces/' + spaceId + '/relay' : '/relay';
  const [data, setData] = useState<Status>();
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState('');
  const [code, setCode] = useState('');
  const [label, setLabel] = useState('');
  const [write, setWrite] = useState(false);
  const [issued, setIssued] = useState<{ title: string; value: string }>();
  const [copied, setCopied] = useState(false);
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    fail('');
    setIssued(undefined);
    setCopied(false);
    try {
      await fn();
      setData(await api.get(base));
    } catch (e: any) {
      fail(e.message);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    let here = true;
    const load = () =>
      api
        .get(base)
        .then((result) => {
          if (here) setData(result);
        })
        .catch((e) => {
          if (here) fail(e.message);
        });
    void load();
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, 20000);
    return () => {
      here = false;
      clearInterval(timer);
    };
  }, [base]);
  async function revoke(path: string, title: string) {
    if (
      await confirmDialog({
        title,
        body: 'This ends remote access immediately. Pair again to reconnect.',
        confirmLabel: 'Disconnect',
        danger: true,
      })
    )
      await run(async () => {
        await api.del(path);
      });
  }
  const link = data?.link;
  const issue = (kind: 'browser' | 'mcp') =>
    run(async () => {
      const { key } = await api.post(base + '/devices', { kind, label, write: kind === 'mcp' && write });
      setIssued({
        title: kind === 'browser' ? 'One-time browser code · 10 minutes' : 'MCP bearer key · 30 days',
        value: key,
      });
      setLabel('');
      setWrite(false);
    });
  const output = issued && (
    <div className={box} role="status">
      <h4 className="font-semibold">{issued.title}</h4>
      <p>Copy this now and keep it private. You won’t see it again.</p>
      <input
        className="set-input w-full font-mono"
        aria-label={issued.title}
        readOnly
        value={issued.value}
        onFocus={(e) => e.target.select()}
      />
      <button
        className={secondary}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(issued.value);
            setCopied(true);
          } catch {
            fail('Select the value and copy it manually.');
          }
        }}
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
      <button className={secondary} onClick={() => setIssued(undefined)}>
        Hide
      </button>
    </div>
  );
  return (
    <div className="max-w-3xl space-y-5 text-sm leading-relaxed">
      <div className={row}>
        <h3 className="text-lg font-semibold">{spaceId ? 'SET Relay' : 'SET Cloud Relay'}</h3>
        <span className="text-set-dim">Free · Optional</span>
      </div>
      <p className="text-set-dim">
        Reach your self-hosted workspace over HTTPS while its server is online. Your server keeps the data and
        checks permissions. The relay operator can read browser, MCP and Slack traffic in transit. Mobile requests stay
        encrypted between the app and your server.
      </p>
      {error && (
        <p role="alert" className="text-set-err">
          {error}
        </p>
      )}
      {!data && !error && <p>Checking connection…</p>}
      {data && <RelaySetup owner={data.owner} spaceId={spaceId} />}
      {data && (
        <fieldset className="min-w-0 space-y-5" disabled={busy}>
          {!spaceId ? (
            <>
              {data.available ? (
                <div className={box}>
                  <p>
                    Generate a code here, then paste it in your self-hosted workspace under Settings → Remote
                    access. A new code replaces your last unused one.
                  </p>
                  <button
                    className={primary}
                    onClick={() =>
                      run(async () =>
                        setIssued({
                          title: 'Workspace pairing code · 10 minutes',
                          value: (await api.post('/relay/code', {})).code,
                        }),
                      )
                    }
                  >
                    Create pairing code
                  </button>
                  {output}
                </div>
              ) : (
                <p>The Cloud operator has not enabled Relay on this server.</p>
              )}
              {data.links.map((item) => (
                <div key={item.route} className={box}>
                  <strong>{item.url}</strong>
                  <p>Last connected · {time(item.seen)}</p>
                  <button
                    className={secondary}
                    onClick={() => revoke(base + '/' + item.route, 'Disconnect this workspace?')}
                  >
                    Disconnect
                  </button>
                </div>
              ))}
            </>
          ) : (
            <>
              {!data.enabled && (
                <div className={box}>
                  <h4 className="font-semibold">Relay is off</h4>
                  <p>
                    To opt in, set <code>SET_RELAY_CLOUD_URL</code> and <code>SET_RELAY_DOMAIN</code> on your
                    server and recreate the server container. You can keep using your private network without
                    Relay.
                  </p>
                </div>
              )}
              {data.enabled &&
                !link &&
                (data.owner ? (
                  <form
                    className={box}
                    onSubmit={(e) => {
                      e.preventDefault();
                      void run(async () => {
                        await api.post(base + '/pair', { code: code.trim() });
                        setCode('');
                      });
                    }}
                  >
                    {data.standalone ? (
                      <div>
                        Confirm you trust <strong>{data.cloud}</strong>. Run this on that relay host and
                        enter the private code below within ten minutes. All channels start off.
                        <Command label="pairing command" text={pairingCommand} />
                      </div>
                    ) : (
                      <p>
                        Open{' '}
                        <a
                          className="text-set-accent underline"
                          href={data.cloud}
                          target="_blank"
                          rel="noreferrer"
                        >
                          your Cloud account
                        </a>{' '}
                        and create a code in Remote access. All channels start off.
                      </p>
                    )}
                    <label className="block">
                      Workspace pairing code
                      <input
                        type="password"
                        autoComplete="off"
                        className="set-input mt-2 w-full"
                        required
                        value={code}
                        onChange={(e) => setCode(e.target.value)}
                      />
                    </label>
                    <button className={primary}>Pair workspace</button>
                  </form>
                ) : (
                  <p>A workspace owner can pair this server with the configured relay.</p>
                ))}
              {link && (
                <>
                  <div className={box}>
                    <div className={row}>
                      <strong>{link.state}</strong>
                      <button className={secondary} onClick={() => run(async () => {})}>
                        Refresh status
                      </button>
                    </div>
                    {link.state === 'Disconnected' ? (
                      <p>Disconnect and pair again to replace this route.</p>
                    ) : (
                      <a
                        href={link.url}
                        className="text-set-accent underline"
                        target="_blank"
                        rel="noreferrer"
                      >
                        {link.url}
                      </a>
                    )}
                    {link.features.slack && (
                      <p>
                        Set Hermes <code>SET_ORIGIN</code> to the Relay address. Keep your existing Slack
                        binding and signing secret.
                      </p>
                    )}
                    {data.owner && (
                      <div>
                        <button
                          className={secondary}
                          onClick={() => revoke(base, 'Disconnect this workspace and revoke all Relay keys?')}
                        >
                          Disconnect workspace
                        </button>
                      </div>
                    )}
                  </div>
                  {data.manage && (
                    <div className={box}>
                      <h4 className="font-semibold">Workspace channels</h4>
                      <p>
                        Grant members access in{' '}
                        <Link className="text-set-accent underline" to="?tab=roles">
                          Role studio
                        </Link>
                        . Only owners have access by default.
                      </p>
                      {(Object.keys(options) as Channel[]).map((k) => (
                        <label key={k} className="flex min-h-12 cursor-pointer items-start gap-3 py-1">
                          <input
                            className="mt-1 size-4 shrink-0"
                            type="checkbox"
                            checked={!!link.features[k]}
                            onChange={async (e) => {
                              const on = e.target.checked;
                              if (
                                !on &&
                                (k === 'browser' || k === 'mcp') &&
                                !(await confirmDialog({
                                  title: 'Disable ' + options[k][0] + '?',
                                  body: 'All existing ' + options[k][0] + ' keys will be revoked.',
                                  confirmLabel: 'Disable',
                                  danger: true,
                                }))
                              )
                                return;
                              const next = Object.fromEntries(
                                Object.keys(options).map((key) => [
                                  key,
                                  key === k ? on : !!link.features[key as Channel],
                                ]),
                              );
                              await run(async () => {
                                await api.post(base + '/channels', next);
                              });
                            }}
                          />
                          <span>
                            <strong>{options[k][0]}</strong>
                            <span className="block text-set-dim">{options[k][1]}</span>
                          </span>
                        </label>
                      ))}
                    </div>
                  )}
                  {(data.browser || data.mcp) && (
                    <div className={box}>
                      <h4 className="font-semibold">Connect a device</h4>
                      {data.browser && (
                        <p>
                          Open the Relay address on another browser and enter a one-time code. Paired tabs
                          expire after 30 days.
                        </p>
                      )}
                      {data.mcp && (
                        <p>
                          Connect to <code>{link.url}/api/mcp</code> using a bearer key or OAuth. For OAuth,
                          enable Browser and pair the consent tab. Review tool policies in{' '}
                          <Link className="text-set-accent underline" to="?tab=mcp">
                            Connections &amp; MCP
                          </Link>
                          .
                        </p>
                      )}
                      <label className="block">
                        Device or client name
                        <input
                          className="set-input mt-2 w-full"
                          value={label}
                          maxLength={64}
                          onChange={(e) => setLabel(e.target.value)}
                          placeholder="Travel laptop"
                        />
                      </label>
                      {data.mcp && data.write && (
                        <label className="flex min-h-11 items-center gap-2">
                          <input
                            type="checkbox"
                            checked={write}
                            onChange={(e) => setWrite(e.target.checked)}
                          />{' '}
                          Allow MCP writes within my permissions
                        </label>
                      )}
                      <div className="flex flex-wrap gap-3">
                        {data.browser && (
                          <button
                            disabled={!label.trim()}
                            className={primary}
                            onClick={() => issue('browser')}
                          >
                            Create browser code
                          </button>
                        )}
                        {data.mcp && (
                          <button
                            disabled={!label.trim()}
                            className="set-btn min-h-11"
                            onClick={() => issue('mcp')}
                          >
                            Create MCP key
                          </button>
                        )}
                      </div>
                      {output}
                    </div>
                  )}
                  {data.mobile && <ConnectDevices spaceId={spaceId} workspace="this workspace" />}
                  {data.devices.length > 0 && (
                    <div className={box}>
                      <h4 className="font-semibold">Browsers and MCP keys</h4>
                      {data.devices.map((d) => (
                        <div key={d.id} className={row}>
                          <div>
                            <strong>{d.label}</strong> · {d.name} · {d.paired ? d.kind : 'Awaiting pairing'}
                            <p className="text-set-dim">
                              Last used · {time(d.seen)}
                              <br />
                              Expires · {time(d.expires)}
                            </p>
                          </div>
                          <button
                            className={secondary}
                            onClick={() => revoke(base + '/devices/' + d.id, 'Revoke ' + d.label + '?')}
                          >
                            Revoke
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
              {!!data.events.length && (
                <details className={box}>
                  <summary className="cursor-pointer">Recent Relay activity</summary>
                  {data.events.map((e, i) => (
                    <p key={i}>
                      {time(e.created)} · {e.name || 'System'} · {e.event}
                    </p>
                  ))}
                </details>
              )}
            </>
          )}
        </fieldset>
      )}
    </div>
  );
}
