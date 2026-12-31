import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApiResource } from '../lib/useApiResource';
import { relaySetupRequest } from '../lib/connectionSetup';
import Snippet from './connections/Snippet';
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
            setResult('Select the text and copy it manually.');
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

export default function RemoteAccess({ spaceId, showHeading = true }: { spaceId?: string; showHeading?: boolean }) {
  const base = spaceId ? '/spaces/' + spaceId + '/relay' : '/relay';
  const { data, error: readError, loading, reload } = useApiResource<Status>(base);
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState('');
  const [code, setCode] = useState('');
  const [label, setLabel] = useState('');
  const [write, setWrite] = useState(false);
  const [issued, setIssued] = useState<{ title: string; value: string }>();
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'manual'>('idle');
  const [device, setDevice] = useState<'browser' | 'mcp'>('browser');
  async function run(fn: () => Promise<void>) {
    if (busy || readError) return;
    setBusy(true);
    fail('');
    setIssued(undefined);
    setCopyState('idle');
    try {
      await fn();
      reload();
    } catch (e: any) {
      fail(e.message || 'Couldn’t save remote access settings. Try again.');
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (busy || loading) return;
    const timer = setTimeout(() => {
      if (!document.hidden) reload();
    }, 20000);
    const refresh = () => { if (!document.hidden) reload(); };
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [busy, loading, reload]);

  async function revoke(path: string, title: string, device = false) {
    if (
      await confirmDialog({
        title,
        body: device
          ? 'SET will reject new requests with this key. Other devices keep their access.'
          : spaceId
            ? 'SET will stop the connection and revoke this workspace’s Relay keys. Local access stays available. If the relay is offline, ask its operator to remove the old route.'
            : 'This ends remote access immediately. Pair again to reconnect.',
        confirmLabel: device ? 'Revoke' : 'Disconnect',
        danger: true,
      })
    )
      await run(async () => {
        await api.del(path);
      });
  }
  const link = data?.link;
  const kind = data?.mcp && (!data.browser || device === 'mcp') ? 'mcp' : 'browser';
  const issue = (kind: 'browser' | 'mcp') =>
    run(async () => {
      const { key } = await api.post(base + '/devices', { kind, label: label.trim(), write: kind === 'mcp' && !!data?.write && write });
      setIssued({
        title: kind === 'browser' ? 'One-time browser code · 10 minutes' : 'MCP bearer key · 30 days',
        value: key,
      });
      setLabel('');
      setWrite(false);
    });
  const remoteRequest = data?.browser && data.mcp && link?.state === 'Online' && spaceId
    ? relaySetupRequest(link.url, spaceId) : '';
  const deviceForm = data && <div className="space-y-3">
    <label className="block">
      Device or client name
      <input
        className="set-input mt-2 w-full"
        value={label}
        maxLength={64}
        onChange={(e) => setLabel(e.target.value)}
        placeholder={kind === 'mcp' ? 'Research agent' : 'Travel laptop'}
      />
    </label>
    {kind === 'mcp' && data.write && (
      <label className="flex min-h-11 items-center gap-2">
        <input
          type="checkbox"
          checked={write}
          onChange={(e) => setWrite(e.target.checked)}
        />{' '}
        Allow MCP writes within my permissions
      </label>
    )}
    <button type="button" disabled={!label.trim()} className={primary} onClick={() => issue(kind)}>
      {kind === 'browser' ? 'Create browser code' : 'Create MCP key'}
    </button>
  </div>;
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
            setCopyState('copied');
          } catch {
            setCopyState('manual');
          }
        }}
      >
        {copyState === 'copied' ? 'Copied' : 'Copy'}
      </button>
      {copyState === 'manual' && <p role="alert">Select the value and copy it manually.</p>}
      <button className={secondary} onClick={() => setIssued(undefined)}>
        Hide
      </button>
    </div>
  );
  return (
    <div className="max-w-3xl space-y-5 text-sm leading-relaxed [overflow-wrap:anywhere]">
      {showHeading && <div className={row}>
        <h3 className="text-lg font-semibold">{spaceId ? 'SET Relay' : 'SET Cloud Relay'}</h3>
        <span className="text-set-dim">Optional · No subscription required</span>
      </div>}
      <div className="space-y-3 text-set-dim">
        <p>Keep your SET server online. It checks permissions and connects over outbound HTTPS.
          You don’t need to open inbound ports.</p>
        <p>The relay operator terminates TLS and can read browser, MCP and Slack traffic, including bearer keys.
          SET Connect encrypts mobile payloads end to end.</p>
        <details>
          <summary className="w-fit cursor-pointer py-3 font-medium text-set-text">What does Relay store?</summary>
          Relay stores only route metadata, credential digests and timestamps. On Cloud, the route links to your account.
          Relay keeps no offline copy of your content.
        </details>
      </div>
      {error && (
        <p role="alert" className="text-set-err">
          {error}
        </p>
      )}
      {readError && <p role="alert" className="flex flex-wrap items-center gap-3">
        Couldn’t check the Relay connection.
        <button type="button" className={secondary} onClick={reload}>Try again</button>
      </p>}
      {!data && loading && <p role="status">Checking connection…</p>}
      {readError && output}
      {data && !readError && (
        <fieldset className="min-w-0 space-y-5" disabled={busy}>
          {!spaceId ? (
            <>
              {data.available ? (
                <div className={box}>
                  <p>
                    Only the owner of the self-hosted workspace can pair it under Settings → Remote access.
                    A new code replaces your last unused one.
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
                  <p>You can still connect directly or over a VPN.</p>
                  {data.owner ? <details>
                    <summary className="w-fit cursor-pointer py-3">Enable Relay on the server</summary>
                    Set <code>SET_RELAY_CLOUD_URL</code> and <code>SET_RELAY_DOMAIN</code> for a trusted operator.
                    Recreate the server container with its existing configuration, then refresh.
                  </details> : <p>Ask a workspace owner for remote access.</p>}
                  <button type="button" className={secondary} onClick={reload}>Refresh status</button>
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
                        Sign in with your existing account at{' '}
                        <a
                          className="text-set-accent underline"
                          href={data.cloud}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {data.cloud}
                        </a>{' '}
                        and create a code under Remote access. All channels start off.
                        Without an account, you can run your own relay.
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
                    <button className={primary} disabled={!code.trim()}>{busy ? 'Pairing…' : 'Pair workspace'}</button>
                  </form>
                ) : (
                  <p>A workspace owner can pair this server with the configured relay.</p>
                ))}
              {link && (
                <>
                  <div className={box}>
                    <div className={row}>
                      <strong role="status">{link.state}</strong>
                      <button className={secondary} type="button" disabled={loading} onClick={reload}>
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
                        Only owners have access by default. Grant access in{' '}
                        <Link className="text-set-accent underline" to="?tab=roles">
                          Role studio
                        </Link>
                        .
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
                      {data.browser && data.mcp && <div role="group" aria-label="Device type" className="flex flex-wrap gap-2">
                        {(['browser', 'mcp'] as const).map(k => <button type="button" key={k}
                          className="set-btn min-h-11 aria-pressed:border-set-accent aria-pressed:text-set-accent"
                          aria-pressed={kind === k} onClick={() => {
                            if (k === kind) return;
                            setDevice(k);
                            setWrite(false);
                            setIssued(undefined);
                            setLabel('');
                            fail('');
                          }}>{k === 'browser' ? 'Browser' : 'MCP agent'}</button>)}
                      </div>}
                      {kind === 'browser' ? (
                        <p>Open the Relay address in the other browser and enter a one-time code. Access expires after 30 days.</p>
                      ) : (
                        <>
                          <p className="font-medium">Remote MCP address</p>
                          <Command key={link.url} text={link.url + '/api/mcp'} label="remote MCP address" />
                          {remoteRequest ? <>
                            <p>Paste the read-only request into your agent. Pair the consent tab yourself and check the callback address.</p>
                            <Snippet preview value={remoteRequest} label="Copy remote setup request" />
                          </> : <p>OAuth requires an online relay, Browser access and a paired consent tab.</p>}
                          <Link className="inline-flex min-h-11 items-center text-set-accent underline" to="?tab=mcp">Check agent access</Link>
                        </>
                      )}
                      {kind === 'mcp' && remoteRequest ? <details>
                        <summary className="w-fit cursor-pointer py-3">Use a bearer key instead</summary>
                        {deviceForm}
                      </details> : deviceForm}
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
                            onClick={() => revoke(base + '/devices/' + d.id, 'Revoke ' + d.label + '?', true)}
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
      {data && <RelaySetup owner={data.owner} spaceId={spaceId} />}
    </div>
  );
}
