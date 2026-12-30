# Community acceptance

The [Field School exercise](FIELD_SCHOOL_VERIFICATION.md) follows a sample from a private note to an approved procedure, a learner’s answer and a reviewed issue. This follow-up used synthetic data in separate, loopback-only Compose projects with outbound traffic blocked at runtime.

**Application pin** `8aacd4d6e49d75badd9cb46640678ceab1fcceba` builds on `75ba8d517fcfb46d843f9af9d84360ee1b6f193e`. The follow-up commit adds documentation and the expanded onboarding test. Use the follow-up checkout for the tests. The application files are identical.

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
