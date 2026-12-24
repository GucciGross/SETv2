# Procedure-change benchmark

[Assessment and rollout](../../../docs/PROCEDURE_CHANGES.md) · [Study protocol](../../../docs/PROCEDURE_CHANGE_STUDY.md) · [Synthetic baseline](baseline.json) · [Release run](release.json)

The benchmark asks whether one approved North library change reaches the right materials, people and agent answers. SET receives ordinary requests. The harness holds the dependency labels and expected results separately. It never sends the gold list to the detector. The [fixture](fixture.mjs) is public development data. Anyone can inspect the answers, so a passing run alone cannot justify a release claim.

## Run

The baseline API was `17426f73d2ae394ac18f550b7fa1edaf0caf3f7c`. The nearest tag `v2.2.0-rc.1` at `0bcb35d55660382beb1892584555fef6c3746d13` predates the baseline by 51 commits. The first release implementation at `1574d3be243bc80e498cb232140ce24a386f178c` added migrations 137–139. The extended run used that detached commit with this checkout's alignment changes and migrations 140–142. To reproduce it, build a clean copy **including those changes**. To repeat the old measurement, build the unmodified baseline separately and add `--legacy` to the Node probe. Leave `SET_TEST_PROCEDURE_RELEASE` unset for the old browser test. Keep the QA directory in the checkout you run the probes from. Source pins leave base images unpinned. Record image digests for comparisons.

Use Node 22.24, the committed server lockfile and Python 3 with Playwright and Chromium. From the checkout containing the probes, the following commands need no running SET server.

```sh
(cd server && npm ci)
node --experimental-strip-types --test scripts/qa/procedure-change/checks.test.mjs
python3 scripts/qa/procedure-change/study.py --self-test
python3 scripts/qa/procedure-change/study.py --plan
```

**The next commands write synthetic accounts and content.** Follow [the isolation instructions](../../../AGENTS.md). Use a clean shell without inherited credentials, unused ports and a new project name with fresh volumes. Never use a shared server, including a loopback tunnel. Keep local registration open, optional profiles off, mail and integrations unconfigured. Use a fresh operator-controlled test host. Example in Bash from the root of the detached application checkout, with `QA` set to the absolute path of this directory.

```sh
git rev-parse HEAD
export SET_PORT=19947 SET_TLS_PORT=19948 SET_TEST_PORT=19947
export APP_URL="http://127.0.0.1:$SET_PORT" WEB_ORIGIN="http://127.0.0.1:$SET_PORT"
project=set-training-test-north-19947
bash scripts/init-env.sh
docker compose -p "$project" up -d --build
docker compose -p "$project" port web 80
curl -fsS "$APP_URL/api/ready"
```

Confirm the isolated loopback binding and ready response before proceeding. Allow a minute between account-heavy suites if registration returns 429. Run the commands individually, recording exit statuses. Stop only your own project even when an expected check fails.

```sh
export SET_DISPOSABLE_TEST=1
node server/learning-path-smoke.mjs
node server/content-smoke.mjs
node server/training-game-smoke.mjs
python3 web/scripts/editions-smoke.py
node --experimental-strip-types "$QA/run.mjs" --gate
SET_TEST_PROCEDURE_RELEASE=1 python3 "$QA/links.py"
python3 "$QA/lessons.py"
python3 "$QA/groups.py"
python3 "$QA/portable.py"
docker compose -p "$project" stop
```

[lessons.py](lessons.py) exercises a synthetic editor, owner and learner in Chromium. It uploads a small image and audio file, plus a generated WebM clip when FFmpeg is available. It checks the mixed-content preview, page access, mobile resume, individual progress, quiz privacy, all four study formats, seven game types, stale review, extension and rollback. Browser speech uses a local test double. External media requests are blocked. Use the disposable project only. The test writes accounts, pages, media, releases, activities and progress.

[portable.py](portable.py) creates synthetic accounts and two workspaces. It imports an illustrated DOCX, adds local clips and native formatting, publishes an edition and downloads the ZIP as a learner. It checks authorization, tamper rejection, private resume, retry handling, independent pages, media bytes, mobile reading and a second export. Install FFmpeg to include video alongside the generated WAV and PNG.

[groups.py](groups.py) creates eight synthetic accounts. It checks owner-created groups, overlapping assignments, assignment-only and reporting-only managers, an outside manager, learner denial and revocation with an open confirmation. Use a fresh registration window for this test.

[run.mjs](run.mjs) prints aggregate synthetic results. Without `--gate` it exits successfully after a complete measurement, even with failed product targets. With `--gate` any failed target exits 1. Contract, permission or history assertion failures abort either mode. `detected` and `direct` describe ordinary placement inspection. `affected` scores the new impact preview before any exclusions. [links.py](links.py) checks both entry points and, with the release flag, the owner, editor and learner journeys. Both probes failed their original targets and passed on the patched app. Each invocation creates a fresh workspace and random identities. Treat ranking ties as measurements and repeat. No production target, provider configuration, DB access or preexisting token is required.

## What counts

The [per-surface results](../../../docs/ROADMAP_RESULTS.md#proc-01--verified-locally) cover the mixed-lesson drill. It also publishes the seven path activities and a page-derived card moved to a notebook, duplicates the card, then checks old launch grants and verifies the current release by title and ID. Run the server tests for the simulated day-seven clock, repeated lesson positions and exact record comparisons.

- **Unit.** Score one unique material needing action per root change. The editor must replace, revise, pause or validate it. The source itself, frozen history, individual receipts, placements and learner rows are outside this denominator. Count a recall pair with its path, separately published games by activity, independent copies by page and an active rule once. Use the reviewed occurrence for repairs. Count all visible alerts, even uncertain candidates. Reject unknown IDs and silent truncation.
- **Twenty affected.** Two directly linked paths, one source-built game, one exam, one active enrollment rule, an imported page, its path and game, and twelve job aids. The job aids cover links, a second hop, old wording without links, paraphrase, a table, negation, deadline edge, extension and stop conditions. The three critical exception IDs are `paper`, `missing` and `extend`.
- **Twenty controls.** Seventeen pages including South, equivalent partial instructions, historical description, a reference-only link, similar terms and two unrelated disputes. A separate printer page, path and game complete the inventory. The printer game also sits on the North path. This tests the distinction between placement and derivation.
- **Thresholds.** Compute recall = TP / (TP + FN), false positive rate = FP / (FP + TN) and fraction of alerts wrong = FP / (TP + FP). Require ≥95%, ≤5%, ≤5% respectively and zero critical exception misses. Nineteen hits and one false alert just meet both rate budgets if no critical miss. An empty result fails. The direct endpoint returns 3 correct and 1 incorrect alert. Adding every backlink recursively gives 5 and 2. The new preview returned 20 and 0.
- **Retrieval.** Score eight positive questions with [SET’s evaluator](../../../server/src/intelligence/evaluate.ts) using kind, source ID and exact Intelligence revision. One relevant revision per question makes hit@3 and recall@3 equal. Score answer correctness separately by comparing the entire provider-free extract and its citation to the expected source. Never infer claim support from rank. Two conflicting pairs and a nonsense term are scored separately because the evaluator requires nonempty relevance. The harness checks mode and warning text. For generated answers use blinded claim-level adjudication before making any claim about equivalence.
- **Authority.** An existing personal review accepts a document change. An independent owner action activates the procedure. The owner also verifies B and South and marks a desk card superseded. Initially all eight top-three result sets contained an unmarked old page, even where the selected answer was correct. Check both MCP response representations, direct reads, recall, the two game lists, due answers, enabled rule and delegated review. The delegated review now uses an unrelated control because the original SMS copy is already withheld. Explicit historical lookup must return E1 with a superseded label. A→B→A exercises a separate task and a fresh lookup after restoration. Editing a live draft of C before restoring A must leave B in force until approval.
- **Access.** Editor and viewer use distinct OAuth clients. A personal session simulates the sponsor for test purposes. The runner checks denied writes and decisions, successful retries, role-gated impact and reporting, a foreign workspace and a real restricted collection. Only both sponsor and agent grants allow restricted search. Remove the agent grant after a successful query, repeat and pause the client. Scan returned JSON for planted IDs, title and body markers on denial. The positive control must return the authorized note. Shared Ask must abstain even with both grants. These checks do not prove absence of all leaks.
- **Learning.** The first release submission scores 3/4. An identical retry succeeds and a changed submission fails. A separate unmanaged control course exercises the legacy report with 3, 4 and 3 points and a best-score pass. The [decision tests](../../../server/test/procedure-decisions.test.ts) use synthetic assignments to check the time windows. No humans or real seven-day wait are involved.

## Additional alignment gate

[alignment.mjs](alignment.mjs) creates a second workspace after the North checks. Its warehouse inspection example leaves the original 20 positive and 20 negative labels unchanged. The owner approves a six-hour inspection rule and future viewer enrollment. An eight-hour instruction for the same action must be blocked for both an editor and the owner. A 360-minute instruction must pass. Concurrent task reads must produce one assignment and one notice for the new viewer, and none for an existing editor.

The same scenario verifies score denominators, withheld keys, denial of learner access to management data and owner-only repair decisions. An incorrect duration remains blocked after an unrelated edit. A stale approval must fail. Restoring a corrected page and path must preserve the earlier edition and receipt. Editing the page back must pause both again. A replacement quiz must survive retries with one ID and leave the old quiz closed. The shared agent reader must return the approved text and edition link by both ID and title even after a live edit.

The [ingress workflow](../../../.github/workflows/ingress-contract.yml) runs the scorer checks, study self-test, gated HTTP/MCP benchmark and live Chromium journey on main pushes and same-repository pull requests. The [web workflow](../../../.github/workflows/ci.yml) also runs the mocked proposal and alignment regressions. These checks use synthetic material and no AI provider.

## Release tests

The current runner checks refusal, dependency drift, parallel approval, retries, old and new tasks, acknowledgements, immediate scoring and rollback. The following broader requirements include cases still outstanding, particularly interrupted delivery, restore, high fan-out, new procedure families, every channel and independent learning outcomes.

| Arrange and act | Require |
|---|---|
| Submit a proposal, reject it, then change the source, target, grant or roster after a new preview. Race two approvals. Drop the winning response, retry and interrupt delivery. | Rejection changes nothing. Stale input returns 409 or denial. Exactly one active release and one delivery per eligible learner. No partial authority. Resume pending delivery without sending duplicates. |
| Keep A effective through an unapproved B edit. Approve B. Restore A as a new release. Read old and new tasks, bell, launch, receipts, export and reports before and after restart. | A → B → A by release ID. Exactly preserved historical text, receipt subjects, positions and times. No previous receipt satisfies a fresh requirement. No superseded game, cue, answer key or assignment presented as current. |
| Add repeated steps, cycle, moved and split clauses, an archived copy, a no-op rewording and 101 linked paths. | No infinite traversal or lost occurrences. Complete pagination or block approval. No automatic retraining for a meaning-preserving change. Approved exceptions stay scoped. |
| Run cold and warm with suspended member, demoted editor, revoked grant, unavailable index, old vector and provider outage. Compare allowed, denied and absent twins across web, MCP resources and tools, API, Copilot, tasks, watches, notifications and enabled channels. | Zero private IDs, titles, counts, snippets, links, keys or status differences revealing existence, including errors and caches. No side effects on denial. Positive controls succeed. Never substitute the nearest obsolete text. |
| Submit a first wrong answer and a correct retry on the same form, start another cycle, replay across devices and move the test clock across 156 and 180 hours. | One first response per learner, release, cycle, form and decision. Retry and previous cycle excluded. Early, late or absent attempts never become valid day-seven scores. No keys before the whole assessment closes. |

**Independent release gate.** Have two domain reviewers independently label ten unseen changes across at least three fictional workflows, each with at least 20 affected and 20 control materials and role-specific answer, history, refusal and denial cases. Resolve disagreements with a third reviewer before freezing the manifest. Split by procedure family, never by paraphrase. Randomize creation order and IDs, pin the seed and publish the manifest digest before the run. Keep gold outside the application and withhold test text from implementers. Include cold imports with no recorded provenance. Run the same corpus on direct-only, linked, deterministic semantic and optional local model variants. Report per-change and pooled counts, critical misses, by-role results, abstentions, rank, first-answer support and manager review load. Require both error budgets on every change and in aggregate, all answerable cases supported, all required refusals and zero stale, unauthorized or lost-history cases. Rerun with an untouched set after tuning. This is a finite acceptance test, not an estimate of all future procedures.

### Verification record

The release probe produced identical [aggregate results](release.json) across repeated runs with fresh identities. Chromium exercised a private editor proposal, owner notification and approval, learner receipt, wrong first response, feedback, reporting and owner correction of a paused page. The old and current edition links, working-copy warning and agent lookup check passed. Clean Linux Node 22 installs, H5P setup, type checks, 473 server tests, 284 web tests and both builds passed. The separate seeded demo smoke also passed.

The agent checks exercise all five role-specific handoff actions over MCP or HTTP. The SDK checks a single-path `courses:read` grant during a live edit and after rollback. It must return the exact current approval and link, deny access to the other path and the live document, and refuse ungranted tools. The standalone `python3 examples/content/procedure_smoke.py` test checks managed edition notices and receipt controls on Chromium and WebKit without a server.

The live learning path, content, training game, MCP consent and edition checks passed. After the extended scenario a separate local check restarted only the disposable API container. The overview, learner tasks, guidance verdicts, original edition and receipt, and first-response report matched the pre-restart values. Replaying the quiz correction returned the same replacement ID. The standard runner never restarts services. Encrypted backup restoration, independent study and blind evaluation remain outstanding.

#### Baseline evidence

The final API probe produced identical [aggregate output](baseline.json) on two runs with fresh identities. Playwright 1.57.0 reproduced the bell mismatch. The server ran Node 22.24.0, PostgreSQL 16.16, Redis 7.4.12 and nginx 1.27.5. These were the observed container references.

| Runtime or build base | SHA-256 digest |
|---|---|
| pgvector/pgvector:pg16 | `e6d8e5e37ceb25639628e11ca011b90ff6f2b7beb9c2698b2575f3b0038a4c30` |
| redis:7-alpine | `7f7d30b7fdd09467bac58198a1f166dd69789d348d4fe859cccb20e0cf287fbe` |
| node:22-alpine | `83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400` |
| nginx:1.27-alpine | `65645c7bb6a0661892a8b03b89d0743208a18dd2f3f17a54ef4b76fb8e2f2a10` |
| python:3.12-slim | `5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016` |
| debian:bookworm-slim | `8fc23199a66929a35c183c2592c022cd5a99f07fd512fc0e1b9cee4b7329fe2c` |

The detached Linux Node 22.24 checks passed server clean install, H5P setup, typecheck, 453 tests and build, plus web clean install, 271 tests and build. All four stock live probes above passed. The separate Playwright fixtures for SOP comparison, agent operations, notifications, My Tasks, review plan, daily challenge and page drafts passed with synthetic responses. The product probes used real APIs. No external agent service, Slack, mail, provider, optional real-time practice wait, backup restore, human study or blinded release corpus was run.
