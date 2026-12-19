# SET Cloud Relay

Relay is free and optional. Leave the two Relay variables empty to keep local, VPN or direct HTTPS access. A workspace can use Relay without an active Cloud subscription, prepaid credit or a payment method. The self-hosted server must be running and online. Sleep, shutdown or a network outage stops remote access.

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

Only **Cloud** serves `GET /api/relay/status`. A 404 there on a self-host is expected. For local status, open **Settings → Remote access** or use a signed-in member's session for `GET /api/spaces/:spaceId/relay`. An unpaired workspace returns `link: null`. After pairing, wait for `link.state` to become `Online`.

## Pair a workspace

1. Ask your Cloud operator for the account origin and the dedicated Relay domain. Use only an operator you trust. Add both values to the self-hosted `.env` and recreate the server with your usual Compose files. Keep your existing `APP_URL` and `WEB_ORIGIN`. Example values follow.

   ```dotenv
   SET_RELAY_CLOUD_URL=https://cloud.example.org
   SET_RELAY_DOMAIN=relay.example.net
   ```

2. In your Cloud account, open **Settings → Remote access** and create a pairing code. On the subscription screen, expand **SET Cloud Relay · Free**. A code expires after ten minutes or its first use. Creating another replaces the previous code.
3. As an owner, open **Settings → Remote access** on the local installation and paste the code. Check that the new workspace address ends with the expected domain. Allow about 20 seconds for the first heartbeat. No inbound ports are required on the self-host.
4. Enable only the channels you need. All four start off. In **Role studio → Cloud Relay**, grant individual channels to roles or members. Owners inherit these permissions. Editors and viewers need explicit grants. A separate **Manage remote access** permission allows channel changes, device revocation and activity review. Pairing and disconnecting the workspace remain owner actions.

| Channel | How to connect | Local checks |
| --- | --- | --- |
| Browser | Name the device, create a browser code and enter it on the paired HTTPS site. Codes last ten minutes and work once. The tab holds a session for up to 30 days. | Active membership, session version and browser grant. Page edits check authoring rights, collection restrictions and the page revision. Work decisions check the recipient, current version and agent policy. |
| Mobile | Grant both Mobile and SET Connect. Scan a fresh QR in SET Connect to pick up the route. Use the phone controls to review or revoke a device. | Encrypted SET Connect envelopes, device key, workspace binding and current permissions. The short numeric code is local only. A configured standalone Connect relay remains the fallback when Cloud Relay is off. |
| Slack | Keep the [Hermes plugin and signed binding](HERMES_SLACK.md). For remote Hermes set `SET_ORIGIN` to the paired origin. For links enable Browser too. | Owners can approve requests. Other members need **Use SET in Slack** for their personal workspace card. Remote access also requires **Use Slack through Relay**. Slack actions check the signature, time, nonce, team, member, DM and version. Open long approvals in the browser to read the entire request. |
| MCP | Use `https://<route>.relay.example.net/api/mcp`. Grant both MCP and Connect MCP clients. Create a bearer key locally, or enable Browser too for OAuth consent. | Workspace and sponsor, read or write scope, MCP server setting, agent policy, tool list and live token status. Review clients in **Connections & MCP**. |

The remote browser is a focused workspace view. It includes the agent inbox, full approval details, Markdown pages, live learning paths and notebook summaries. Manage accounts, integrations, roles and personal Codex sessions locally. A Slack link identifies a destination and grants no access on its own. Older cards retain their original links. A private HTTPS address with `APP_URL` also supports Slack links for users on that network.

Relay MCP supports JSON-RPC over HTTP POST. Automatic setup uses discovery, dynamic registration, authorization code with S256 PKCE, a paired browser and explicit consent. The user can reduce a write request to read only. Check the full callback address before approving. OAuth and manually issued keys expire in 30 days. Reconnect to renew. Private draft scopes, refresh grants, batch calls and event streams are unavailable over Relay. Use direct SET for clients that need those features.

## Trust, revocation and troubleshooting

Cloud stores the account association, route, credential digests and connection timestamps. Requests wait in memory for a connected self-host. The service has no offline content cache. Cloud terminates HTTPS and can read browser, MCP and signed Slack traffic, including bearer credentials. SET Connect encrypts its payload end to end. Keep sign-in credentials, keys, pairing codes and workspace data out of logs. Avoid shared browsers. Only use devices you control.

- **Connecting** means the connector is waiting for a successful poll. Check outbound HTTPS, DNS, TLS, proxy timeouts and the wildcard hostname. Busy or offline requests can return 503. A timed-out write may have finished locally. Refresh and check its outcome before retrying.
- Revoke individual browser sessions and MCP keys in **Remote access**. Disabling either channel revokes its keys. Turning off mobile stops Cloud transport and keeps private phone pairings. Use SET Connect to remove a phone completely. Disconnecting Slack transport preserves local Hermes configuration.
- Disconnect from Cloud to invalidate the public route, or disconnect locally to stop polling and clear local Relay credentials. A workspace owner can rotate the connection by disconnecting locally and pairing again. Replace old addresses in clients and scan new mobile QR codes. If Cloud was unreachable during local removal, remove the stale entry in Cloud as well.
- Review recent activity locally. Relay keeps up to 30 days of connection and management events, with a 15-minute interval for repeat browser and MCP connections. Existing agent, approval and page history remain in the workspace. Changes to roles and suspension apply to subsequent requests. An in-flight action can finish.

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
