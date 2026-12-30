# Move an existing SET installation

**Hold traffic until the source, customer, edition and restore are verified.** Use this runbook for a whole installation. Moving one tenant out of a shared service requires a separate approved plan. Never copy other tenants to a customer VM.

## 1. Identify the source and freeze the release

Trace the existing customer URL through the approved ingress inventory to the serving deployment, primary database and storage account. Confirm with the service owner. Record the following in a restricted change ticket. A checkout, test VM or working login on a different origin cannot identify production.

| Source to record | Destination and proof |
| --- | --- |
| Host, project, effective edition/exposure, original Compose files in order, profiles, replica and worker list, images and architecture | Same edition, endpoints, image IDs and capabilities. Keep source stopped but recoverable after transfer. |
| PostgreSQL cluster, database, major, extensions, roles, locale, migrations, size and tablespaces | Standard local `db_data` at `/var/lib/postgresql/data` on db. Restore the whole database. Include users, sessions, OIDC, seats, billing and usage ledgers, memberships, ACLs, integrations, grants, private and shared notes, revisions, search indexes, chunks, vectors, observations, procedures, progress, H5P, issues, canvas, receipts, cursors and audit events. Compare every table and sequence. |
| Every server and worker mount, owner, size, encryption and snapshot ID | Standard `server_data` at `/app/data`. Include uploads, source files, captures, H5P content/libraries and keys. Compare paths, sizes, digests and committed references. |
| Every historical bucket, prefix, object version, encryption key reference and external index | Retain private access, version history and checksums. Include files from earlier storage settings. Rebuild derived indexes only after checking their authoritative source. Preserve proprietary index data if it cannot be rebuilt. |
| Redis role, pending work, relay, queues, cron, webhooks and connector offsets | Standard Redis event bus restarts empty. Drain clients and resume from durable records. Any persistent queue/cache or external scheduler needs its own capture and replay plan. |
| Secret manager references, identity providers, certificates, proxy, original public origin, network ACLs and backups | Preserve signing and encryption material, session versions, OAuth redirects, webhook verification and client trust. Keep secrets and private proofs outside Git, support logs and the kit. Confirm provider-bound secrets can decrypt. Require owner reauthorization for nonportable bindings. |
| Devices with unconfirmed saves | Sync before freeze. Keep their profiles intact. Server backups exclude unsent edits. |

From the **confirmed installation directory**, use the original Compose command as `dc`, with the original project and overlays. Use a clean shell with tracing off. Do not print environment values or rendered configuration.

```bash
set -euo pipefail
umask 077
dc config -q
dc config --services
dc ps --services --status running
for id in $(dc ps -aq); do
  docker inspect --format '{{.Name}} {{.Image}} {{range .Mounts}}{{.Type}} {{.Name}} {{.Destination}} {{end}}' "$id"
done
dc exec -T server node -e 'console.log(process.env.SET_DEPLOYMENT_MODE,process.env.SET_EXPOSURE)'
dc exec -T db psql -XqAt -U set -d set -v ON_ERROR_STOP=1 <<'SQL'
BEGIN READ ONLY;
SELECT current_setting('server_version'), pg_is_in_recovery(), pg_database_size(current_database());
SELECT extname,extversion FROM pg_extension ORDER BY 1;
SELECT count(*),max(name) FROM public._migrations;
SELECT count(*) FROM public.files WHERE object_store IS NOT NULL;
SELECT count(*) FROM public.attachment_stores;
COMMIT;
SQL
```

For external PostgreSQL use the approved read-only service connection instead of `dc exec`. Confirm the server actually uses that primary. Check bind paths and overrides privately. Stop on unknowns, standby, missing objects, insufficient space or incompatible schema. Record time sync on both hosts. Never point a rehearsal at a live dependency.

**Choose the route before copying anything.**

* Only use sections 3–4 for standard local Community with matching server and DB IDs, no external dependencies and a compatible private origin. Keep [the pinned VM kit](../deploy/community-vm/README.md) unchanged. Never run first registration for a move.
* For [Cloud](CLOUD_LAUNCH.md), preserve the runtime target, `docker-compose.cloud.yml`, original overlays, managed gateway if enabled, billing enforcement and signed webhook path. Verify `SET_DEPLOYMENT_MODE`, `SET_EXPOSURE`, `APP_URL`, `WEB_ORIGIN`, `SET_TRUST_PROXY`, `JWT_SECRET`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `SET_CLOUD_PRICE_ID`, `SET_CLOUD_MULTI_PRICE_ID`, `SET_CLOUD_MULTI_WORKSPACE_LIMIT`, enterprise operator settings, OIDC, SMTP and gateway references against the source. Hosted Community also needs its own exposure and provider configuration. The private kit blocks outbound integrations.
* For Cloud, custom mounts, external DB, remote objects or additional writers, **stop before the local snapshot commands**. Require the infrastructure owner’s tested commands for an encrypted, coordinated backup of the primary including roles, all file stores, keys, queues and object versions under the same freeze. Restore to isolated clones with original permissions. Compare full row/sequence digests and file inventories including version-specific byte hashes. Require a separate off-host recovery copy, verified decryption and sections 2 and 5. No generic local command covers this topology. See [storage](ATTACHMENT_STORAGE.md) and [recovery limits](RECOVERY.md).
* If revisions differ, restore with original images first. Test an upgrade on a **separate clone** using the [upgrade exercise](../scripts/qa/connected/README.md#check-a-release-upgrade). SET applies ordered migrations under an advisory lock at server startup. Review every intervening file. Do not combine an unqualified upgrade with a move or run older images on upgraded volumes.

## 2. Verify the existing account privately

An authorized operator must match the customer's verified login record to the immutable SET user UUID and each workspace UUID. For SSO check the original issuer and subject. For password login use the existing verified account record. Never infer identity from a display name, request a password, sign in as the customer, reset credentials, issue an invitation or start checkout.

Confirm the effective role, restrictions and login methods. In Cloud, independently match the paying workspace and existing customer/subscription IDs against the authorized read-only billing record. Check plan, paid-through time beyond the window, cancellation, linked seat ordering and limits, credits and event receipts. For enterprise check contract and invoice mapping. Resolve pending changes before release. The active-space view reflects local state only. Do not create or replay a charge.

Use a private directory `proof` outside the installation, mode 0700. Place canonical lowercase UUIDs in separate mode 0600 files named `user` and `space` with **no newline**. Use one directory per pair. Set `ops` to the reviewed operator checkout containing the SQL, separate from the frozen app. Set `edition` to the independently confirmed `community` or `cloud`. Run this function on each side from the app directory. Use a role with complete read visibility. Keep hashed selectors and results private.

```bash
check_account() {
  local schema user space
  schema=$(cd server/sql && printf '%s\n' *.sql | LC_ALL=C sort | sha256sum)
  user=$(sha256sum < "$proof/user")
  space=$(sha256sum < "$proof/space")
  dc exec -T db psql -XqAt -U set -d set -v ON_ERROR_STOP=1 \
    -v schema_hash="${schema%% *}" -v user_hash="${user%% *}" \
    -v space_hash="${space%% *}" -v edition="$edition" \
    < "$ops/scripts/ops/continuity.sql"
}
check_account > "$proof/preflight"
```

The read-only transaction checks migration names, active membership, coverage and index validity. It returns table counts and one digest covering the user, OIDC links, workspace, effective membership, billing link, payer and contract. Community with billing rows requires manual review. The check scans tables and can time out. Run on an approved copy or during maintenance. Discard partial output on error. It cannot validate an external identity provider, prove login or replace full snapshot comparison.

## 3. Rehearse, then repeat during the final outage

Reserve a window based on measured freeze, capture, transfer, restore, validation and rollback times. Agree on a go/no-go deadline that leaves time to restore routing. Record UTC boundaries, operators and the last accepted event cursor for each consumer. Require a successful isolated rehearsal before the final freeze. Use **new** backup paths and empty projects for each attempt.

1. Finish device sync. Put ingress in maintenance for HTTP, WebSocket, SSE, API, MCP, upload and direct routes. Close existing sessions at the edge. Return retryable failures for incoming webhooks. Never acknowledge unprocessed events. Drain jobs and fence every other replica, scheduler, connector and write path, including automatic restarts. Keep database access exclusive.
2. On the standard five-service source, run from its installation using its own `dc`. Confirm the status shows the expected local database, storage and zero bucket files. Use a protected backup parent and a previously verified age public recipient. Hold the recovery identity separately.

```bash
node scripts/ops/snapshot.mjs status "$project"
dc stop web server
check_account > "$proof/frozen"
backup="/protected/set/$(date -u +%Y%m%dT%H%M%SZ)"
node scripts/ops/snapshot.mjs create "$project" "$backup" "$SET_BACKUP_RECIPIENT"
```

3. Record the printed manifest fingerprint independently. Copy `database.dump.age`, `data.tar.gz.age` and `manifest.json.age` to protected off-host storage. Transfer the private proof separately. Verify the **copy**. For a rehearsal, resume only the original source after capture. During the final move keep the source fenced. Never reuse rehearsal data for the final transfer.

## 4. Restore offline

Prepare a new path, unique project and unused private port on the target. Follow [kit verification and configuration](../deploy/community-vm/README.md#receive-the-offline-kit) through `dc config` only. Preserve the original `JWT_SECRET` and application keys privately. Use the target's fresh `POSTGRES_PASSWORD`, registration closed, original trusted hostname and matching TLS certificate. Isolate ingress and egress. Never start the app on an empty database. Set `backup` to the copied archive directory, `identity` to the protected age identity path and `fingerprint` to the independently held value. Define section 2's function again.

```bash
node scripts/ops/snapshot.mjs verify "$backup" "$identity" "$fingerprint"
dc create --no-build --pull never
dc up -d --no-deps --no-build --pull never --wait db
node scripts/ops/snapshot.mjs restore "$project" "$backup" "$identity" "$fingerprint"
check_account > "$proof/restored"
cmp "$proof/frozen" "$proof/restored"
```

Restore uses a single PostgreSQL transaction. Files restore separately. Treat **any** failure as an incomplete installation. Preserve it for diagnosis and repeat in empty storage. Require matching table contents, sequences, file digests, migration history, account proofs and access for every selected pair before starting the server. Compare privately, without printing rows. Recheck coverage immediately before reopening.

## 5. Validate, switch once, or roll back

Server startup may write even with ingress closed. Record this boundary. Use an authorized existing test account only. Keep all provider delivery, payments and notifications fenced during rehearsal. Use a trusted CA, the intended hostname and a private IP override before changing routing.

```bash
dc up -d --no-build --pull never --wait --wait-timeout 180
dc ps
curl -fsS --resolve "$host:443:$private_ip" "https://$host/health"
curl -fsS --resolve "$host:443:$private_ip" "https://$host/api/ready" |
  node -e 'const r=JSON.parse(require("fs").readFileSync(0)); if(!r.ok || r.state!=="ready") process.exit(1)'
```

* Sign in through the original method. Confirm unchanged account and workspace IDs, role, permitted workspace, private-note search, older revision and file digest. Check denied access as a separate restricted tester. Never use customer content as a smoke fixture.
* On pre-approved test records, check current and previous procedure editions, score, draft, activity, issue evidence and canvas history. Check current-only memory recall against the expected source revision. Confirm scoped API and MCP access, denied tools and an already revoked grant. Preserve installations, event cursors and deduplication keys. Do not mint replacement tokens automatically.
* Require the customer's section 2 proof and independent entitlement check. The customer uses their usual login themselves for final confirmation. No new account, paywall, new checkout, duplicate entitlement or missing history is acceptable. Keep acceptance pending if self-login cannot be confirmed.
* At the decision deadline, stop on any discrepancy. Otherwise record approval, fence the old endpoint including cached DNS routes, then move the **single** upstream to the new private address. If DNS must change, use the authorized ingress procedure and retain the old record for rollback. Verify certificate, origin, websocket upgrades, streaming and readiness through the normal route. Open traffic only to the target. Enable each approved job and consumer once. Reconcile delayed events by original IDs and receipts. Monitor sign-in failures, authorization errors, HTTP 5xx, queue lag, billing events, free space, WAL and backup freshness. Keep the old instance and encrypted off-host copy until formal acceptance and retention approval.

**Rollback.** Close all routes and fence the target first. In its directory use `dc stop` for the standard stack. Preserve both copies. If no new durable changes occurred, in the original directory use `dc start server web` with the original project and remaining services running. Repeat readiness and canary checks, restore the recorded upstream, then resume only the original jobs.

If the target may have written, keep maintenance active. Capture a second consistent encrypted snapshot there before switching back. Compare changes since freeze including startup jobs, uploads, deletions, identity changes, grant revocations, training receipts, billing ledgers and provider event IDs. Prefer repairing forward or restoring the latest complete state on a compatible isolated host. If both sides accepted writes, reconcile by stable IDs, base revisions and idempotency receipts with the owners. Require reviewed conflicts, matching file hashes, fresh account proofs and one active writer before reopening. Never overwrite a newer database, blindly replay billing actions or down-migrate in place.

## Evidence and limits

The Linux amd64 Community kit used application `56aabbee2363636e0bd0288a88e71b2610f40a5b` and operator baseline `8a3898bcd6f713b42cac3db520761ec9df9c8e59`. SHA-256 of `SHA256SUMS` was `13c3fb40ce0acd9ad0203e028faaea1a01eaf1312a6bdd5fa08d1b9188318752`. Verify the six files and all five Docker image IDs per the VM guide. These are local image IDs, not registry manifest digests.

Verified SHA-256 values for the original kit follow. Authenticate the independent manifest fingerprint before loading.

```text
VM_WEB_IMAGE 16c80ce2121b6d60c8313d9b5fc2523eec83a1b5f84ac27bc9730eca688f0938
VM_SERVER_IMAGE f00a15cc7fafb418e2c25e49ca645e5ca1ee78b060a25f60f135ff74852d06b3
VM_INTELLIGENCE_IMAGE e814ffe2ed5d0ef81f17c8a54c833c48f0f9ec1ebc304630ee1b763d48bfa118
VM_DB_IMAGE e6d8e5e37ceb25639628e11ca011b90ff6f2b7beb9c2698b2575f3b0038a4c30
VM_REDIS_IMAGE 7f7d30b7fdd09467bac58198a1f166dd69789d348d4fe859cccb20e0cf287fbe
REVISION d7f9c081849dce8055f3b936998cf0c71caa38621905318d7e41629c27630f1e
source.tar 1fcefd217f900397ef3b4183b493e0cad557f499c10e7f716e63699cd404e3d5
vm.yml f57934f04aa4091a767d84c14c8bb6c7709a6e9cd003e1d85187e9fc10c6542c
images.env 05713d3b3bb24b7983094d622de0b254c4b1a42c38a0cecf2c33ed80bad40245
images.tar 4d8c3344633d8717a557c96027b2216de9d209456e0c4c17812f1ed873959462
```

On 2026-12-30 two synthetic encrypted transfers to separate empty projects passed over loopback HTTPS with the pinned images. The first target stopped and the original source resumed with the original password, session, API token, note revision and private body search intact. The second used the [connected recovery fixture](../scripts/qa/connected/recovery.py), four users and seven memberships. Both offline proofs matched. The original MCP and API tokens worked after restore. Checks covered private file bytes and denials, ZIP export, history, two procedure editions, score and draft, H5P, corrected memory, accepted issue and two canvas versions.

Read-only checks used 133 migration names through `200_note_import_undo.sql`. Synthetic transactional SQL cases accepted direct, linked Multi and enterprise coverage. They rejected missing or expired coverage, lost allocation, suspended or mismatched membership, unknown edition, Community with billing rows and migration drift. These cases exercised PostgreSQL views only. See [earlier regression and upgrade evidence](STANDALONE_ACCEPTANCE.md). No real customer identity, provider, billing action, production topology, VM load, DNS change or signed device was validated by this drill.
