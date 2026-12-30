# Encrypted backup and recovery

Use this procedure for a self-hosted SET installation with the standard Compose database and named local volumes. Read it once before you stop the server. Reserve a maintenance window long enough to read the database and files multiple times. Try it first with fictional accounts.

## Check your installation

From the installation root, use Node 22, local Docker Compose and [age and age-keygen](https://github.com/FiloSottile/age). Substitute the actual project name for `set-local`. Use the original Compose files and environment whenever you control services.

```sh
project=set-local
git rev-parse HEAD
docker compose -p "$project" images
node scripts/ops/snapshot.mjs status "$project"
```

Record the source revision, image IDs, profiles, migration and storage locations privately. Keep the exact images available, for example with [docker image save](https://docs.docker.com/reference/cli/docker/image/save/). A new build of the same commit can have different dependencies. The restore command checks both server and database image IDs.

| What to protect | Where it lives |
| --- | --- |
| Accounts, permissions, private notes, revisions, courses, receipts, memory, issues, events and canvases | PostgreSQL in `db_data` |
| Local uploads, source files, H5P libraries and content, captures and server keys | `server_data` mounted at `/app/data` |
| Operator secrets, original `JWT_SECRET`, custom keys, certificates, model files and deployment overrides | Secure storage under your control, separate from this backup |
| Remote objects and version history | The configured [private bucket](ATTACHMENT_STORAGE.md) and its own backup |
| Unsent edits on a device | That browser or device until the server confirms a save |

Check the free space on the destination as well as the server. Status shows the data filesystem and the current database size. Leave room for indexes, temporary files and the uncompressed archive. In Community, owners can see a coarse free-space range and where this workspace puts new attachments under **Settings → System health**. Open **What to back up** for the standard Docker volumes. Older files and other workspaces may use different storage. Check installation status and the actual mounts before taking a snapshot.

If `bucketFiles` is nonzero, stop here. Pause writers and back up the database, volume, secret configuration and object versions together with your storage operator. Verify every object against the saved inventory. The [separate recovery rehearsal](../scripts/qa/recovery/README.md) shows this with a disposable private bucket. The local command also excludes external databases, custom mounts, Redis, certificates and host configuration. Never use it for Cloud or as an export to give a workspace member.

## Make a snapshot

1. Store a recovery identity on protected media. Keep a second protected copy separately. To create a new identity, run `age-keygen -o "$identity"` once with a new path. Use only the public recipient on the backup machine. Keep the identity out of scripts and shell history.
2. Ask people to finish edits. Pause scheduled jobs, inbound traffic and all writers. Stop optional research and channel services if present. Leave only the database and services that cannot write to it or the data volume. Keep the deployment under exclusive operator control through verification.
3. Choose a new directory outside the installation. The parent must exist. These commands assume the base profile. Supply your public recipient in `SET_BACKUP_RECIPIENT`.

```sh
umask 077
mkdir -p "$HOME/set-backups"
backup="$HOME/set-backups/$(date -u +%Y%m%dT%H%M%SZ)"
docker compose -p "$project" stop server
node scripts/ops/snapshot.mjs create "$project" "$backup" "$SET_BACKUP_RECIPIENT"
```

4. Save the printed manifest fingerprint in a separate trusted record. If capture fails, treat the directory as incomplete. Check disk space, file integrity, database clients, container ownership and the public recipient. Use a new directory on retry.
5. Resume only the services you stopped after capture. On the base profile, run `docker compose -p "$project" start server`. Check `/api/ready`. Transfer all three encrypted files to protected backup storage. On the recovery machine, set `identity` to the private identity file, `backup` to the copy and `fingerprint` to your separately recorded value. Run `node scripts/ops/snapshot.mjs verify "$backup" "$identity" "$fingerprint"`.

The command streams a custom PostgreSQL dump and a compressed tar archive through age. It checks the stopped server, other writers and database clients before and after capture. It compares public table contents, sequence values, file paths and file digests. It checks committed local file references against the database. The encrypted manifest is written last. These checks cannot detect every transient outside writer. Keep writers stopped throughout capture.

### If verification fails

- **Manifest differs** means the recorded fingerprint and the manifest do not match. Check the date and the fingerprint you saved separately. Never replace the trusted fingerprint with a new value from the suspect copy.
- **Could not open the backup manifest** means you should check that age is installed, the recovery identity matches, and the files are readable.
- **Could not verify** identifies the archive to check. Retrieve an intact copy from that same backup. Never combine archives from separate captures.

Keep the failed copy offline and preserve the source. Run `verify` again before any restore. With Node 22 and age installed, `node --test scripts/ops/snapshot.test.mjs` exercises these failures using disposable files. Use the [employee agent example](../scripts/qa/connected/README.md#run-the-employee-agent-example) to test the actual linked data on a separate target.

## Rehearse a restore

**Use a new installation and new project.** Keep the original volumes intact. Isolate the recovery machine from users and external networks. Restored credentials, integrations and pending deliveries can still be active. A loopback bind alone does not stop outbound traffic. Accept only backups you made and controlled. [PostgreSQL restore](https://www.postgresql.org/docs/16/app-pgrestore.html) runs code from the source database.

1. In a fresh checkout of the recorded revision with no existing `.env`, choose two unused loopback ports. Compose reserves both even when TLS is off.

   ```sh
   SET_PORT=19080 SET_TLS_PORT=19443 bash scripts/init-env.sh
   ```

2. Restore the original encryption and signing keys privately, including `JWT_SECRET`. Keep the fresh password for the new local database. Set `APP_URL` and `WEB_ORIGIN` to the isolated address. Close registration and disable external integrations. Do not copy live connection strings into the drill.
3. Load the saved images. In a private Compose override, set `image` for `server`, `db`, `web`, `redis` and `intelligence-local` to the exact local tags from the recorded images. Confirm the image IDs, project and new volumes. Use an unused project name. Run from the checkout root. For the [private VM kit](../deploy/community-vm/README.md), keep its `dc` function and image lock throughout.

   ```sh
   target=set-restore-test
   dc() { docker compose -p "$target" -f docker-compose.yml -f "$image_override" "$@"; }
   dc create --no-build --pull never
   dc up -d --no-deps --no-build --pull never db
   dc exec -T db pg_isready -U set -d set
   node scripts/ops/snapshot.mjs status "$target"
   node scripts/ops/snapshot.mjs restore "$target" "$backup" "$identity" "$fingerprint"
   ```

4. Wait for the database to be ready before running the status and restore commands. Restore verifies both payloads before writing. It requires an empty public schema, an empty data volume and a server container that has never started. It extracts the data volume and loads the database in one database transaction. Filesystem changes are outside that transaction. A failure can leave a partial target. Leave it offline and use a fresh project for another attempt.
5. After the inventory matches, confirm outbound isolation again. Run `dc up -d --no-build --pull never`. Check `curl -fsS http://127.0.0.1:19080/api/ready` and sign in with a designated test account. Check the original workspace ID, an earlier note revision, a link and an image. Check a canvas version, an issue decision, a superseded observation and the current approved release. Compare learner results. Check a denied account and a revoked credential.
6. Stop and restart the isolated installation and repeat the checks. Record the date, duration, missing items and any unauthorized access. Stop the drill with `dc stop`. Keep the original data and keys until you resolve discrepancies. Verify the protected off-host copy on a schedule.

## Upgrade or roll back

Take and rehearse a snapshot before an upgrade. Keep the previous images. Rebuild the API and web app together under the original project, with the same volumes and overrides. The server applies new migrations on startup. Check readiness, existing assignments, H5P and access boundaries before admitting users.

If your installation predates the snapshot command, use the command and its helper directory from the reviewed target checkout. Stay in the original installation root. For example, with `candidate` set to the absolute path of that checkout, run `node "$candidate/scripts/ops/snapshot.mjs" status "$project"`. Use the same absolute command path for capture, verification and the separate restore. Keep the original application and database images for the restore.

The release candidate `v2.2.0-rc.1` uses local files and has no stored file digests. The snapshot checks each referenced file path and size, hashes the volume and compares it at restore. It cannot detect damage that already existed at capture if an older file retained the same size. Starting at migration 111, the command also checks any stored digest and refuses installations with bucket files. See the [release upgrade rehearsal](../scripts/qa/connected/README.md#check-a-release-upgrade).

If verification fails, pause new writes. Preserve the failed state for diagnosis. Recover the last verified snapshot into a separate installation with its matching images. Reconcile any writes after the backup before you decide to redirect traffic. Avoid downgrading a binary over a newer schema or removing volumes.

The legacy `scripts/ops/restore.sh` overwrites the target. It cannot read an encrypted snapshot. Use the matching legacy process only on a disposable copy of a trusted legacy archive.
