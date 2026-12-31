# Project Infinity engineering ledger

## Current deployment policy

SET is self-hosted with optional [SET Cloud Relay](../CLOUD_RELAY.md). The historical handoff below records earlier implementation and tests. Hosted signup and new purchases are closed. Follow [existing account recovery and operator acceptance](../CLOUD_LAUNCH.md).

## Historical paid Cloud handoff · 2026-12-15

**Status** · Implemented and verified locally on `codex/cloud-launch`, starting from clean `4518cc548bf081061bab5aec7d1dee89315ef51d`. This checkpoint supersedes the older working-tree notes below. At handoff, 64 tracked changes and 21 new files including this ledger update, nothing staged. No new commit, push, deployment or live payments. For reproduction use that full SHA plus this working diff and all additions. Pin a new release before deployment. See the [operator checklist](../CLOUD_LAUNCH.md).

**Decision** · A single source tree and build serve free, self-hosted SET Community and managed SET Cloud. Exposure and edition are independent. Both private and public self-hosted overlays omit billing keys. Cloud uses one recurring Stripe Price per workspace, independent of prepaid AI. The owner chooses the final price, currency and period in Stripe. The USD 9.99 monthly label in browser evidence is synthetic. No grace period, free trial or automatic tax calculation was assumed. Cloud registration defaults closed. Paid service is not live.

### What changed

| Area | Behavior and tradeoffs |
| --- | --- |
| Schema | Additive `115_cloud_subscriptions.sql` creates `cloud_subscriptions`, `cloud_billing_events` and `cloud_active_spaces`. A workspace has one dedicated customer. Receipts store event IDs and types, without payment payloads. Expiry is checked against database time. No historical page, edition, assignment or completion is rewritten. |
| HTTP | `GET /api/meta` exposes registration availability. Cloud adds `GET /api/cloud/plan`, `GET /api/spaces/:spaceId/subscription` and owner-only POST actions `/checkout` and `/portal` under that subscription route. Space lists include status in Cloud. A locked member gets HTTP 402 on guarded requests. Community keeps password signup and has no subscription routes. |
| Payment handling | Signed `POST /api/billing/webhook` refreshes current Stripe state under a workspace lock, records successful processing once and retries after failure. Subscription payments cannot buy credits. A checkout redirect never grants access. Session creation uses idempotency keys. Portal access survives a payment lapse. Account deletion cannot strand an outstanding subscription. |
| Identity and privacy | Cloud signup returns `{checkEmail:true}` and issues a one-use password setup link. SSO requires verified email. Access logs omit query strings and capability URLs. Cloud blocks personal Codex credentials, arbitrary web imports, external OCR, channel routing, local model discovery and the research service. |
| MCP and developer integrations | Subscription checks cover membership, delegated tools, shared links, job access, collaboration and selected background work. Agent tools validate notebooks in the requested workspace. REST and MCP credit grants require both owner and platform authority. Added a launch preflight, disposable fixtures and CI steps. |
| Storage and authoring | File and H5P access follow the workspace subscription. Loss of access retains content. No new storage provider, authoring format or formal approval workflow was added in this pass. Community edition-assignment authoring, independent receipts and historical exports were exercised again. |
| AI | Managed AI defaults off. The [gateway](../GATEWAY_OPERATIONS.md) checks workspace, key and active subscription, reserves funds atomically, meters exact configured models and keeps ambiguous provider holds for operator review. No shared model credentials enter the tenant provider UI. |
| Browser | The Cloud homepage shows the configured recurring price, free self-hosting link and signup path. The locked view supports switching to a paid team and owner-only recovery. A normal login prefers an active team, while an explicit workspace URL is respected. Community hides paid controls. |

### Verification record

- **PASS** · Node 22 lockfile installs, server typecheck and build, 379 server tests in the isolated Linux build, 221 web tests and production build, seven gateway tests, typecheck and build. The initial Windows server run had 17 failures including a signup SQL mock regression and platform-specific fixtures. The Community query was restored and the complete suite passed under Linux. Compose contracts, credential boundaries and whitespace checks passed using a temporary Git index including additions.
- **PASS** · Disposable Community readiness and learning-path smoke. Browser checks covered free signup, absent subscription endpoints and billing tab, editor and learner review, assigned wording after source changes, retry, independent receipts, retained history and export.
- **PASS** · Disposable Cloud over loopback TLS with synthetic email and a test-only Stripe client. Verified one-time setup, concurrent checkout, denied link-only activation, bad signatures, test/live separation, retry after failure, replay, independent credit purchases, renewal, cancellation, expiry, portal access, protected deletion and cross-workspace separation. Server restart retained the active and canceled states. Database dump and restore to a separate local database matched row counts and ordered row digests for subscriptions, active view, events, credits, pages and memberships.
- **PASS** · Playwright desktop owner at 1440px and touch viewer at 320px. Both saw correct homepage, access, settings and switching behavior after restart. Checked recovery after a failed access refresh and email-only registration UI. Reproduce with `scripts/ops/cloud-smoke.sh` and `web/scripts/cloud-smoke.py`. The Linux shell wrapper was syntax-checked. Its Compose, CLI, API and browser steps were run separately from Windows. The initial bind-mount attempt stalled before startup. Fixture copy into stopped containers worked. All disposable services stopped, volumes preserved.
- **PASS** · Gateway smoke used disposable PostgreSQL and simulated upstream responses for concurrent spending, replay, rollback and tenant separation. No external mail, model, Stripe or live account operations occurred.
- **OPEN** · No hosted CI, provider sandbox, real mail delivery, production ingress, load/abuse test, full encrypted recovery including files and object storage, or independent isolation review. Existing Cloud subscribers require a deliberate Price ID transition. Refunds, disputes, stale billing events and unresolved AI holds require operator procedures. The local restore alone does not establish disaster recovery.

**Historical proposal (superseded)** · Provision a separately authorized sandbox with the approved recurring Price, a verified email sender and a trusted HTTPS endpoint. Run the read-only Stripe preflight and a real sandbox checkout through cancellation and renewal, then record the encrypted restore and tenant-isolation evidence in the [launch checklist](../CLOUD_LAUNCH.md). Keep public sales closed pending those checks. The independent edition-approval workstream remains separate.

## Earlier engineering record

## Checkpoint · 2026-12-15

The working tree adds workspace text editions, edition-specific assignments, personal receipts, a shared canvas with presentation frames, private attachment providers and scoped interfaces for hosts and agents. All are usable without AI. Full creative submissions, independent approval, customer-hosted application data and a managed production launch remain open.

Started clean on `main...origin/main` at `f01bce42689bc3b137c3a87f83db2c3a6dfdbc4c`. Release reference `v2.2.0-rc.1` resolves to `0bcb35d55660382beb1892584555fef6c3746d13`. Used fresh archives of the full HEAD SHA plus the recorded working changes. The release restore drill used the tag first. No commits, tags, public deployments or production changes. Source pins do not freeze base images.

### What already worked

- Fastify and React/Tiptap share a PostgreSQL database with pgvector. The migration runner orders SQL under a session lock. Workspace roles and optional surfaces gate actions. Redis distributes workspace events.
- Pages have Markdown, editor JSON, history and links. Training imports use transactions and replay keys. Paths reference live pages. Private drafts, comparisons, refreshers, assignments, practice, notes, H5P revisions and seven deterministic game formats already existed.
- MCP already had OAuth and a tool registry. The source also includes CopilotKit, AG-UI, notebook retrieval, provider routing, a metered gateway, prepaid Stripe flows and an optional paired desktop companion. Runtime checks here cover local paths only. No billing or provider credentials were used.

### Baseline

| Check | Outcome before changes |
| --- | --- |
| Node 22.24.0, both lockfile installs, H5P verify/setup, server typecheck and build | PASS · 53 content types and 145 bundled versions |
| Server suite on Linux | PASS · 335 tests in a disposable build container with repository test fixtures and sibling web sources |
| Server suite on Windows | FAIL · 312 passed, 11 failed including parent tests. Codex test executables report spawn EFTYPE and Codex/H5P paths assume POSIX conventions. |
| Web unit tests and build | PASS · 206 tests across 30 files. Vite reported large chunks. |
| Loopback Compose `set-infinity-27984` on 18284 | PASS · ready, 42 migrations through 109, learning path and training game smokes passed |
| Root discovery through nginx | FAIL · authorization server discovery returned HTTP 200 with HTML |
| Tracked credential path scan | PASS |

### User impact used for prioritization

- Every time an author changes a shared lesson, live assignment links can lead learners to different wording. Earlier completion records can appear to refer to the replacement wording. Every manual dependency check required inspecting paths separately.
- A creator lost an arranged view on reload and had no way to guide a class through it. Each external application had to provide its own integration with the web client's internal routes.
- Every ordinary attachment depended on the API host's filesystem. Reporting publication to another system required polling.
- New remote clients got HTML at discovery and could lose their pending authorization on first sign-in. In the dual-origin test configuration the first assignment could terminate the API while optional push initialized with no canonical URL.

## Implementation and acceptance

Each row describes the tested slice. A passing example covers only that slice. Follow the linked guide or the scenario checks below to repeat it.

| Workstream and starting point | Required behavior, dependency and result | Boundary and next executable task |
| --- | --- | --- |
| A · Headless SET, previously web-oriented routes | **PASS for the [v1 contract](../CONTENT_API.md).** Reuse sessions, pages, path import and canvas services. Discover 15 operations, restrict a grant, create and read from an independent client. Scenario C. | Other legacy functions still lack a v1 projection. Provide a scoped personal task feed for external learners who do not already know their course IDs. |
| B · Content reuse, live page IDs | **Partial.** Migration 110 preserves ordered source IDs and exact text. Report affected paths and H5P placements through the editor, REST and MCP. Scenarios A and E. | No general revision graph. Add a typed dependency for activity revision IDs and test a changed or removed placement. |
| C · Documents, existing Tiptap and Markdown | **Partial.** Shared page creation and save logic, conflict handling, source impact and a standalone Markdown editor. Native edits and two-tab conflicts passed in A and D. | Markdown cannot encode every native block. Define round-trip fixtures for tables, embeds and extension nodes before exposing rich replacement. |
| D · Canvas, formerly a browser-local graph | **PASS for the [shared board](../CANVAS.md).** Migration 112, editor/viewer roles, typed references, undo, retries and reload. B and H. | One board per workspace. Concurrent authors reconcile whole-board conflicts. Add an independent board ID and ownership rules before supporting multiple boards or live merging. Freehand and grouping remain open. |
| E · Learning studio, existing games, import and practice | **Partial.** Text review, explicit publication, edition assignments and receipts, private agent drafts, reuse of published H5P and a separate refresher. A, B and E. | No protected learner submission or rubric record. Add an owner-scoped submission linked to an assigned edition and test a second learner's denial. |
| F · Presentations, previously no shared sequence | **PASS for live frames.** The same canvas renderer handles ordered views, shared notes, keyboard navigation, text alternatives and launching H5P. B. | Presentations follow current workspace data. Snapshot frame order and pin activity revisions before offering independent slide publication or offline decks. |
| G · Storage, previously local files | **PASS for [attachment BYOS](../ATTACHMENT_STORAGE.md).** Migration 111, local and S3-compatible stores, managed default, workspace binding, verified bytes, quotas and recovery. F. | No existing-file mover, resumable multipart transfer or remote backup. Verify coordinated database and bucket restore against RustFS, then test named commercial providers on authorized infrastructure. |
| H · Customer data plane, existing self-hosting | **Partial.** Customer-owned attachment bytes can be separated from hosted metadata. F and G. | SQL, search indexes, H5P and backups still depend on the installation. Define an authenticated storage and query boundary, then test a disconnected customer plane. No remote database routing was added. |
| I · Developer platform, previously internal web client | **PASS for the [standalone example](../../examples/content/).** Runtime OpenAPI from Zod, typed JS client, Python standard-library host and real API calls. C, D and I. | No released packages, full Python SDK, CLI or generated type synchronization. Validate client declarations against OpenAPI in CI before versioning packages. |
| J · Embeds, formerly bundled in the shell | **PASS for Markdown and lesson elements.** Separate themes, Shadow DOM, scoped requests and host events without loading React. D. | The sample gives one local browser both synthetic roles. Build per-user grant renewal in a trusted integration host. Rich Tiptap and H5P embeds are separate work. |
| K · Agents, existing tools but broken discovery | **PASS for [MCP discovery and consent](../MCP_AUTHORIZATION.md), draft review and canvas.** Root aliases, login continuation, PKCE, refresh and denial verified. E. | Pending requests and codes are process-local for ten minutes. Add an atomic expiring store before multi-replica authorization. Run hosted connector and OIDC tests with authorized endpoints. |
| L · Automation, existing workspace events | **PASS for two opt-in [signed events](../EVENTS.md).** Migration 113, explicit bounded delivery, retries, history, filtering and replay. H. | A separate drain invocation is required. Define retention and receiver deduplication before scheduling. Test HTTPS and an actual automation host in isolation. |
| M · Extensions, existing registries | **Partial.** Storage selection, MCP tools and Web Components exercise internal extension points. D, E and F. | No general plugin loader, trust model or isolated third-party runtime. Specify a versioned manifest and capability denials before running plugin code. |
| N · Educational interoperability, existing H5P | **Partial.** H5P publication, launch, export and cross-workspace denial were exercised. B and H. | No new LMS standard implementation. Add a portable H5P dependency manifest and import test. SCORM, xAPI, LTI and other formats need separate compatibility fixtures. |
| O · Cloud, existing deployment overlays, gateway and billing | **Partial.** Managed default attachment provider and combined Compose validation. Existing routing and metering remain in place. F. | No managed environment, billing test account or approved external endpoints were used. Run a tenant entitlement and metering replay test against an isolated gateway before release. |
| P · Publication, existing Markdown and ZIP exports | **PASS for workspace text editions and `set-course-text/1`.** Source changes leave older copies and receipts intact. A and I. | No public publishing or full workspace archive. Add a manifest with byte hashes, local ID remapping and linked activity revisions before importing assets. |
| Q · UX and accessibility, existing workspace shell | **Partial.** Reused controls and typography, keyboard actions, phone text, explicit save, consent decisions and retry feedback. Browser checks below. | No full screen-reader, physical-device or WCAG audit. Review focus and reading order in a screen reader with a large board and a multi-lesson edition. |
| R · Privacy and reliability, existing membership checks | **Partial.** Checked cross-workspace denials, expiry boundaries, checksums, closed failure modes, frozen rows and isolated restore. F, G and H. | No blanket security assurance, database RLS rollout or complete third-party review. Add the object store and enrolled event queue to the encrypted restore fixture and verify no deliveries occur during recovery. |

## Architecture and migration record

The implementation keeps one Fastify service and PostgreSQL database. Sessions, delegated content grants and MCP OAuth remain distinct. The server checks membership and scopes on each call. Short-lived content grants inherit the parent session and optionally restrict access to a document or course. They cannot mint grants or serve as ordinary SET login credentials. The same request and response schemas drive the v1 API and OpenAPI. The browser, v1 and MCP share the relevant domain operations. No new application framework was added.

- [110](../../server/sql/110_path_editions.sql) adds ordered, digest-deduplicated snapshots and unique receipts per user, edition and lesson position. Publication rechecks the reviewed digest under locks. Database triggers reject updates. No old progress was inferred or backfilled. The original foreign keys cascade path deletion to editions and receipts. The path API now protects assigned editions. Account deletion removes that person's receipts. Acknowledgements do not complete assignments, prove reading or certify approval.
- [111](../../server/sql/111_attachment_storage.sql) adds provider and integrity metadata, pending upload tracking and workspace bindings. Existing local bytes stay local. Local storage remains the default. No bucket is created and no existing object is moved.
- [112](../../server/sql/112_canvas.sql) adds a single versioned JSONB board per workspace. Referenced pages, completed images and published activities must belong to that workspace. A compare-and-save conflict preserves the winning version. Shared DOM and SVG keep editing and presentation consistent with keyboard controls and text alternatives.
- [113](../../server/sql/113_edition_events.sql) adds opt-in transactional queueing for new editions and receipts. Drain is an explicit CLI action. The payload omits lesson text and user identity. Delivery can repeat after a crash. Consumers must deduplicate by event ID.
- [114](../../server/sql/114_edition_assignments.sql) adds an assignment per edition and learner. The immutable edition already identifies its path. A unique key, first-assignment timestamp and assigning user preserve the original assignment across retries. No live assignment is converted. The API locks the path during assignment and blocks ordinary deletion of paths with assigned editions.
- The server lockfile adds `aws4fetch` 1.0.20 for signing and promotes `zod-to-json-schema` to a direct dependency. No license change. Redis events still serve interactive workspace updates. Existing Tiptap, import, practice and H5P systems remain in place.

## Scenario results

| Scenario | Verified result and evidence | Remaining boundary |
| --- | --- | --- |
| A · Business training | **PASS for editable SOP and text edition workflows.** `learning-path-smoke.mjs` and `training-game-smoke.mjs` exercise fictional lessons, paths, game publication, an assignment, completion, source edits, affected activities and a separate refresher. A canvas links a page to a caption and a frame launches an activity. `editions-smoke.py` exercises review, a learner retry, a Tiptap change and edition 2 while keeping edition 1. | **Partial overall.** Separate fixtures. The editor explicitly publishes the text. Edition-specific tasks are verified below. There is no independent approval signature. |
| B · Creative art course | **PASS for live presentation.** A synthetic instructor saved and reopened a two-frame color study. A project prompt was assigned through the path API. A separate learner could present and launch a published H5P.SortParagraphs activity. Canvas fixture checks include image placement, editable colors, shapes, links and recovery. | **Partial overall.** Saving shares the live board including notes. There is no separate frozen canvas publication or learner submission inbox. |
| C · Headless application | **PASS.** `content-smoke.mjs` used the v1 client without the SET UI. Verified discovery, document creation, compare-and-save and conflicting writes, course creation, concurrent replays, digest review, scoped reading, self-only receipts and logout. | Progress is edition-specific. A general delegated identity provider and service-account lifecycle are outside this contract. |
| D · Embedded interface | **PASS.** `examples/content/browser_smoke.py` connected a themed editor and lesson reader to a real API from another loopback origin. Verified save, conflicting tab, fixed text, navigation, host events and no token persistence. | Trusted synthetic host only. Grant refresh and rich content fidelity remain host responsibilities. |
| E · External agent | **PASS for the protocol and human handoff.** Discovery, authorization, initialization, listing, search, reading, private replay-safe `prepare_course_draft` with `needs_review` and review URL, `inspect_training_impact`, `review_course_changes`, `read_canvas` and `save_canvas`. Denied wrong workspace, role and scope. Verified structured object responses plus legacy text. | A human opens the draft and publishes separately. No independent approval service. Existing authorized H5P publish tools remain available. External hosted agent clients were not connected. |
| F · Customer storage | **PASS on RustFS.** `storage-smoke.mjs` ran against PostgreSQL and real S3-compatible storage with synthetic workspaces. Checked private access, local compatibility, import paths, signed 5 MiB PUT, wrong checksum, pending invisibility, completion replay, concurrent quota checks, outage with 503 and recovery, modified and missing objects, cleanup. Chromium editor uploaded to the real provider using a synthetic surrounding UI. | No paid bucket or live provider. Downloads still pass through SET with a 250 MiB shared in-process buffer budget. |
| G · Self-hosted regression | **PASS for the exercised stack.** Fresh and upgraded installations, sign-in, old local content, import, assignments, practice, all seven game formats, real H5P player, HTTP and TLS ingress, API recreation and separate restore. No model or cloud account required. | The existing seeded API smoke also exercised its optional public dataset listing. This was not an air-gapped installation test. |
| H · Tenant boundaries | **PASS for the checks below.** Two unrelated owners exercised scoped content, MCP search and page access, workspace search, asynchronous notebook ingestion, local hash-vector retrieval, source chunks, Markdown, ZIP and H5P exports and companion task claim and result isolation. A valid queue client completed its own task. Scoped references rejected foreign pages and images. Storage tests denied foreign uploads and retrieval. Event tests denied mismatched filters, configuration and foreign replay. | **Partial overall.** These are separate fixtures. Some H5P and event checks use distinct spaces under one owner. Other workers, external retrieval providers, every legacy endpoint and database-level tenant policies were not audited exhaustively. |
| I · Portability | **PASS for `set-course-text/1`.** Exported from a fresh instance on 18287 and imported into the upgraded instance on 18284. Compared title, description, ordered lessons, Markdown, note and recall pair. Destination IDs changed and old editions and receipts did not transfer. | **Partial overall.** Repeated pages become independent copies, literal links remain unchanged. Images, canvas layouts, game packages, H5P dependencies, history and progress are excluded. |

## Verification record through migration 113

### Builds, migrations and regression checks

| Check | Result |
| --- | --- |
| Server with Node 22.24.0 | **PASS** · `npm ci` from the updated lockfile, `npm run h5p:verify` and `h5p:setup`, `npm run typecheck` and `npm run build`. 53 bundled types and 145 library versions verified. |
| Linux server tests | **PASS** · 353 passed, zero skipped. Used the Dockerfile build stage with writable test fixtures and sibling web sources, isolated from the network. The first harness attempt lacked the correct fixture paths. |
| Windows server tests | **FAIL** · 330 passed, 11 failed. Same failing Codex executable, environment and private-session fixtures and H5P path comparison as baseline. Nested suites account for the different total on Linux. No test was disabled. |
| Web with Node 22.24.0 | **PASS** · `npm ci`, 213 tests across 32 files and production build. Large chunk and browser externalization warnings remain. |
| Source and examples | **PASS** · strict TypeScript compilation of a consumer of `set.mjs` and its declarations. Credential boundary script, whitespace and an alternate-index diff including all new files. No real index changes. |
| Database | **PASS** · initial HEAD had 42 migrations through 109. Upgraded installation and independent fresh DBs reported 46 through 113. Attempted SQL updates to each frozen table inside a rolled-back test transaction. Both guards raised the expected exception. |
| Existing seeded API, agent and native activity smokes | **PASS** · `server/smoke.mjs` 169 checks on a fresh seed, `server/mcp-smoke.mjs` 52, `server/h5p-smoke.mjs` 41. Run the seeded API test before suites that change the seed. |
| Deployment | **PASS** · `docker compose config --quiet` on base, hosted, cloud, storage and cloud with storage. Local HTTP/WS and HTTPS/WSS ingress, discovery, canonical and legacy sockets, authenticated and rejected connections. The deployment browser suite passed nine checks on each origin. After server recreation, 4,800 H5P file checksums matched. |
| Storage and events | **PASS** · independent RustFS fixture and loopback event receiver with real signed requests. Repeated event smoke against migration 113. A redirect was refused and four failures led to a dead letter. Explicit replay reused the ID. |
| External dependencies | **NOT RUN** · live S3, R2, MinIO, hosted connectors, external OIDC, managed cloud, external webhook delivery, actual n8n, third-party models, Stripe, email and push recipients. **NOT APPLICABLE** to this change · payment migrations or a license change. |

### Browser evidence

- Separate editor and learner browser sessions on a built stack covered keyboard publication at 1440 px, a 320 px learner losing an acknowledgement response after a successful write, successful retry, a 768 px tablet editing the live source, impact review, edition 2 and export of the original text. The learner retained a single personal receipt and the live path progress remained separate.
- The independent host ran in Chromium at 1280 and 320 px and WebKit at 768 px with reduced motion. MCP consent was checked in Chromium at 1280, 768 and 320 px with light and dark appearances, denial, approval, login continuation, refresh, token revocation and workspace switching.
- Board checks covered widths from 320 to 1360 px, inspector controls, image description, save and reload, layer and frame order, viewer restrictions, keyboard navigation, phone text and activity launch. The fixture-based canvas script intercepts launch. The separate live instructor and learner exercise used the actual H5P player.
- Twelve Vite fixture suites passed locally covering workspace design, path lessons, learning paths, page autosave, training, SOP changes, editor toolbar, canvas, viewer controls, optional views, training games and H5P playback. Unmocked auxiliary dashboard requests logged connection refusals against the absent development API. Treat these checks as UI fixtures. The real Compose tests above verified actual endpoints separately.
- The deployed H5P tests covered two saves, publication, actual questions, media import, revoked-launch recovery, Game Map, Course Presentation, Branching Scenario, a four-request dependency limit and explicit recovery after dependency failure. The Windows console initially rejected a Unicode arrow in the success message. Both runs finished successfully with UTF-8 output.
- Synthetic browser captures were saved outside source control. No credentials, private workspaces or customer content were included in the repository.

### Failure investigation

A real API run caught a timestamp mismatch between PostgreSQL values and response validation. The API now validates the serialized response. A cross-instance smoke against an earlier intermediate build rejected the newly introduced impact scope. The successful transfer used matching source and destination contracts. The seeded API check first lacked its Node dependencies in an archive, then hit already-modified seed data. An independent freshly seeded instance with the installed dependencies passed all 169 checks.

Running the training smoke under the exact dual-origin configuration exposed an assignment crash. The push initializer tried to parse a blank `APP_URL` during a background notification. It now skips setup without a usable HTTP(S) contact domain and handles invalid VAPID configuration. A unit test and a fresh deployment run with an empty origin verified the assignment path. No push subscription or notification recipient was connected.

### Measurements

These are local samples on the development host. Each API row used one warm-up and 25 serial requests with a scoped grant via nginx on loopback, including fetch and JSON parsing. The inputs were 105,500 characters of repeated synthetic Markdown and 500 simple ellipses.

| GET operation | Median | p95 |
| --- | ---: | ---: |
| Document | 4.9 ms | 6.3 ms |
| Canvas | 6.9 ms | 8.7 ms |
| Published edition | 5.0 ms | 6.9 ms |

Headless Chromium loaded a production canvas bundle with intercepted synthetic responses. The fixture had 100 text objects, 400 shapes, 499 connectors and two frames. Across five navigations, median time to 500 DOM objects and two animation frames was 283.6 ms at 1360 × 840 and 311.5 ms at 390 × 810. Measured from response end, medians were 36.5 and 40.2 ms. Across 30 keyboard samples per width after two warmups, median/p95 time to a changed pan transform was 16.3/17.3 ms and 17.0/17.5 ms. Frame heading updates measured 16.7/20.2 ms and 16.6/17.6 ms. This measures DOM feedback on one machine, excluding real networks, physical phones, H5P, media and final screen paint.

**NOT RUN** · sustained concurrent load, full startup profiling, memory analysis, query plans, production storage latency, ingestion throughput and physical-device timing. No service-level target was inferred.

### Restore coverage

An independent isolated source started at the release tag with 34 migrations through 101, two synthetic accounts and an existing local page and file. It upgraded through migration 112, then paused writes. The drill used a PostgreSQL custom-format dump and a file archive of `/app/data`, encrypted together with AES-256-GCM. Modified ciphertext was rejected. Restoring into a separate isolated target with its own signing key recovered both sign-ins, three pages, one path, two editions, two receipts, a board with two objects, one connector and one frame, and two PNGs totaling 140 bytes with matching bytes. Anonymous access returned 401 and a viewer write returned 403. The temporary encrypted archive was removed.

**NOT RUN** · migrations 113 and 114 in that restore, bucket restore, or the repository's own backup and restore scripts. Test these together with drains stopped before relying on recovery of a managed deployment. A local dump and volume archive do not contain remote objects.

## Reproduce and operate

1. Follow [AGENTS.md](../../AGENTS.md) with a fresh checkout of the recorded commit plus this diff. Run the [development checks](../../README.md#development) with Node 22 and the lockfiles. Use clean process environments, local random secrets from `bash scripts/init-env.sh`, separate unused project names, loopback ports and private volumes. Keep seed and local registration strictly disposable. Never print full Compose configuration.
2. Build, check `/api/ready`, then run `server/learning-path-smoke.mjs` with `SET_DISPOSABLE_TEST=1` and the correct `SET_TEST_PORT`. Follow the [MCP guide](../MCP_AUTHORIZATION.md#disposable-verification) for the training game and consent tests. Use the [Content API example](../CONTENT_API.md#embed-just-an-editor-or-reader) for a second installation and real browser checks. New scopes require matching API versions. Use separate fresh fixtures for seeded CI and registration-heavy tests.
3. Run the [storage](../ATTACHMENT_STORAGE.md#maintenance-and-verification), [event](../EVENTS.md#local-verification) and [canvas](../CANVAS.md#design-and-verification) checks. The amended [CI](../../.github/workflows/ci.yml) and [ingress workflow](../../.github/workflows/ingress-contract.yml) show the disposable deployment sequence. Local copies of the dual-origin fixture and its scripts used unused ports 18289 and 19289 and project-specific images because the default ports were occupied. Test logic was unchanged. Hosted CI was not run.
4. This run used loopback ports 18284, 18285, 18287 and 18288 for distinct baseline, intermediate, verification and seeded instances. The independent demo used 18286. The test projects were stopped after use. No shared volumes were removed.
5. Before an upgrade, coordinate database, volume and bucket backups, use matching server and web images, and verify all five additive migrations. Keep a canonical `APP_URL` and restrict `WEB_ORIGIN`. Use private TLS and disable registration after provisioning. Run one API process for pending OAuth consent. Storage and event delivery are opt-in. Protect operator secret files, schedule expired-upload cleanup, review queued events after a restore and avoid rolling a remote-storage writer back to pre-111 code.

## Follow-up · assign a published edition

**Implemented and verified.** The live assignment flow remains available. To give a group fixed wording, choose **Text editions**, select the published edition, then **Assign edition**. Learners can open the assigned text from Home, My Tasks or Learning Paths. The reader fetches that exact edition ID without using the latest publication or a live page. Finished copies stay in **My Tasks → Completed editions**.

| Check | Result |
| --- | --- |
| Existing database and fresh install | **PASS** · two isolated local projects on 18291 and 18292. Before upgrade the 113 fixture contained two editions, one receipt, five assigned live paths and six progress rows. A combined checksum over editions, receipts, paths and progress was identical after upgrade. Zero edition assignments were invented. Both databases recorded 47 migrations through 114. A transactional SQL check verified the assignment update trigger and separate receipt histories. |
| Contract and authorization | **PASS** · [content smoke](../../server/content-smoke.mjs) on both stacks including cross-instance text import. Verified additive concurrent retry, invalid batch rollback, role downgrade, resource scope, wrong workspace, disabled surface, spoofed user denial, editor-only roster, path deletion guard, independent personal counts and old assignments after publication. The existing learning path smoke passed before and after upgrade. |
| Browser | **PASS** · [Playwright test](../../web/scripts/editions-smoke.py) in built Chromium views at 1440, 1280, 768 and 320 px. An instructor assigned edition 1, edited a lesson from blue rack to green rack in Tiptap, published and assigned edition 2. My Tasks opened blue after the edit and Home opened green. The first learner finished edition 1 at 2/2 with edition 2 at 0/2 and live progress untouched. A second learner could not open the first learner's assignment. Once assigned separately, their receipt left the first learner's copy unchanged. Old text export and a lost receipt response retry passed. |
| Editor regression | **PASS** · the initial browser run caught duplicate React keys between the assignment form and lesson text, leaving a stale saving state. Distinct keys fixed it. The test now asserts a single button and a saved roster. |
| Node 22.24.0 | **PASS** · both lockfile installs, H5P setup, server typecheck, both production builds, 354 Linux server tests and 216 web tests. Credential path and whitespace checks passed including all untracked files via a temporary index. The typed client consumer compiled. The Copilot route check accepts the exact task URL and rejects invalid and cross-workspace destinations. **FAIL** on Windows · 331 server tests passed and the same 11 baseline failures remained. |
| Operations | **PASS** · both Compose projects stopped, volumes preserved. No notifications, external providers or production data were used for this follow-up. No hosted CI, full restore, live connector or billing run. |

The [assignment API](../CONTENT_API.md#assign-a-particular-edition) uses `courses:assign` for editor-only roster reads and additions. The personal task APIs, MCP and Copilot return snapshot titles and personal counts. Adding a learner to an edition counts any acknowledgements they already made on that exact edition. Rosters are append-only, with no due dates, resets or withdrawal control. Edition tasks remain separate from the live gradebook, calendar and practice. Publication is still workspace-wide. Assignment controls whose task list includes the text. Removing an account or workspace can remove history. The feature supplies no independent approval, guaranteed retention or certification.

To rerun the local checks, follow the [Content API instructions](../CONTENT_API.md#embed-just-an-editor-or-reader) with two disposable instances. Use `server/learning-path-smoke.mjs` and the previous version of `server/content-smoke.mjs` on a migration 113 installation before upgrading to verify preservation. The latest browser script creates an instructor and two fictional learners.

## Handoff

The tested commit remains `f01bce42689bc3b137c3a87f83db2c3a6dfdbc4c`. The working changes comprise 52 modified files and 55 untracked additions, with nothing staged. The local tracking reference advanced during verification to `b96a283a1501315a52907f7eeacad2ff430b0e7c`, one unrelated email-formatting commit ahead. Its four paths do not overlap these changes. No merge or branch update was performed.

**Historical proposal (superseded)** · separate approval from publication. Model a reviewer's decision against the edition digest, reject stale decisions after revision, and test retention and restore before treating a receipt as formal evidence. The managed release still requires the storage and restore checks above.
