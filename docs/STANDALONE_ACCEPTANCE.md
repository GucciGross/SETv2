# Community acceptance

The [Field School exercise](FIELD_SCHOOL_VERIFICATION.md) follows a sample from a private note to an approved procedure, a learner’s answer and a reviewed issue. This follow-up used synthetic data in separate, loopback-only Compose projects with outbound traffic blocked at runtime.

## Try it yourself

Use a new checkout of the candidate and the [Docker quick start](../README.md#quick-start) with unused ports and a unique Compose project name. Use fictional data. Keep the same checkout, project name and volumes across restarts.

1. Open [your local installation](http://127.0.0.1:8080). Choose **Create account → Write a private note**. Write “East bank at low tide”, wait for **Saved**, then use **Find a note** to search for “low tide”.
2. In **SET**, create a shared page about the visit. In **Canvas**, add a card for that page and save the board. Select the card and choose **Create linked issue**. If Canvas is hidden, an owner can enable it under **Settings → Work surfaces**.
3. In **Work**, find the issue and switch between list and board. Use **Quick capture** to save a private reminder. Return to **Notes** and export your notes. Check the Markdown before closing the browser.
4. After provisioning your test accounts, close registration as described in the quick start. Stop and start the same project. Sign in again, open the saved reminder and follow the issue back to its source.
5. For separate learner, reviewer and agent identities, use a different disposable installation and the [scripted exercise](../scripts/qa/connected/README.md#run-the-employee-agent-example). It writes synthetic records. The [API and MCP guide](AGENT_WORKFLOW.md) explains the grants and receipts. Use [encrypted recovery](RECOVERY.md) for a whole workspace.

## Follow-up qualification

Started at [14ad2cc](https://github.com/GucciGross/SETv2/commit/14ad2cc8d46c0a6854dd2ce3c90df685ca71f5a4). The only application change in this follow-up is the installed Community entry page. The test now starts at the home page for both registration and cold sign-in. The previous public preview and Cloud sign-up flows passed Chromium and WebKit checks with synthetic responses.

The rebuilt web image was `sha256:16c80ce2121b6d60c8313d9b5fc2523eec83a1b5f84ac27bc9730eca688f0938`. The run used cached build layers, the unchanged server and intelligence images below, new secrets and fresh volumes. All 487 web tests passed. The first owner, Field School and recovery fixtures passed on the rebuilt installation. The first note took 1.12 s to save in one automated run.

We stopped the writer and restored the encrypted snapshot into empty storage with registration closed. The three fixture checks passed again, including attachment bytes, source revisions, both learner scores and the accepted handoff. Separate negative tests rejected a wrong key and damaged archives. Allow the login rate window to clear before repeating the checks.

On the starting application we also repeated the notes, work UI, quick capture, identity switching, Canvas sources, transport and agent restart exercises. After verifying the 101 to 200 upgrade, we stopped that project and restored the pre-upgrade snapshot to another empty project with the original images. The old application passed its account, file, access, assignment and progress checks. No newer data volume was opened with an older binary.

## Earlier baseline

The following matrix records the application at `8aacd4d6e49d75badd9cb46640678ceab1fcceba`, also used for the [green baseline CI run](https://github.com/GucciGross/SETv2/actions/runs/52681427887) at `14ad2cc`. The server and native counts below are historical for this follow-up.

## What passed locally

| Check | Evidence |
| --- | --- |
| Fresh install | New secrets and volumes, readiness, browser registration, first private note, team creation by keyboard and private capture from Work. Both cross-workspace note lookups returned 404, including after recovery. One automated local run took 0.16 s to focus and 1.16 s to save. |
| Four surfaces | Desktop, tablet and phone browser sessions covered capture, focus return, offline retry, mode return, Markdown and attachment export, source pins, issue filters and board/list selection. Two editors and two scoped agents exercised independent and overlapping changes. |
| Procedure and memory | A human reviewed a correction and approved a new edition. The phone learner recovered an interrupted draft and scored 2/2. Earlier results survived. The agent checked current guidance on the diagram. A subsequent evidence change withheld stale recall and flagged the reviewed work. |
| Agent recovery | Two client installations exercised HTTP and OAuth MCP grants. After stopping and starting the whole stack the same request returned the original issue receipt. Cursor replay recovered one event after a lost reply. Revocation closed the stream and denied further access. |
| Encrypted recovery | Stopped the writer, verified both encrypted archives and manifest, restored into empty storage on a different port with registration closed, then compared rows, sequences and files. Reopened both workspaces, note revisions, attachment bytes, assignments, protected history, draft, H5P, diagram and outcome. Negative archive checks covered wrong keys and tampering. |
| Upgrade | Restored a synthetic migration 101 snapshot using matching `v2.2.0-rc.1` images. Verified accounts, files, permissions, dates and learner progress before and after switching to the candidate images and migrating to `200_note_import_undo.sql`. |
| Regression | Linux Node 22 builds, 616 server tests (615 previously, plus Library access), 487 web, 71 mobile Node and 6 mobile Python tests, 20 client and backup checks. Learning-path smoke and 277 Community smoke checks passed. The previous 36-journey sweep is historical. This pass repeated onboarding, fieldwork, recovery, agents, quick capture, notes, work UI, canvas sources, transport, proposals, learner and upgrade checks. |

## Repeat the checks

1. Follow the [quick start](../README.md#quick-start) in a fresh checkout. To repeat the online build, run `docker compose build --pull --no-cache server web intelligence-local` before starting. The server and web images require their lockfiles. This run fetched dependencies and H5P assets again. The Docker daemon already had some base layers. The separate Linux unit runners reused dependency images.
2. Use the [disposable test instructions](../scripts/qa/connected/README.md#run-the-employee-agent-example) with an unused project and ports. Run installation first, then fieldwork and recovery. Follow the subscription restart instructions and rerun the three record checks. Keep fixture files and keys outside Git.
3. For the separate seeded Community smoke test only, set `SEED_DEMO=1` on a fresh test server. With egress blocked and the disposable web service on port 8080, run `SET_BASE=http://127.0.0.1:8080/api SET_TEST_OFFLINE=1 node server/smoke.mjs` from the checkout with server dependencies installed. This requires a 502 with no dataset entries. The flag does not block traffic. Default smoke still requires a live catalog response, which this run did not verify. Disabling Library now blocks dataset README fetches too.
4. Follow [recovery](RECOVERY.md) to back up PostgreSQL and the server data volume. Save keys separately. A Markdown export omits workspace history and permissions. Restore to another empty project with the original images, then repeat the record checks there. No external storage was attached.

Recorded local image IDs (SHA-256)

| Service | ID |
| --- | --- |
| server | `f00a15cc7fafb418e2c25e49ca645e5ca1ee78b060a25f60f135ff74852d06b3` |
| web | `efb919c521dd19b1a529208b40bc331402ba025dbd5d08e07be2262d575a4bb6` |
| intelligence-local | `e814ffe2ed5d0ef81f17c8a54c833c48f0f9ec1ebc304630ee1b763d48bfa118` |

## Before real use

Keep the default loopback bind. For LAN or private VPN access, put a trusted HTTPS proxy on the host in front of the loopback web port, restrict access to approved devices and set `APP_URL` and `WEB_ORIGIN` to the same private HTTPS origin. Close registration after provisioning. Keep database and cache ports private. [Remote access](CLOUD_RELAY.md) is optional and was left off.

Independent consumers can run the [versioned HTTP and MCP example](AGENT_WORKFLOW.md) against their own disposable installation. No live federation, external inference, Cloud deployment, private network, hosted CI result or signed release was tested here. Phone browser checks and client tests leave [signed iPhone and iPad acceptance](../mobile/README.md#device-acceptance) open. See the [known interaction and portability limits](FIELD_SCHOOL_VERIFICATION.md#remaining-limits).
