# SET Community on a private Proxmox VM

**Moving existing users?** Start with the [customer migration gates](../../docs/CUSTOMER_MOVE.md). Keep registration closed. This offline kit cannot replace a Cloud billing installation or provide external sign-in.

**Application** `56aabbee2363636e0bd0288a88e71b2610f40a5b` · Linux amd64 · five services · local storage. This handoff versions the operator files separately from the application. Keep this guide with the kit. No registry account, hosted model, remote relay, public domain or sibling application is required.

## Allocate the VM

Start a small pilot with **4 vCPU, 8 GiB fixed RAM and 80 GiB SSD**. Use a supported Linux guest with a private management path, accurate time and Docker Engine with Compose (`!override` requires 2.24.4 or newer), Bash 4+, GNU coreutils, curl, tar, Node 22, age and age-keygen. The guest needs no GPU or build tools. Give Docker access only to trusted operators. Keep private keys and backups outside the checkout.

| Local measurement | Result |
| --- | --- |
| Image archive / source tar | 798 MiB / 34 MiB. Five Docker image sizes sum to 2.90 GiB before layer sharing. |
| New volumes after smoke | PostgreSQL 70.6 MiB, server files 51.1 MiB. Encrypted synthetic snapshot about 11 MiB. |
| CPU / RAM | 50 authenticated note reads interleaved with 50 readiness requests in 8.89 s used about 0.08 core on average across the containers. Docker stats after the sample totaled 468 MiB. Sum of separate cgroup memory peaks was about 670 MiB. |
| Startup | Compose wait returned after 34 s on fresh storage and 31 s after restore. Check HTTPS separately. |

These are single-client observations on Docker Desktop's Linux engine, Compose 5.6.1, with images loaded. They exclude guest overhead, builds and sustained imports or inference. VM sizing is an estimate. Place Docker data on durable storage before first start. Budget for uploads, H5P, WAL, indexes, logs, two image sets and a recovery copy. Keep backup capacity off the VM. Monitor guest free space and Proxmox pool allocation, especially with thin provisioning. Expand before either reaches 75% usage. Configure bounded Docker logging before creating the containers.

## Receive the offline kit

Use a dedicated Docker daemon. Transfer the six kit files privately into a new versioned directory, for example `/srv/set/releases/56aabbe`. Obtain the SHA-256 of `SHA256SUMS` independently from the trusted operator. Stop on any mismatch. Do not source files from the kit or print resolved Compose configuration.

```bash
set -euo pipefail
umask 077
kit=/srv/set/releases/56aabbe
cd "$kit"
sha256sum SHA256SUMS   # compare with the separate trusted value before continuing
```

```bash
sha256sum -c SHA256SUMS
test "$(cat REVISION)" = 56aabbee2363636e0bd0288a88e71b2610f40a5b
docker image load -i images.tar
while IFS='=' read -r key tag; do
  test "$(docker image inspect --format '{{.Id}}' "$tag")" = "sha256:${tag##*:}"
done < images.env
mkdir app
tar -xf source.tar -C app
cd app
SET_TLS_PORT=443 bash scripts/init-env.sh
chmod 600 .env
```

Use the same image store type as the packaging host (tested with containerd). An ID mismatch blocks this procedure even if a tag looks correct. Preserve the archives and original engine details for recovery. A source rebuild can change dependencies.

## Configure privately

Keep a clean operator shell. Exported variables override Compose env files. Edit the generated `.env` privately, replacing existing entries once. Keep the generated random hex `POSTGRES_PASSWORD` and `JWT_SECRET` unchanged. Back them up in separate protected storage. Changing the database password in a file does not rotate a running database. Do not rotate the signing key during an upgrade.

```dotenv
SET_BIND_IP=<specific-private-guest-IPv4>
SET_TLS_PORT=443
SET_VM_ORIGIN=https://<private-hostname>
SET_TLS_CERT_DIR=/etc/set/tls
COMPOSE_PROFILES=
REGISTRATION_OPEN=0
MCP_ENABLED=1
```

Use a private name resolved only on the authorized network. Include the port in the origin if it differs from 443. No trailing slash. Supply a trusted matching full chain at `/etc/set/tls/set.crt` and its private key at `/etc/set/tls/set.key`. Restrict directory and key access to the operator and container. The directory mounts read-only. After renewal, recreate web and check trust from a real client. Keep time, certificate expiry and disk alerts active.

Restrict inbound TCP 443 at the VM boundary to the owner device first, then approved LAN or VPN clients. Check the restriction from outside the allowlist before admitting data. Never use a wildcard bind. Leave HTTP, database, Redis and API ports unpublished. The overlay joins only Nginx to the ingress network. It removes the host alias and keeps the backend on internal networks. Also restrict guest egress. No public DNS, port forwarding, Cloud overlay, provider keys, demo seed, mail or relay. Browser traffic still follows the device's network policy.

## Start and check

Use the same project name for every ordinary restart and upgrade. Confirm that a new installation has no existing project containers or volumes. Always run from the extracted app directory. Save the following function in the operator session. Plain Compose omits the VM restrictions. For this source archive use `cat "$kit/REVISION"` in place of `git rev-parse HEAD`.

```bash
project=set-private
dc() {
  docker compose -p "$project" --env-file .env --env-file "$kit/images.env" \
    -f docker-compose.yml -f "$kit/vm.yml" "$@"
}
dc config -q
dc config --services
dc config --images
```

Expect exactly db, redis, intelligence-local, server and web. Compare each image with `images.env`. For first registration only, set `REGISTRATION_OPEN=1` **after** isolating access to the owner.

```bash
dc up -d --no-build --pull never --wait --wait-timeout 180
dc ps
dc port web 443
origin=$(sed -n 's/^SET_VM_ORIGIN=//p' .env)
curl -fsS "$origin/health"
curl -fsS "$origin/api/ready"
curl -fsS "$origin/.well-known/oauth-protected-resource/api/mcp"
node scripts/ops/snapshot.mjs status "$project"
```

Use a client that trusts the private CA. Check the exact private port binding. Liveness alone can pass before PostgreSQL and the event bus are ready. Require HTTP 200 and `{"ok":true,"state":"ready"}`, the expected HTTPS MCP resource and migration `200_note_import_undo.sql`. The health version string is an application version. Use REVISION and the image IDs for deployment identity. On failure check free space, container state, certificate permissions and private logs. Keep logs local. Missing images require the original archive. Never fix startup by removing volumes.

## Owner acceptance before real documents

1. Register, create the intended workspace and confirm the owner role. Close registration immediately in `.env`. Run the following and verify that a fresh private window offers sign-in only. Recreating web refreshes its upstream address.
   ```bash
   dc up -d --no-build --pull never --force-recreate --wait --wait-timeout 180 server web
   curl -fsS "$origin/api/ready"
   ```
2. Save a fictional private note, search its body and export Markdown. Create a separate shared page. Add it to a Canvas, save and create a linked issue. Find it on the Work board. Check a second authorized account cannot open the private note. Provision any extra test users only inside a restricted registration window.
3. In **Connections → API**, choose **Check permissions only**, create a short-lived read-only key, test and revoke it. Confirm reuse fails. For a separately authorized private MCP client, use **Connections → Agents → Connect an MCP app**, `/api/mcp`, OAuth with PKCE, **Check access only** and **Read only**. Check `tools/list` and the workspace grant. Read-only MCP may read permitted shared content. Leave private drafts and write tools off. Revoke each installation separately. No active external client is needed for first boot.
4. For operating instructions use API 1.2 `courses:read` restricted to one path and `GET /api/v1/spaces/{spaceId}/courses/{pathId}/procedure`. Check the approved release and revision. Keep approvals and learner answers human. See [API](../../docs/CONTENT_API.md), [MCP](../../docs/MCP_AUTHORIZATION.md) and [agent workflow](../../docs/AGENT_WORKFLOW.md).
5. Restart with `dc stop` and the same start command. Check the note, attachment and issue. Complete an isolated restore below before onboarding. Record checks and IDs privately.

## Backup, update and rollback

Use the [full recovery procedure](../../docs/RECOVERY.md) with this kit's **dc** throughout. Protect `<project>_db_data` and `<project>_server_data`. Redis, certificates, environment files, external objects and unsynced drafts are outside the snapshot. Stop if status reports bucket files or nonstandard storage. A hypervisor snapshot alone does not establish recovery.

Take an encrypted backup before each update and on a schedule matching acceptable data loss. This procedure needs a write outage. Pause jobs and traffic, finish edits, exclude all other writers and keep the database running. Use an existing protected backup parent and only the age public recipient on the source.

```bash
backup="/protected/set/$(date -u +%Y%m%dT%H%M%SZ)"
dc stop web server
node scripts/ops/snapshot.mjs create "$project" "$backup" "$SET_BACKUP_RECIPIENT"
```

Record the printed fingerprint separately. Copy all three encrypted files off-host. For routine backups resume with the start command and repeat readiness. Verify on a protected recovery host with the separately held identity. A failed capture is incomplete. Keep the last good backup.

For a drill, extract the same kit again into a new path, with a different project, unused private port, isolated origin, matching certificate and fresh volumes. Restore the original `JWT_SECRET` and any application encryption keys privately. Keep the fresh database password, registration closed and no external routes. Re-establish `kit`, `project` and `dc` for the drill. Run from its app directory.

```bash
node scripts/ops/snapshot.mjs verify "$backup" "$identity" "$fingerprint"
dc create --no-build --pull never
dc up -d --no-deps --no-build --pull never --wait db
node scripts/ops/snapshot.mjs restore "$project" "$backup" "$identity" "$fingerprint"
dc up -d --no-build --pull never --wait --wait-timeout 180
```

Compare accounts, denied reads, note history, original attachment bytes, approved edition, progress, source revisions and issue state. Keep a failed restore offline. Retry only with a fresh empty target.

For upgrade, rehearse on the restored copy. Verify the next kit independently, review migration and environment changes and retain the old kit. In the maintenance window stop the old project after verified capture. Use the new app directory, matching new overlay and image lock, same original project name and securely retained configuration. Confirm volume names and database major compatibility before starting. Run the start and owner checks before reopening access. For rollback, keep the failed installation offline and restore the pre-update backup under the previous kit into a separate empty project. Reconcile later writes before any private traffic switch. Never run old binaries against upgraded volumes.

## Repackage on the build host

From a reviewed checkout with the packaging files, supply five already qualified **local** image IDs in order. For the original kit the IDs are the full tag suffixes in `images.env` prefixed with `sha256:`. Record which source and images passed together. The packer does not establish source provenance. It creates local names and saves public application code and images only. Use only images built without secrets.

```bash
bash deploy/community-vm/pack.sh "$new_directory" "$full_commit" \
  "$web_id" "$server_id" "$intelligence_id" "$db_id" "$redis_id"
```

Use a fresh directory. The emitted manifest hash identifies that package. The lock pins each service independently. The base Compose file comes from the source tar and the VM overlay is separately checksummed. Never edit a released kit in place.

**Evidence boundary.** Local loopback tests loaded the five images, checked their IDs, registered a fictional owner, saved a private note, tested a scoped grant and its revocation, checked TLS and MCP metadata, then restored the encrypted snapshot into another project and verified the exact note and closed registration. The earlier [application qualification](../../docs/STANDALONE_ACCEPTANCE.md) covers upgrade and rollback. Actual Proxmox capacity, private routing, firewall enforcement, certificate trust on owner devices, off-host recovery, live integrations and signed iPhone/iPad acceptance remain open. No VM or production tenant was changed.
