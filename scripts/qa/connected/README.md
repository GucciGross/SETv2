# Test a connected SET workspace

These tests **write** synthetic accounts, pages, private notes, assignments, decisions, connections, drafts and history. Use a fresh checkout, unused ports, a unique Compose project and new volumes on a machine you control. Do not point a loopback port at a shared server, a tunnel or a live installation. Keep email, notifications, external services, the Cloud overlay and real credentials out of the test.

## Prepare

Use the [contributor setup](../../../CONTRIBUTING.md) with Node 22, Docker Compose, Python 3 and Playwright with Chromium and WebKit. Record `git rev-parse HEAD`, the exact local diff if testing changes, the project name and the built image IDs. The example assumes an unused port 8080 and unused project `set-training-test`. Use the same explicit project name throughout.

```sh
bash scripts/init-env.sh
# In the new local .env set REGISTRATION_OPEN=1. Keep the loopback bind.
docker compose -p set-training-test up -d --build
curl -fsS http://127.0.0.1:8080/api/ready
export SET_DISPOSABLE_TEST=1 SET_TEST_PORT=8080
node server/learning-path-smoke.mjs
python3 -B scripts/qa/connected/run.py
node --experimental-strip-types scripts/qa/connected/sdk.mts
```

Each script uses the loopback origin derived from `SET_TEST_PORT`. Use a matching local app URL when choosing another port. The runner uses the normal registration limit and waits when that window fills. Run one suite at a time. Allow a fresh minute before running a separate account-creation script if necessary. Use a production web build for SSE, browser timings and restore verification. Set `SET_QA_SHOTS` to an existing private directory outside the checkout for optional screenshots.

| Optional argument to run.py | What to observe |
| --- | --- |
| `notes` | First keystrokes, save and recovery, ZIP review, Markdown and CSV, rich tables, uploads, local search, typing latency and interrupted export of a 560-note library |
| `learning` | Editable Canvas illustration, H5P preview, separate author and owner, learner answer draft, scored submission and the effect of a replacement procedure |
| `work` | Assignment, filtered board and list, receipts, blocked transitions, edited fields, exact retries and drawing history |
| `access` | Switching accounts, private updates during reconnect, page reconciliation, scoped agent capture, private backlinks from four shared views, OAuth consent, MCP notifications and replay |
| `memory` | Audience boundaries, current evidence, correction in another window, removal, expiry and paginated export |

The helpers `lab.py` and `procedures.py` are imported by the exercises. Run an individual script such as `python3 -B scripts/qa/connected/learner.py` to isolate a failure. The latency probe measures browser input through a subsequent timer on a fixed synthetic note. It is sensitive to the machine and other work. It is not a field measurement of interaction latency.

### Run the employee agent example

Use the fresh, isolated stack and shell variables above. For a clean first-use check, run this example before other suites. Allow the registration window to clear between suites. Use a new directory and a new random fixture for each seed. Keep the directory and the account fixture private. The fixture also acts as the password for the fictional accounts. No real identity, provider, token file or consumer server is needed.

```sh
umask 077
export SET_RECOVERY_FIXTURE="$(node -p 'crypto.randomUUID()')"
fixture_dir="$(mktemp -d)"
mkdir "$fixture_dir/screens"
export SET_QA_SHOTS="$fixture_dir/screens"
export SET_NODE22="$(command -v node)"
python3 -B scripts/qa/connected/installation.py seed "$fixture_dir/account.json"
python3 -B scripts/qa/connected/fieldwork.py seed "$fixture_dir/field.json"
python3 -B scripts/qa/connected/recovery.py seed "$fixture_dir/history.json"
```

`installation.py` signs up through the Community screen, writes a note, signs back in and checks the storage instructions. `fieldwork.py` uses the [typed local consumer](consumer.mts), HTTP grants, MCP with PKCE, separate browser roles and a synthetic vault. It covers a procedure update, a corrected observation, checked H5P publication, a linked diagram and a reviewed handoff. The two clients run as separate installations. No model is involved. `recovery.py` adds an unfinished assessment and earlier versions. The JSON files identify the records to compare. Store them outside the checkout.

After restarting the stack, run the three checks. Repeat on the isolated restore target after setting `SET_TEST_PORT` to its actual loopback port. Change `SET_QA_SHOTS` to a new private directory if you want to keep each pass separately. Keep the same account fixture. The target can have registration closed. Leave a minute between complete passes. The sign-in limit survives a restart. If you see HTTP 429, wait for the window to clear and repeat only the affected `check` commands.

```sh
python3 -B scripts/qa/connected/installation.py check "$fixture_dir/account.json"
python3 -B scripts/qa/connected/fieldwork.py check "$fixture_dir/field.json"
python3 -B scripts/qa/connected/recovery.py check "$fixture_dir/history.json"
```

To compare a second installation, use the [recovery guide](../../../docs/RECOVERY.md). Never seed the target. Check again after restarting it. The worker must see the approved passage and exact version on the saved diagram. The personal note, its attachment and its backlink must remain private. The changed observation must stay withheld, even though the approved lesson and accepted issue still exist. See the [API and MCP walkthrough](../../../docs/AGENT_WORKFLOW.md) for the contract and [local results](../../../docs/FIELD_SCHOOL_VERIFICATION.md) for the evidence.

### Check a subscription across a restart

Run `python3 -B scripts/qa/connected/agents.py --pause-for-restart` from the root. When the prompt appears, use another terminal to stop and start only that test project. Wait for its `/api/ready` check to pass, then resume the test. It keeps the original client in memory and checks the receipt, cursor, subscription and revocation. The script does not run Docker or store a bearer token on disk.

### Check a local model outage

After the normal run, stop only the disposable local intelligence service. Verify text search and private access while the model is unavailable. Restart the same service afterwards.

```sh
docker compose -p set-training-test stop intelligence-local
python3 -B scripts/qa/connected/meaning.py --offline
docker compose -p set-training-test start intelligence-local
```

### Check a real restore

Follow [Recovery](../../../docs/RECOVERY.md) for the encryption key, matching images, stopped writers, storage and the empty destination. Keep the new random fixture value private for the duration of the exercise. It identifies disposable accounts. The file stores only synthetic IDs. Use a new target path outside this checkout.

```sh
export SET_RECOVERY_FIXTURE="$(node -p 'crypto.randomUUID()')"
fixture_dir="$(mktemp -d)"
python3 -B scripts/qa/connected/recovery.py seed "$fixture_dir/records.json"
# Capture the encrypted backup, restart only the source and verify its readiness.
python3 -B scripts/qa/connected/recovery.py check "$fixture_dir/records.json"
# Restore on a fresh installation and check its readiness on its own loopback port.
SET_TEST_PORT=8081 python3 -B scripts/qa/connected/recovery.py check "$fixture_dir/records.json"
```

Use the actual destination port. Repeat the destination check after another stop and start. Verify the original attachment bytes, private search and access denials, prior note and memory versions, both board revisions, current approval, prior score, pending choices, H5P launch and reviewed issue. Keep the recovery keys and local state outside the repository. Stop both disposable projects by their explicit names. Do not remove shared volumes.

For the broader migration, object storage and concurrency exercise see [the recovery trial](../recovery/README.md). For native app and build gates see [mobile verification](../../../mobile/README.md). A loopback test cannot validate real device signing, TLS on your own domain or a live deployment.

### Check private notes across a self-hosted upgrade

Use this focused check on a disposable self-host with **Import → Recent imports** on both builds. Keep the database, files and fixture key local. Run the scripts from the candidate checkout against the isolated loopback port. Use the same project and volumes for both builds. Leave Relay off for this check.

The generator works without a server. It writes two synthetic ZIPs to a new directory outside the checkout and prints their sizes and SHA-256 digests. Each contains 400 notes by default. Use `--count` for 3–500 notes per ZIP. Expect one unresolved map link and one unsupported HTML file per preview.

```sh
umask 077
fixture_dir="$(mktemp -d)"
python3 -B scripts/qa/connected/migration_fixtures.py "$fixture_dir/samples"
```

For a manual check, use **Notes → Import** with a separate fictional account. Open **Orchard plan → Open guide** and return with **Back to plan**. In **Survey**, choose **Open visits**. Compare **Original CSV** with the CSV inside the Notion ZIP.

For the scripted check, start the earlier build with new storage and local registration open. Confirm readiness first. Replace 8080 with that project's loopback port. The scripts generate the same archives in memory. They do not read your files.

```sh
export SET_DISPOSABLE_TEST=1 SET_TEST_PORT=8080
export SET_RECOVERY_FIXTURE="$(node -p 'crypto.randomUUID()')"
python3 -B scripts/qa/connected/upgrade.py seed "$fixture_dir/shared.json"
python3 -B scripts/qa/connected/migration.py seed "$fixture_dir/private.json"
```

Close registration, upgrade the API and web together and confirm readiness. Keep the same private shell open. The checks compare the original IDs and revisions, retry the saved import requests and verify links, permissions and file bytes.

```sh
python3 -B scripts/qa/connected/upgrade.py check "$fixture_dir/shared.json"
python3 -B scripts/qa/connected/migration.py check "$fixture_dir/private.json"
```

Run the final step **once**. It edits two synthetic notes, checks refusal of stale requests and moves 795 notes to Trash. The two edits and three linked notes stay in the library. Run any other checks on the original batches before this step.

```sh
python3 -B scripts/qa/connected/migration.py undo "$fixture_dir/private.json"
unset SET_RECOVERY_FIXTURE
```

Stop only your test project. This exercise does not test a database rollback or restore. See the [recorded journey](../../../docs/SELFHOST_JOURNEY.md) for the two pins and results.

### Check a release upgrade

Run this exercise on two more disposable projects. Use the first for the release and its upgrade. Use the second to restore the release. Keep both on loopback, with outbound services off. The fixture creates two synthetic accounts and a read-only local share. Keep the private fixture key and state file until both checks pass.

1. In a fresh checkout pin `v2.2.0-rc.1` to `0bcb35d55660382beb1892584555fef6c3746d13`. Follow the preparation steps above through readiness and the learning smoke. Keep the project's name, images, ports, volumes and local configuration.
2. From the **candidate** checkout, set `SET_DISPOSABLE_TEST=1` and `SET_TEST_PORT` to the release project’s local port. Generate a fresh `SET_RECOVERY_FIXTURE` and `fixture_dir` as above. Run `python3 -B scripts/qa/connected/upgrade.py seed "$fixture_dir/release.json"`. Close registration after seeding.
3. From the release installation root, use the candidate [snapshot command](../../../docs/RECOVERY.md#upgrade-or-roll-back) to capture and verify the old installation. Restore it into the second project with matching images. Start the restored services and check readiness. From the candidate checkout, set `SET_TEST_PORT` to the second project's port and run `python3 -B scripts/qa/connected/upgrade.py check "$fixture_dir/release.json"`.
4. Upgrade only the first disposable project to the exact candidate. Preserve the database, data volume, secret configuration and workspace identity. Confirm readiness and migration `200_note_import_undo.sql` or later. Switch `SET_TEST_PORT` back to the first project and repeat the check. Compare the workspace ID, share, original image bytes, dates, progress and reader restrictions. Keep the restored release isolated. Stop both projects when finished.
