# SET Connect preview

Use synthetic data for testing. This preview has not had an independent security review.

## Pair an iPhone

1. Sign in to a self-hosted SET workspace in the browser. Open Home → Connect iPhone → Show QR and code.
2. In the SET app choose Self-hosted → Scan dashboard QR, then confirm your server address. Expo Go needs its separate Metro launch QR first. Keep the computer awake and allow the phone to access the local network.
3. If the phone already knows the server's trusted HTTPS address, enter that address and choose Use dashboard code. Type all eight digits. The code and QR share a single two-minute invitation. Using one invalidates both. Closing the dialog asks SET to cancel it.
4. Find trusted devices in the same dashboard dialog. Sign out removes that device's access. Each pairing covers one workspace for up to 90 days. Switch or add server keeps the device credential in iOS secure storage. Signing out while disconnected can only clear it locally. Revoke it from the dashboard too.

Standard pairing includes Ask, shared Search, the maintenance queue and index status. For a personal device, select **Full Intelligence for this invitation** before generating the QR. For an existing pairing, open **Trusted devices**, match the first eight device ID characters shown in the app and turn on **Full Intelligence**. Tap **Refresh permissions** on the iPhone. The server checks this grant on every request.

Full Intelligence allows Search to include the user's authorized restricted and linked notes and enables revision feedback. Workspace owners can also verify or supersede sources, register providers and change the models that process shared content. Review the provider before enabling it. Turn the switch off to restore standard access.

Device access follows current membership and session version. Revocation blocks subsequent online requests. It cannot remotely erase offline copies. The paired API supports listing workspaces within the grant, pages, captures, Markdown changes, tasks, activity, agent listings and uploads up to 5 MiB. Push registration is unavailable over this channel.

## Direct connections

Set SET_CONNECT_PUBLIC_URL to an HTTPS origin that the phone can reach. If absent, the dashboard can use its own HTTPS origin in the QR. An address reachable only at home will still be local. Set SET_CONNECT_LOCAL_URL for a preferred LAN origin. Use origins without trailing slashes. Recreate the server after changing environment variables and pair again to pick up changed addresses.

For the optional LAN bridge, keep the ordinary SET web port on loopback. With Node 22 and the server lockfile dependencies installed, run the following on the host using its actual private IPv4 address and SET web port. Pass the same local URL to the Docker server.

    SET_PORT=8080 SET_CONNECT_LOCAL_URL=http://192.168.1.10:47963 node scripts/connect-lan.mjs

Allow that port only on the trusted private LAN. Do not forward it on your router. The bridge accepts server info and encrypted RPC only. Use the dashboard QR to pin the server key on this route. Manual pairing requires HTTPS. With an HTTPS origin the helper only advertises that server via Bonjour. Native iOS builds can browse _set-connect._tcp. Expo Go uses QR or manual HTTPS. Bonjour results are hints and never authorize a device.

## Optional relay

The server initiates outbound long polls. A separate relay can deliver opaque requests without general access to the home network. The phone tries LAN, direct HTTPS, then relay, preferring a successful route for 30 seconds. Writes probe a direct route before sending when alternatives exist. Check the result of interrupted writes before retrying.

For a private evaluation, generate one random 32-byte lowercase hex token per server using a secret manager. Keep SET_CONNECT_RELAY_TOKEN on the SET server. Compute the route ID as lowercase SHA-256 of the token's 64 ASCII characters, without a newline. Give the relay only a comma-separated list of approved route IDs in SET_CONNECT_ROUTES. Treat IDs as private routing metadata. Do not log request paths, credentials, invitations or bodies.

Run the separate relay with `docker compose -f docker-compose.connect.yml up -d --build connect-relay`. Its default bind is 127.0.0.1 on port 8787. GET /health checks the relay process. For remote use, configure a dedicated HTTPS reverse proxy with timeouts above 65 seconds, request limits, rate limits and no caching. Set SET_CONNECT_RELAY_URL on the SET server to that HTTPS origin. No SET database or login secrets belong on the relay. An internal http://connect-relay:8787 connector is supported for isolated Docker tests only and is omitted from phone invitations.

The QR carries a server public key and single-use random secret. The phone generates its own key pair. Requests and replies use TweetNaCl box with random nonces. The server checks request time, request IDs, workspace scope and an operation allowlist. Keep both clocks synchronized. Rotating the server JWT secret changes its key and requires pairing again. The relay can see route IDs, IPs, device public keys, sizes and timing. This protocol has no forward secrecy. Relay jobs are in memory and expire if unanswered.

Before offering a hosted service, review the protocol, abuse controls, connector enrollment and key rotation. Test a signed iPhone build on cellular with Wi-Fi disabled, verify device revocation, then return to LAN. A successful local simulation does not validate cellular access.
