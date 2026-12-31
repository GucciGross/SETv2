# SET Cloud Relay

Your installation holds the workspace database and files. SET Cloud Relay provides remote access to that installation. It does not host the workspace or make a backup. Keep your own [encrypted backups](RECOVERY.md).

Relay is free and optional. Leave the two Relay variables empty to keep local, VPN or direct HTTPS access. A workspace can use Relay without an active Cloud subscription, prepaid credit or a payment method. The self-hosted server must be running and online. Sleep, shutdown or a network outage stops remote access.

For a new setup, you can run the standalone operator below. An existing authorized operator account can also issue codes where Relay is enabled. New hosted workspace accounts and purchases are closed. Pairing never starts a subscription.

## Run your own relay

This option works independently of trainwithset.com, even during an outage. It needs no SET Cloud account, Stripe, mail server, PostgreSQL or Redis. The relay operator terminates HTTPS and can see browser, Slack and MCP traffic. Only pair with a server you trust. Mobile payloads remain encrypted between SET Connect and your workspace.

Use a public Docker host with Compose, Node 22, a pinned copy of this repository and a dedicated domain you control. Keep this guide and the source with your backups. You can prepare the relay in advance. The first build downloads a Node image and npm packages.

### Start the public relay

Replace `relay.example.org` throughout with your own domain. In the repository root on the **public host**, run

```sh
node scripts/ops/relay.mjs host up relay.example.org
```

This starts one loopback listener on `127.0.0.1:8790`. It uses `docker-compose.relay-standalone.yml` in a dedicated `set-relay` project with a private volume. Keep this separate from the workspace Compose project. If the port is taken, set `SET_RELAY_EDGE_PORT` in the operator shell to an unused port and adjust the proxy. Use one replica per volume.

Create DNS records for `relay.example.org` and `*.relay.example.org` pointing to your HTTPS proxy. Use a trusted certificate covering both names. Preserve the original Host. For a proxy running directly on the relay host, use the [Nginx example](#cloud-operator-setup) below with `server_name relay.example.org *.relay.example.org;` or this Caddy configuration with an existing certificate.

```caddyfile
relay.example.org, *.relay.example.org {
    tls /etc/caddy/relay/fullchain.pem /etc/caddy/relay/privkey.pem
    reverse_proxy 127.0.0.1:8790 {
        header_up -Cookie
        transport http {
            response_header_timeout 75s
        }
    }
}
```

Keep access logs, caches, retries and request recording off. Publish only HTTPS. The bare domain serves a pairing API. A 404 on its root path is normal.

### Prepare an offline recovery kit

From a trusted checkout pinned to the selected release, build once while online. Use an empty destination that does not yet exist, outside the source tree.

```sh
node scripts/ops/relay.mjs host prepare ../set-relay-kit
```

Save the printed SHA-256 digest separately. The kit records the commit, whether the build inputs have local changes, the image identity and target platform. Its archive contains the standalone image. Configuration examples, a [runbook](../scripts/ops/relay-recovery/README.md) and checksums accompany it. Keep credentials, DNS control, certificates, permissions and route storage separate. Review the source and refresh the kit when upgrading. Pinning the release alone does not pin build dependencies or base images.

On a fresh matching Linux Docker host with Node 22 and Compose, compare `sha256sum SHA256SUMS` against the independent digest and run `sha256sum -c SHA256SUMS` before trusting any script. Then run `node recover.mjs verify` and `node recover.mjs up relay.example.org` from the copied kit. The dedicated project defaults to `set-relay-recovery`. Startup rechecks every file, loads the pinned image without a pull or build and starts a loopback listener. Online `host up` is unchanged.

Use the DNS, trusted wildcard HTTPS, proxy and workspace checks below. Offline startup alone cannot provide a network path. For the new operator substitute `node recover.mjs code`, `list`, `revoke <route>` and `stop` for the corresponding host commands. An owner still disconnects and pairs each workspace. Older routes never redirect automatically.

### Connect your private workspace or switch during an outage

1. **Check the new operator first.** On the private SET server, run `node scripts/ops/relay.mjs check https://relay.example.org`. This verifies the operator status, TLS and rejection of a random unpaired hostname.
2. **If switching**, keep local access open. In each affected workspace have its owner choose **Settings → Remote access → Disconnect workspace**. This stops polling and revokes local keys even if the old operator is down. If the helper configured the previous address, run `node scripts/ops/relay.mjs off`. When the old operator becomes reachable, remove any stale route there too.
3. Run `node scripts/ops/relay.mjs on https://relay.example.org`. For manual settings skip `off` and `on` and set `SET_RELAY_CLOUD_URL=https://relay.example.org` and `SET_RELAY_DOMAIN=relay.example.org` in the existing configuration. These settings apply across the installation.
4. Recreate only the private SET server with `docker compose up -d --no-deps server`, preserving its usual project, environment and overrides. Check local `/api/ready` and the [outbound connection](#check-the-server-connection).
5. On the **public relay host**, run `node scripts/ops/relay.mjs host code` in a private terminal. The workspace owner enters this code in **Settings → Remote access → Pair workspace** on the **private SET server**. It expires after ten minutes or one use. A new code replaces the previous unused code. Keep codes out of chat and logs.
6. Verify the new address and wait for **Online**. Repeat with a fresh code for each workspace. Enable only the [channels and member permissions](#pair-a-workspace) needed. Verify an authorized read and a revoked device. Reconnect browsers and MCP clients, update `SET_ORIGIN` for Hermes and scan fresh mobile QR codes. Older links still point to the previous operator. A switch requires an owner's decision so an outage cannot silently redirect traffic.

### Manage a standalone operator

| Public host command | Result |
| --- | --- |
| `node scripts/ops/relay.mjs host list` | Show registered route IDs and addresses. Check live connection status in the workspace. |
| `node scripts/ops/relay.mjs host revoke <route>` | Reject future requests to that 32-character route. Disconnect locally to clear old devices. |
| `node scripts/ops/relay.mjs host stop` | Stop only the relay. Repeat `host up` with the same domain to resume. |

Protect the `relay-state` volume. It holds route metadata and credential digests scoped to the domain. If you lose it, pair each workspace again. An older backup may contain revoked routes, so check the route list before restoring public access. For a loopback test see [the contributor guide](../CONTRIBUTING.md#standalone-relay).

## Quick toggle for a self-host

An authorized operator can run these commands from the SET checkout using Node 22 and the existing Compose project. For another Cloud deployment, replace the origin with its trusted HTTPS address.

```sh
node scripts/ops/relay.mjs check https://trainwithset.com
node scripts/ops/relay.mjs on https://trainwithset.com
docker compose up -d --no-deps server
```

Keep the same project name, environment and overrides on every Compose command. Use an up-to-date server image. The check makes two public requests from the host. It reads the Cloud service status and verifies that a random hostname reaches a TLS listener that rejects unknown routes. The on command repeats the check before adding two settings in a marked block to an existing local `.env`. It never pairs, grants permissions, or enables a channel. It refuses existing manually managed Relay settings.

Run `node scripts/ops/relay.mjs off` followed by the same Compose command to pause the connector on this installation. This removes the helper's block. Existing workspace pairings can resume when re-enabled. Disconnect in Settings first for permanent revocation.

## Check the server connection

The connector polls from the `server` container. A host check can pass while the workspace stays **Connecting**. After recreating the server, check the configured Cloud origin from inside that container.

```sh
docker compose exec -T server node --input-type=module -e '
  const response = await fetch(process.env.SET_RELAY_CLOUD_URL + "/api/relay/status", {
    redirect: "error", signal: AbortSignal.timeout(15000)
  })
  if (!response.ok || (await response.json()).available !== true)
    throw Error("Cloud Relay unavailable (HTTP " + response.status + ")")
  console.log("Cloud Relay reachable from server")
'
```

If DNS fails (`EAI_AGAIN`) or the request times out, check the container's DNS and outbound HTTPS access to both the Cloud origin and the wildcard Relay hosts. Stock Compose gives `server` a default network and a private inference network. If your overrides make **all** its networks `internal: true`, an operator can attach only `server` to an additional non-internal bridge. Keep its existing networks, leave the database and Redis isolated, and publish no new ports. Recreate only `server` and repeat the check. Once it succeeds, continue at step 2 below if already configured.

The relay operator (Cloud or standalone) serves `GET /api/relay/status`. A 404 there on a workspace server is expected. For local status, open **Settings → Remote access** or use a signed-in member's session for `GET /api/spaces/:spaceId/relay`. An unpaired workspace returns `link: null`. After pairing, wait for `link.state` to become `Online`.

## Pair a workspace

1. Ask your Cloud operator for the account origin and the dedicated Relay domain. Use only an operator you trust. Add both values to the self-hosted `.env` and recreate the server with your usual Compose files. Keep your existing `APP_URL` and `WEB_ORIGIN`. Example values follow.

   ```dotenv
   SET_RELAY_CLOUD_URL=https://cloud.example.org
   SET_RELAY_DOMAIN=relay.example.net
   ```

2. With an existing operator account, open **Settings → Remote access** and create a pairing code. On the **Workspace access** screen, expand **SET Cloud Relay · Free**. For a standalone operator, use the [private host command](#connect-your-private-workspace-or-switch-during-an-outage). A code expires after ten minutes or its first use. Creating another replaces the previous code.
3. As an owner, open **Settings → Remote access** on the local installation and paste the code. Check that the new workspace address ends with the expected domain. Allow about 20 seconds for the first heartbeat. No inbound ports are required on the self-host.
4. Enable only the channels you need. All four start off. In **Role studio → Cloud Relay**, grant individual channels to roles or members. Owners inherit these permissions. Editors and viewers need explicit grants. A separate **Manage remote access** permission allows channel changes, device revocation and activity review. Pairing and disconnecting the workspace remain owner actions.

| Channel | How to connect | Local checks |
| --- | --- | --- |
| Browser | Name the device, create a browser code and enter it on the paired HTTPS site. Codes last ten minutes and work once. The tab holds a session for up to 30 days. | Active membership, session version and browser grant. Page edits check authoring rights, collection restrictions and the page revision. Work decisions check the recipient, current version and agent policy. |
| Mobile | Grant both Mobile and SET Connect. Scan a fresh QR in SET Connect to pick up the route. Use the phone controls to review or revoke a device. | Encrypted SET Connect envelopes, device key, workspace binding and current permissions. The short numeric code is local only. A configured standalone Connect relay remains the fallback when Cloud Relay is off. |
| Slack | Keep the [Hermes plugin and signed binding](HERMES_SLACK.md). For remote Hermes set `SET_ORIGIN` to the paired origin. For links enable Browser too. | Owners can approve requests. Other members need **Use SET in Slack** for their personal workspace card. Remote access also requires **Use Slack through Relay**. Slack actions check the signature, time, nonce, team, member, DM and version. Open long approvals in the browser to read the entire request. |
| MCP | Grant **MCP** and **Connect MCP clients**. Enable **Browser** for OAuth. Use the **Remote MCP address** shown in SET. | Workspace and sponsor, read or write scope, MCP server setting, agent policy, tool list and live token status. Review clients in **Connections & MCP**. |

The remote browser is a focused workspace view. It includes the agent inbox, full approval details, Markdown pages, live learning paths and notebook summaries. Manage accounts, integrations, roles and personal Codex sessions locally. A Slack link identifies a destination and grants no access on its own. Older cards retain their original links. A private HTTPS address with `APP_URL` also supports Slack links for users on that network.

### Connect a remote agent

1. Open **Remote access** on the self-host. Check the relay address and wait for **Online**. Choose **MCP agent** if the browser option is also available.
2. With Browser and MCP access, select **Copy remote setup request**. Paste the request into your agent. It asks for a read-only permission check and includes the workspace ID and public endpoint. Keep pairing codes and keys private.
3. Pair the consent tab yourself. Check the full callback address and choose read-only access. In **Connections → My access**, match the installation ID to the agent’s reply.

For a client that needs a bearer key, name it and select **Create MCP key**. Store the key in the client’s credential settings. Leave write access off unless the task needs it.

Relay accepts JSON-RPC over HTTP POST. OAuth uses discovery, dynamic registration and an authorization code with S256 PKCE. Grants and manual keys expire in 30 days. Reconnect to renew. Use a direct connection for private drafts, refresh grants, batch calls or event streams.

## Trust, revocation and troubleshooting

Relay stores only route metadata (including the account association where applicable), credential digests and timestamps. The edge holds in-flight requests in memory. It has no offline content cache. The operator terminates TLS and can read browser, MCP and signed Slack traffic, including bearer credentials. SET Connect encrypts mobile payloads end to end between the phone and your server. Keep sign-in credentials, keys, pairing codes and workspace data out of logs. Avoid shared browsers. Only use devices you control.

- **Connecting** means the connector is waiting for a successful poll. Check outbound HTTPS, DNS, TLS, proxy timeouts and the wildcard hostname. Busy or offline requests can return 503. A timed-out write may have finished locally. Refresh and check its outcome before retrying.
- Revoke individual browser sessions and MCP keys in **Remote access**. Disabling either channel revokes its keys. Turning off mobile stops Cloud transport and keeps private phone pairings. Use SET Connect to remove a phone completely. Disconnecting Slack transport preserves local Hermes configuration.
- Disconnect from Cloud to invalidate the public route, or disconnect locally to stop polling and clear local Relay credentials. A workspace owner can rotate the connection by disconnecting locally and pairing again. Replace old addresses in clients and scan new mobile QR codes. If Cloud was unreachable during local removal, remove the stale entry in Cloud as well.
- Review recent activity locally. The workspace server keeps up to 30 days of connection and management events, with a 15-minute interval for repeat browser and MCP connections. Existing agent, approval and page history remain in the workspace. Changes to roles and suspension apply to subsequent requests. An in-flight action can finish.

## Cloud operator setup

Use a dedicated wildcard domain, ideally on a separate registrable domain from login and application cookies. Point its wildcard DNS record to your TLS proxy, provision a trusted wildcard certificate and configure the Cloud host. The example uses a host-based reverse proxy and one Cloud API replica. Use the same pinned revision for Cloud and self-hosted servers during rollout.

```dotenv
SET_RELAY_DOMAIN=relay.example.net
SET_RELAY_EDGE_PORT=8790
```

Include `docker-compose.relay.yml` with the existing Cloud files. For example, on the Cloud host with its existing environment and project name, run

```sh
docker compose -f docker-compose.yml -f docker-compose.cloud.yml -f docker-compose.relay.yml up -d --build
```

The additional listener binds to loopback on the host. Keep the usual Cloud account site on its own upstream. Send wildcard traffic exclusively to the Relay listener, preserving the hostname. Example Nginx configuration follows. Change certificate paths to your managed files.

```nginx
# http context
limit_req_zone $binary_remote_addr zone=relay_clients:10m rate=20r/s;
server {
    listen 443 ssl;
    server_name *.relay.example.net;
    ssl_certificate /etc/nginx/tls/relay/fullchain.pem;
    ssl_certificate_key /etc/nginx/tls/relay/privkey.pem;
    access_log off;
    client_max_body_size 16m;
    location / {
        limit_req zone=relay_clients burst=60 nodelay;
        proxy_pass http://127.0.0.1:8790;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header Cookie "";
        proxy_buffering off;
        proxy_request_buffering off;
        proxy_read_timeout 75s;
        proxy_send_timeout 75s;
        proxy_next_upstream off;
    }
}
```

Disable request recording, caching, analytics and automatic retries at other proxies too. Only the fixed Relay endpoints are served. The listener has no arbitrary target URL, general API forwarding, login, shell or admin endpoint. Long polls and in-flight jobs are process-local. Use one instance until there is shared routing or deterministic host affinity. Validate on disposable installations first, including a blocked role, a revoked device, a replayed decision and a disconnected server. No DNS, certificate or live proxy changes happen when you pull the code.

## Tunnel routing and rollback

When using a Cloudflare Tunnel, publish the wildcard to the separate Relay listener on the connector's loopback interface. If the app and tunnel run on separate machines, provide an authenticated, encrypted private hop between them. Preserve the original hostname and ensure the catch-all follows existing named routes. Bypass caching and disable request replay and body logging. Keep private management ports inaccessible publicly.

Cloudflare [Universal SSL coverage](https://developers.cloudflare.com/ssl/edge-certificates/universal-ssl/limitations/) on a full zone includes first-level subdomains. A route under `*.relay.example.org` needs matching certificate coverage beyond `*.example.org`. Before using a zone-wide wildcard, review all existing names and get approval for routing unmatched subdomains. Keep explicit DNS records and named tunnel routes intact. Avoid parent-domain session cookies.

Check `/api/ready` and `/api/meta` on the account site before and after the release. Verify the pinned revision and `/api/relay/status` on Cloud. Check a new pairing from a separate authorized test installation, a signed-in read, rejection after revocation and ordinary downloads. A successful DNS lookup alone cannot verify pairing. If verification fails, remove only the newly added wildcard route and record, restore the previous private forwarding configuration and redeploy the saved Compose configuration and image versions. Preserve the database, secrets and existing services. Confirm the ordinary site and downloads still work.
