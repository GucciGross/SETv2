# Recover an independent SET relay

An owner chooses the new operator. This kit contains a Linux image, its pinned identity, configuration examples and a local CLI. It contains no route volume, tokens, workspace database, DNS account or TLS material. It restores the listener. Each owner must pair again. Keep the old installation and a local workspace session available.

## Verify before running

Use a separate trusted Docker host with Node 22, Docker Engine, Compose v2, the platform in `relay-kit.json` and space for the image and a new volume. Copy the whole kit in binary mode. Check the recorded source revision and whether local modifications were included. Compare the digest of `SHA256SUMS` against the value saved separately at preparation, then verify every file **before executing the scripts**. Checksums alone cannot establish who sent the files.

```sh
sha256sum SHA256SUMS
sha256sum -c SHA256SUMS
node recover.mjs verify
node recover.mjs up relay.example.org
```

Use an unused project and port. The defaults are `set-relay-recovery` and `127.0.0.1:8790`. To change them export `SET_RELAY_PROJECT=set-relay-reserve` and `SET_RELAY_EDGE_PORT=8791` consistently for every command. Use a fresh volume with a single replica. The start command rechecks all files, loads the image, compares its layers and runtime configuration, and starts with pulls and builds disabled. Stop on any mismatch and get a verified copy. No package manager, checkout, registry login or build is needed.

## Connect and confirm

1. Plan DNS for both `relay.example.org` and `*.relay.example.org` pointing at the HTTPS proxy. Supply a trusted certificate covering both, separately. Adapt `Caddyfile.example` for the real names and loopback port. Preserve Host and SNI. Publish only HTTPS, disable caching, retries and access logs, and allow long polls. The operator can read browser and MCP requests.
2. The relay can start offline. Remote use requires working DNS and HTTPS from clients **and** the workspace server. From the private installation use `node scripts/ops/relay.mjs check https://relay.example.org` and check the same endpoint from the server container. Expect status at `/api/relay/status` and 403 with no-store for a random unpaired subdomain. A bare root 404 is normal.
3. Keep local access open. Each owner disconnects the previous workspace under **Settings → Remote access**. With helper-managed settings, run `node scripts/ops/relay.mjs off` then `node scripts/ops/relay.mjs on https://relay.example.org` on the workspace host. For manual settings use the original configuration mechanism. Preserve the workspace project, environment and overlays. Recreate only the server with `docker compose up -d --no-deps server`. Verify local `/api/ready`.
4. In a private terminal on the new operator, run `node recover.mjs code`. The owner enters the one-use code privately in the workspace. Codes expire after ten minutes. Pair one workspace at a time. Enable only authorized channels and role grants. Verify Online, a permitted read and a revoked device. Reconnect clients with the new route. When the old operator returns revoke stale routes there too.

## Diagnose and roll back

- If the status endpoint fails, check proxy routing, the loopback listener, certificate chain, hostname, port and DNS from the workspace. A self-host workspace does not serve the operator status API.
- If status succeeds but the wildcard fails, resolve a fresh subdomain. Check wildcard DNS, IPv6 destinations, certificate coverage, SNI and unchanged Host. A redirect, cached success or generic proxy denial fails the route check. If polls drop, check idle timeouts, outbound HTTPS and client trust.
- Use `node recover.mjs list` and `node recover.mjs revoke <route>` privately to retire a route. Stop only this project with `node recover.mjs stop`. Repeat `up` with the same project and domain to resume its volume. Do not attach old route data to a new operator.
- To return to local access, have owners disconnect, run the workspace helper's `off` command or clear the manual settings, and recreate the workspace server as above. Verify local readiness and a failed remote read. Revoke remaining routes at each operator and stop the spare listener. No failover or reassignment happens automatically.
