# Roadmap execution record

## Field school

December 29, 2026 · Local Community builds · Synthetic workspaces

The [field school exercise](FIELD_SCHOOL_VERIFICATION.md) connects a private note, shared evidence, an approved lesson, a memory correction, a diagram and a reviewed issue. The [employee agent example](AGENT_WORKFLOW.md) uses two separately authorized connections. All 36 connected journeys passed on the reviewed build. After a final change to the release labels, ten focused journeys and the combined example passed again. A release upgrade and separate encrypted restores preserved the checked records through restart.

External catalog access, production storage, independent live integrations and signed devices remain unverified. See the [current roadmap](../PLAN.md#connected-knowledge).

## Connected workspace

December 29, 2026 · Local candidate on synthetic installations

The [verification record](CONNECTED_WORKSPACE_VERIFICATION.md) covers private Notes, Canvas, Work, approved lessons, source-bound memory and scoped integrations. It includes the independent review, performance measurements, upgrade from `v2.2.0-rc.1`, encrypted recovery, limitations and [repeatable browser journeys](../scripts/qa/connected/README.md).

## Company knowledge and enterprise accounts

December 28, 2026 · Synthetic workspaces, recordings and operator accounts

The [server checks](https://github.com/GucciGross/SETv2/actions/runs/52308403919/job/161772507927), [web tests](https://github.com/GucciGross/SETv2/actions/runs/52308403919/job/161772507436) and [browser checks through Nginx](https://github.com/GucciGross/SETv2/actions/runs/52308403919/job/161772508117) passed on `28a08380591152858f598340f3ccbbe05b7576ae`. The run covered 599 server tests, 457 web tests and disposable deployments with PostgreSQL 16.

| Workflow | Evidence |
| --- | --- |
| [Knowledge and SOPs](COMPANY_KNOWLEDGE.md) | An editor imported a transcript and suggested a change. An owner previewed and approved it. The reader and API showed the new edition. A stale proposal failed. Concurrent tag edits preserved the newer tags. |
| [Agents](MCP_AUTHORIZATION.md) | Two MCP installations exchanged a handoff. A scoped API client replied. Checks covered access changes, private work and retries. A setup preview wrote nothing. Applying twice returned the same pages, notebooks and private training draft. |
| [Voice memos](VOICE_MEMOS.md) | A failed group of actions rolled back. A successful retry created one set of items. Private draft links stayed out of the shared checklist. The Plaud CLI and speech service used local substitutes. |
| [Enterprise](ENTERPRISE.md) | Only the operator could provision an account. The setup link worked once. The customer added a second workspace without checkout. All 15 rows in the invoice export matched the usage API in Chromium and phone-width WebKit. |
| Company address | At 375 px, a customer with several workspaces signed in through HTTPS on the company host. Only the company workspace appeared. Billing showed Enterprise and no subscription controls. An unclaimed address returned 404. |

On `28da1890e6b667dee5ddea5b9362f06703a7a721` an API client tried to run an action after “Hold off” with and without explicit task labels. Both requests returned HTTP 400 and left the notebook empty. In WebKit an editor selected only the later notebook request. SET created one notebook and the receipt opened it. A clear request still ran through the API. The browser tests used a disposable local server.

**Client contracts.** The self-hosted catalog listed 236 tools with the same input definitions in HTTP, OpenAPI and MCP. The [22 operations used for setup, agent handoffs, tags, SOPs and voice imports](WORKSPACE_ACTIONS.md#company-knowledge-actions) also have result schemas. Each schema compiled and matched across transports. The other 214 tools have generic results. A connection only sees the operations its grants allow.

No customer DNS, certificates, mail delivery, live Plaud account or invoices were involved. The invoice export contains usage counts. Contract rates and invoicing remain with the operator.

## iOS release checks

December 27–28, 2026 · SET 0.1.0 (1) · [Run the checks](../mobile/README.md#ios-release-checks)

| Check | Result |
| --- | --- |
| [Expo Go](https://github.com/GucciGross/SETv2/actions/runs/52303938122/job/161757438250) · `0f825845afbe645773dad68e40a9f2c3b8b2ae30` | The iPhone 18 Pro simulator ran Expo Go 59.0.3 on iOS 27.2. Closing a lesson kept it incomplete. The test finished both lessons, hid the keyboard with the draft intact, saved a page, edited it, reopened it and reset the demo. |
| [Unsigned archive](https://github.com/GucciGross/SETv2/actions/runs/52303938122/job/161757438402) · `0f825845afbe645773dad68e40a9f2c3b8b2ae30` | Xcode 27.1 built SET and the share extension for arm64 devices. The project, share inbox and unsigned archive checks passed. |
| [Installed app](https://github.com/GucciGross/SETv2/actions/runs/52303938122/job/161757437719) · `0f825845afbe645773dad68e40a9f2c3b8b2ae30` | On iOS 27.2 the iPhone 18 Pro and iPad mini (A20 Pro) simulators each signed in once. A changed lesson returned 409. After reopening, each test recorded exactly two completions. Both switched tabs with an unsaved draft, recovered it after an offline restart, synced one page, switched to viewer access and signed out. The iPhone also received a note while SET was closed and a link while the draft was open. |
| [Unsigned archive](https://github.com/GucciGross/SETv2/actions/runs/52181012641) · `df55710e6866d71aba0cb6c388b2fc8316860232` | Xcode 26.6 built arm64 device executables for SET and its embedded share extension. Both privacy manifests, the shared group ID, matching versions and the JavaScript bundle passed inspection. |
| [Mobile and server](https://github.com/GucciGross/SETv2/actions/runs/52308403919/job/161772507927) · `28a08380591152858f598340f3ccbbe05b7576ae` | 65 mobile tests, six release checks and the iOS export passed. The mobile queue retried two lost replies against a disposable SET server. PostgreSQL kept one page and one edit. A later conflict preserved the local draft and the newer server text. The server denied viewer writes, stale lessons, paired completion and revoked access. |

The archive check used no signing credentials. [MOBILE-02](#external-trials) requires separate proof from an Apple distribution build and physical devices.

## First workspace

December 27, 2026 · [Product roadmap](../PLAN.md#learning-and-authoring) · [Checks for `524b25d1a952a6b7b9b778ed2bda09425031d41d`](https://github.com/GucciGross/SETv2/actions/runs/52172306768)

The [signup test](../web/scripts/first-page-smoke.py) used a fictional account on a [disposable Community server](https://github.com/GucciGross/SETv2/actions/runs/52172306768/job/161330032607). Existing accounts and pages needed no migration.

| Workflow | Result |
| --- | --- |
| First page | The workspace started with zero pages. After the server created a page, the test dropped the reply. Retry recovered the same page. Text entered at phone width reopened at desktop width. |
| Starter set | Adding Team onboarding to two existing pages produced seven pages, including two database rows. The test opened the selected page, followed a link and completed and undid a task. Simple stayed selected. |
| Training | Pressing Space turned on Learning Paths. Tab reached the link and Enter opened it. The example produced two lessons. The practice response stayed out of the saved draft. After reload the question remained and the response was empty. |

**Browser review.** Chromium and WebKit used synthetic data for [role and starter checks](../web/scripts/onboarding-smoke.py) and [training retries](../web/scripts/training-smoke.py). At 375 × 667, the two-workspace guide fit without scrolling at default text size. At 320 pixels wide, the controls remained reachable by scrolling. A failed settings save kept keyboard focus and a second press while saving sent no extra request.

**Shared Vault follow-up.** Owners can add members to their first Vault. The workspace type alone cannot establish who has access. With hints off, a delegated author saw who could read new pages in both workspace types. A reader had no create action. These role checks used simulated memberships.

**Remaining observations.** At 320 × 568 the first task could require scrolling to reach **Start**. In WebKit, opening a preview by touch and dismissing it with Escape could leave focus on the document. Opening it by keyboard restored focus to the trigger. In one automated run, typing immediately after Enter put two characters in the title. Ordinary typing passed.

## Workspace and mobile checkpoint

December 27, 2026 · [Product roadmap](../PLAN.md#learning-and-authoring)

| Revision | Verified behavior |
| --- | --- |
| Web and workspace · `b18fa891bc7e08ba9240fbf36a15b118e333060a` | Home, My Tasks and Inbox opened the same next lesson. Checking and undoing a shared task preserved unrelated formatting and list numbering. Notebook corrections survived navigation. Search found sources by title. |
| Mobile and server · `30bc0471c4c6d54ce241a345cd233d9096963f7c` | The [Expo Go demo](../mobile/README.md#expo-go-preview) advanced once per completed lesson. Close left progress unchanged. Cancel kept the draft, saved page and progress. Leaving the demo cleared all three. |

**Live assignments.** On an isolated SET server, the browser opened the page, path and step shown in the mobile preview. Completing three lessons updated one learner's Home after each return. The second learner stayed at zero. A paired viewer could read an assigned procedure. Only a personal sign-in could acknowledge it on the phone. After a lost reply, reopening showed one receipt. Viewing the schedule never submitted an acknowledgement.

**Live text lessons on the phone.** The [client and server check](../mobile/learning-smoke.cjs) at `c0aa61fb6f6991af717fa60dde281aebd40315bc` rejected a changed page and a paired write. Retrying a completion counted once. Completing another step on the same page advanced only that step. A step with extra instructions stayed in the browser.

A reviewer could reopen a completed step during a slow refresh. At `86a6e3071d6851901458c480ee8ac9edd3aace9f`, Home kept that step disabled until the next title arrived. In Chromium and WebKit at 390 pixels wide, the pages below the card stayed in place. Repeated taps sent one request. A lost reply left the result unconfirmed until Home refreshed.

These checks used React Native Web with synthetic responses. Both browsers completed a three-lesson course at 320, 390, 820 and 844 pixels wide. Expo SDK 59 bundled the changes for iOS and Android. The [native lesson checks](../mobile/README.md#live-lesson-progress) remain open.

**H5P authoring.** At 390 × 844, the draft toolbar intercepted taps on **Save metadata** after a validation error. An isolated browser check reproduced the overlap in Chromium and WebKit. With the dialog above the toolbar, both buttons worked in sequence at 320, 390 and 1280 pixels wide.

The [deployment test](../server/h5p-deployment-smoke.py) checks that the first draft request includes the source URL entered in the dialog. **Publish saved draft** appears after the first save. Editing the title disables it until the next save.

**Cloud workspace access.** The [browser check](../web/scripts/cloud-smoke.py) verifies the workspace URL and the destination of the Pages shortcut after switching workspaces or adding one to a plan. This works with an empty workspace before anyone has created a page.

**Automated checks.** The review used Node 22, committed lockfiles and synthetic data. Across the server, web and mobile runs, 588 server tests, 443 web tests and 64 mobile tests passed. The [learning path](../server/learning-path-smoke.mjs), [paired phone](../mobile/learning-smoke.cjs) and [procedure replacement](../scripts/qa/procedure-change/lessons.py) checks passed on a disposable instance.

**Release boundary.** Expo Go ran on Android 13 and 15 emulators with SDK 59. The generated iOS project, JavaScript export and Swift inbox tests passed. [MOBILE-02](#external-trials) remains open. The [device checks](../mobile/README.md#device-acceptance) still require a signed build and a physical iPhone.

**Known limits.** If the browser fails to open, close and reopen the lesson to restore **Mark complete**. The demo can display literal Markdown after an edit. To reread a completed demo lesson, open its page in Library. At 320 × 640 with 160% text, Android shortened two tab labels and wrapped the time suffix.

## Original roadmap queue

Work follows [the proposed queue](ROADMAP_TASKS.json) from commit `d6f93691d56f255cb800fd60cf0faef37bafb597` with local changes. The earlier release tag `v2.2.0-rc.1` points to `0bcb35d55660382beb1892584555fef6c3746d13` and lacks parts of this workflow. These checks use isolated local fixtures. No publication, deployment or production acceptance is implied.

## Outcome

All 21 tasks with local prerequisites passed their checks. The six [external trials](#external-trials) remain open. The figures below describe the original run. The [workspace and mobile checkpoint](#workspace-and-mobile-checkpoint) records subsequent verification.

| Clean Linux run | Passing tests | Other checks |
| --- | ---: | --- |
| Server | 509 | H5P setup, TypeScript and build |
| Web | 316 | TypeScript and production build |
| Mobile | 21 | TypeScript and iOS export |
| Total | 846 | No skipped tests in these three suites |

The clean run used Node 22.24.0 and each project's lockfile. Separate checks passed for the seeded application, all 64 MCP checks, the Content API across two local instances, the learning path, training games and 44 H5P database checks. The credential boundary and whitespace checks include new files. The web build still reports large chunks. React's server rendering tests also produce warnings.

All 34 headless browser scripts in the web CI job passed together on a fresh Vite server. An initial Copilot account-switch assertion timed out on a long-running development server after hot reload. It passed on clean servers for both the baseline and the changed tree. The separate headed WebGPU job and remote CI were outside this run.

HTTP and local test HTTPS both passed the built H5P editor and player checks. The test recovered from a failed editor dependency, rejected a revoked launch and replayed an imported activity with media. Checksums for all 4,789 content and library files matched across a server replacement. The edition browser check passed separately, including previous receipts and old text export.

The Compose configuration checks passed for private, hosted and Cloud settings and both TLS storage options. The local Slack simulation, four Hermes plugin checks, 18 Google adapter checks and five Relay CLI checks passed. No external messages or account links were involved.

Two low-priority labels remain. The owner group list uses the plural for a single learner or manager. Memory uses the plural for a single conflict. The underlying counts and permissions passed.

### Upgrade considerations

Use the [recovery rehearsal](../scripts/qa/recovery/README.md) before changing a private installation. These tests cover the schema change from 146 to 160. Confirm an independent sign-in path for existing SSO accounts first. Older unbound Content API credentials need replacement. Update the companion alongside the server. Review uncertain approval receipts before repeating a write. Historical uploads count toward storage.

## Wave 1

### LEARN-01 · Verified locally

Authors previously had to recreate an exercise each time they started from a saved page or notebook. They can now review up to twelve cards, save directly to Dialog Cards 1.9 and open Studio. Migration 148 retains the original source identity, revision and applicable release on the activity. A new source revision requires a fresh review. The initial receipt survives retries and later edits.

- `server/training-game-smoke.mjs` passed for page and notebook creation, cross-workspace and viewer denials, stale inputs, concurrent retries, later source edits or removal and all seven existing game formats.
- `python server/h5p-browser-smoke.py --source-cards` passed in Chromium on a disposable stack with `SET_DISPOSABLE_TEST=1` and its `SET_TEST_PORT`. An editor and owner created, played and edited real cards by keyboard. The test checked native export parameters after reload, preserved edits across a failed media upload and successful retry, attached both activities, assigned a learner and played the published version.
- `web/scripts/training-game-smoke.py` passed in Chromium and WebKit with synthetic missing-library and lost-reply responses. Empty text is rejected. The workflow samples the first 20,000 characters and does not transcribe images.

### LEARN-02 · Verified locally

Learners previously received no warning each time they opened an activity without resume support. The player now reports support from the loaded H5P instance. Advanced Text 1.1 displayed the restart notice, and Dialog Cards 1.9 restored card two after a confirmed autosave in a second Chromium context. Another learner and a republished revision both began at card one. An unpublished launch was rejected.

Home and My Tasks linked to the same lesson and showed the same deadline. Required work preceded a due practice item. The assigned roster, progress report, schedule and mastery matched before and after practice. The disposable H5P integration suite passed 44 checks including the assessed-attempt count, the general API smoke passed, and the player fixture passed in Chromium and WebKit. Resume still depends on the library and a successful save before leaving the activity.

### ACCESS-01 · Verified locally

The Chromium signup and recovery test passed against separate HTTPS Cloud and Community projects with local mail capture. It covered a complete subdomain, incomplete domain feedback, the Cloud password-free setup form, Community password validation, successful logins, expired and reused links, a rejected delivery followed by recovery, identical forgot-password responses and a check for usable links in server and web logs. The Cloud API and owner/member browser tests and the Chromium/WebKit signup fixture also passed. The local mail and billing fixtures do not verify an external provider.

### RELAY-01 · Verified locally

The standalone smoke, CLI and relay-switch tests passed. The [private two-operator drill](../scripts/qa/relay/failover.py) restored two fictional workspaces in 11.0 seconds on the final build, measured from stopping the first relay through validating both connections. An earlier run took 9.3 seconds. This excludes manual entry time, builds and provisioning. Public DNS was unavailable. Both clients and the original workspace checked the standby over trusted test TLS before disconnect. A new code replaces the previous unused one, so the owner finishes each pairing before issuing the next code.

The [switch procedure](CLOUD_RELAY.md#connect-your-private-workspace-or-switch-during-an-outage) required a local disconnect in each workspace, changing the operator configuration, recreating the server, owner pairing and enabling the intended channels. Synthetic browser and MCP clients needed fresh credentials on switch and retained them through a standby restart. Both local workspaces remained accessible. Viewer pairing, revoked devices, unpaired names, cross-workspace and old credentials failed. The returning operator required explicit stale route removal. Turning Relay off restored local-only use. Mobile QR replacement and Slack gateway reconfiguration remain untested.

### TEACH-01 · Verified with a fake desktop and disposable server

Missing and duplicate titles could expose another window on every unmatched request. Previously queued commands could also run after revocation. A local confirmation, exact process and window, live task claim, foreground check and prior capture now guard input. The terminal and Settings offer stop controls. Migration 149 retires unverifiable in-flight claims. Update the server and companion together.

Eleven fake-driver tests passed, including all five input types, lost focus during capture, stale element tokens, reassigned IDs, missing process, stop and revocation. The training smoke verified denied and allowed task access, second-device and repeated result rejection and cancellation of queued and claimed jobs. No real desktop was captured or operated. A delivered OS command cannot be recalled. Unsupported focus reporting blocks capture. Ruff passed on the new Python modules and the syntax and undefined-name checks. A broader optional scan retains 17 pre-existing warnings in the companion (exception handling, subprocess check settings and import order).

## Wave 2

### PROC-01 · Verified locally

Moving a page-built activity to a notebook left its old instructions playable whenever the page's procedure changed. The mixed-format drill reproduced this before the fix. Review now follows the saved source through moves and copies. Two provider-free `run.mjs --gate` runs on separate fictional workspaces found 20 of 20 affected items, zero false alerts, zero critical misses and eight of eight correct retrievals each. These public cases cannot establish independent accuracy.

| Surface | First release | Replacement | Reviewed rollback |
|---|---|---|---|
| Required lessons and Home | Pass · resume at lesson two | Pass · new assignment | Pass · new release, original edition, no inherited progress |
| Study guide | Pass · formatted table and image | Pass · old link withheld | Pass · old link remains withheld |
| Audio overview | Pass · local voice and text fallback | Pass · old link withheld | Pass · old link remains withheld |
| Flashcards | Pass · approved answers | Pass · old link withheld | Pass · old link remains withheld |
| Practice quiz | Pass · no assessed attempt | Pass · old link withheld | Pass · old link remains withheld |
| Seven game types, moved cards and copy | Pass · published launches | Pass · old grants and republication rejected | Pass · old launches rejected |
| Follow-up | Pass · personal progress, learner denied report | Pass · one assignment and notice | Pass · role change invalidates old selection, retry delivers once |
| Ask and search | Pass · current guidance | Pass · replacement guidance | Pass · original guidance despite live edit |
| Agent by ID and title | Pass · original release | Pass · new release | Pass · rollback release |

`lessons.py` used Chromium, local image, audio and video, a synthetic voice and a stale proposal. The replacement and rollback intentionally withheld the original study links. The database tests cover repeated positions, immutable records and an unchanged reissue. At simulated day seven, 4/5 earned mastery and 3/5 did not. Reissue cleared current mastery while preserving previous responses, acknowledgements, quiz attempts and checkpoint results. No participant study or real elapsed-day observation took place.

### TEAM-01 · Verified locally

Managers previously needed broad access for each follow-up. [Procedure groups](PROCEDURE_CHANGES.md#learner-follow-up-and-mastery) now let an owner delegate reporting and assignment separately to viewers. Existing editors keep workspace reporting. The shared activity feed previously exposed other teams' assignment counts on every write. Only owners can see these group and assignment audit entries.

The database tests passed scoped missed checks, score totals, hidden keys, duplicate membership, a mixed unauthorized batch and grant removal. `scripts/qa/procedure-change/groups.py` passed with eight synthetic accounts in Chromium, including a 360-pixel report, a 390-pixel assignment screen, membership removal, revocation while the confirmation was open, one delivery on retry, and API and agent audit controls. The existing alignment and procedure-work browser regressions passed. A group grant applies to approved procedure releases. It does not confer workspace editing, general gradebook access or recurring rule administration.

### COURSE-01 · Verified locally

An author changing a sentence through Markdown could lose formatting throughout that lesson. [Import training](CONTENT_API.md) now supports plain-text edits inside native marks and table cells. The conversion preview flags losses. A restore point stays with each lesson until save, split or publication. PowerPoint speaker notes remain private. Lesson notes are included in the course.

The Office and package suites passed 34 tests and the draft suite passed nine. `scripts/qa/procedure-change/portable.py` passed both two-lesson DOCX and PPTX scenarios in Chromium. They cover the same words in two different lessons, one edited paragraph, Escape, conversion preview, cancellation, reorder and restore. Both tests checked inactive links, exact submitted blocks, merged cells, bold and underline, captions, notes, recall pairs, order and byte-identical re-export after a clean import of a repeated image. Missing and altered files left no published paths or files. The existing three-lesson image, audio, video, role, retry and mobile checks also passed.

### RELAY-02 · Verified locally

Every rebuild during a registry outage could block a new operator. The optional [offline kit](CLOUD_RELAY.md#prepare-an-offline-recovery-kit) pinned a 63,630,336-byte Linux amd64 image archive and recorded the checkout revision and modified inputs. A changed archive failed before container creation. The five CLI tests and standalone smoke passed with the original online command and the offline CLI.

The [second-host run](../CONTRIBUTING.md#standalone-relay) used a separate Linux VM and Docker 29.10.1 with empty storage, no default route and a failed registry pull. Its first private proxy lacked a return path. Using a loopback forward kept the guest isolated. The final kit restored both workspaces in 69.2 seconds from outage through validation, including VM startup and fresh pairing. An earlier run took 93.2 seconds. Restart, key revocations, old route rejection, return to local access and shutdown passed. This measures software emulation on one machine. Public DNS, trusted production certificates, operator response time and physical hardware remain outside the trial.

### OPS-01 · Verified locally

Every bucket-backed file would be missing from a volume-only restore. The [recovery rehearsal and rollback steps](../scripts/qa/recovery/README.md) define the budgets and isolate two fresh Compose projects. The probe runs only a loopback subset of the compiled API. The source stopped before the destination opened the encrypted copy. No public ingress, deliveries or scheduled work ran.

The latest rehearsal used server commit `7a03ffe905a90d904cf5ad5d7c49c3539b333d01` and the updated recovery probe. Each of the four workspaces had a learner with a saved bot and reply style, a manager who reset their bot, and an owner using the account default. The probe checked each member’s view and rejected a stale save after reset, including after the restart.

| Check | Local measurement with schema 160 |
| --- | --- |
| Baseline image | `sha256:be40fe916af326d35fe8d953a9706ca896a649878ae162f5a93f431ad7c8b3c6` |
| Updated image | `sha256:95c024b5ce92b2ee9d3f0b469fdabf9fffb5406bbf04e5e975793bcb4b719759` |
| Migration from 146 | 102 baseline rows, four media, active releases and prior receipts matched. Old API credentials were rejected and replaced within their original scope. |
| Encrypted recovery | 10.44 s of 180 s, damaged copy and wrong key rejected |
| Restart | 8.5 s of 90 s, migration replay unchanged |
| Loss | Zero changed or lost records across 291 inventoried rows, two local files and two RustFS objects |
| Access | 24 permitted and 36 denied checks on upgrade. 40 permitted and 44 denied checks on restore, restart and final inspection including private demonstration evidence and personal bot settings |
| Concurrent reads | Four workspaces and 12 clients, 600 calls, 120 deliberate denials, 0 unexpected results, p95 63.61 ms of 500 ms |

All gates passed. The write-free cut and small synthetic data set do not measure live traffic, replication lag, provider performance, post-cut data loss or key escrow.

### RESEARCH-01 · Verified locally

An interrupted run could stop indefinitely or publish after its author cancelled. Migration 151 and the Python and TypeScript workers keep private checkpoints under one run claim. Publication is atomic, cancellation is final and retries preserve the original collection limits. The run view offers recovery to authorized members.

The [restart rehearsal](../scripts/qa/research/README.md) rejected five delayed writes in each of collection and synthesis. A cancelled embedding created no visible artifacts. Killing the indexing process after the first source, restarting both workers and retrying five times concurrently gave two unique sources, one report and one study deck. Browser recovery reused the outline and first source. Expired, viewer and non-member retries failed. Five Python unit tests and focused Ruff checks passed. The rehearsal uses synthetic responses and exercises no public sites or external models.

## Wave 3

### HISTORY-01 · Verified locally

Every formatting-only or title edit used to disappear from the Markdown timeline. A lost file upload reply could cause a duplicate. The [history guide](SHARED_KNOWLEDGE.md#revision-history) describes the new UUID checks, private history permissions and workspace retention boundary. Replace and restore keep immutable file URLs. A modern page save captures the rich document along with its Markdown. A legacy client without a full base can only check the fields it sends.

The [browser and API test](../scripts/qa/knowledge/history.py) passed with synthetic web, HTTP, OAuth MCP and private sync writes, including an identical retry, simultaneous saves (one success and one conflict), viewer denial, disconnect, editor and reader reload, upload, replacement and restore. PostgreSQL fixtures retained legacy, deleted and revoked evidence and rejected tampering. Forced transaction failure left history unchanged. All 501 server and 305 web tests passed after adding a multipart retry header regression. Historical uploads count toward storage. Previously lost content is unrecoverable.

### HISTORY-02 · Verified locally

A Markdown-only merge discarded formatting and gave a reviewer no independent record of contradictory instructions. Migration 153 retains the review, digest and chosen sources. [Merge review](SHARED_KNOWLEDGE.md#merge-ten-standalone-pages) checks full source fingerprints and rebuilds the rich result inside the approval transaction. The comparison uses a limited set of explicit patterns. It cannot resolve meaning or certify the accuracy of rewritten prose.

The [synthetic owner rehearsal](../scripts/qa/knowledge/merges.py) passed with ten pages, two conflicts, an underlined table cell and one diagram repeated in two identical sections. An omitted table, unknown widget, unresolved choice, stale digest, renamed source and unauthorized reviewer all failed before publication. Approval and retry produced one page. Grouped undo restored ten original documents and a later edit prevented a subsequent undo. All 28 focused regression tests passed.

### AGENT-01 · Verified locally

Two installations for one sponsor and client previously shared access, so stopping one interrupted both. Migration 154, [installation controls](SHARED_KNOWLEDGE.md#agent-access-and-review) and the [Content API](CONTENT_API.md) give each its own policy, attribution and credential rotation. Older unbound Content API credentials need reissue. Historical call logs cannot identify an individual installation retroactively.

The [two-stream test](../scripts/qa/knowledge/agents.py) passed. One active subscription delivered the next change while the other closed on pause and again on revocation. Single-use OAuth refresh, independent API rotation, workspace and collection checks, direct HTTP review restrictions, denial of self-authorization, immutable attribution and repeated revocation passed. All 54 focused tests passed, including migration of an existing shared grant.

### SYNC-01 · Verified locally

An editor using an offline connector loses the sequence of changes whenever several edits, renames or deletions arrive during a gap in notifications.

Migration 155 and [connector replay](SHARED_KNOWLEDGE.md#resume-a-connector) retain ordered metadata and issue installation-bound cursors. The [disconnected reader](../scripts/qa/knowledge/replay.py) replayed four events twice while a fifth arrived, updated one document, removed the deleted document, fetched the original attachment with no upload, and confirmed a conflict then its resolution. Self-originated changes, private notes and ungranted collections were excluded. Copied, stale and revoked cursors failed. The existing memory smoke and 16 focused tests passed, including a simulated Dropbox rename with the same SET ID. No live providers were contacted. A path alone cannot establish identity after an external rename. Missing originals are retained for review.

### COURSE-02 · Verified locally

An author moving a course between workspaces loses attached exercises on every lesson-only ZIP export.

Version 1 remains the ordinary lesson export. The [author ZIP](CONTENT_API.md#author-zip-with-practice-drafts) pairs frozen lessons with current attached exercise drafts. The [browser rehearsal](../scripts/qa/knowledge/transfer.py) passed in fresh workspaces with the legacy ZIP and seven generated formats. The native editor saved a PNG and an earlier export review became invalid. The imported card showed the same image, turned to the expected answer and reopened for editing. A retry kept one draft and both placements. Learners, unknown code, a missing dependency, changed ZIP bytes and corrupt media were refused. Limits are 20 practices and the existing 32 MiB media allowance. The complete Linux suite passed 505 server and 306 web tests and both builds.

### COPILOT-01 · Verified locally

An author can lose the status of a decision every time a request moves to another replica or the agent process restarts.

Migration 156 persists decision and execution separately. The [two-process rehearsal](COPILOT_APPROVALS.md#verification-and-operations) exercised the shared engine, authenticated HTTP and PostgreSQL with a synthetic model. Killing a worker before and after its H5P save produced uncertain receipts with zero and one draft respectively. Duplicate requests left both counts unchanged. A lost worker before claim, denial, expiry and loss of editor access each left zero drafts. All 16 focused server, 13 browser-state and nine popup checks passed. An interrupted side effect still requires inspection before a new request.

### RESEARCH-02 · Verified locally

A reader has to find the passage behind every claim manually, and a report can still display text each time a cited source becomes unavailable.

Migration 157 keeps private research separate until a user explicitly selects a destination. [The labeled trial](../scripts/qa/research/evidence.py) matched four passages and two absences, then six support labels independently. The report showed the contradictory passage with page and time links. The browser, HTTP and MCP lost access after revocation. A changed notebook source blocked follow-up materials. The earlier restart trial passed again with explicit workspace publication. Seven server and eight worker checks passed. This is a small synthetic corpus. Wording, numeric and negation checks cannot establish general factual correctness. Changes are checked against stored notebook sources, with no automatic re-fetch of live sites. Existing published copies remain workspace artifacts.

### ACCESS-02 · Verified locally

Every first sign-in through an issuer returning an existing email can match the wrong account without the member confirming a link.

Migration 158 supports two independently configured issuers. The [local issuer pair](../scripts/qa/identity/README.md) passed email overlap, a changed email, a different subject, confirmation in the wrong session, refusal, duplicate confirmation, unlink, session invalidation and sole-owner recovery. Eight focused tests passed, including simulated Slack claims. Existing SSO accounts must recover or use an established SET sign-in to enroll. Verify that path before upgrading. No live issuer was contacted.

## Wave 4

### MOBILE-01 · Verified locally

Learners miss each fixed edition, procedure and assigned exam in the old Home view, and a queued edit can refer to an earlier release even when that page has identical text.

[Native Home](../mobile/README.md#learning-and-recovery) shares the web agenda. Direct learners can acknowledge online text lessons. Rich activities, exams and paired decisions use a personal browser handoff. Pending drafts remain recoverable after conflicts and across logins to the same server, account and workspace. Tests passed for 21 mobile cases and 16 shared web cases, TypeScript and the iOS export. [Encrypted pairing](../mobile/learning-smoke.cjs) passed personal read, denied reports and writes, revocation, read-only previous results and replacement. [Reissuing a course](../scripts/qa/procedure-change/lessons.py) rejected the old draft twice with no text or page revision change and kept the replacement at zero progress. The preview used React Native Web with synthetic fixtures. MOBILE-02 still requires an authorized signed build and physical iPhone.

### TEACH-02 · Verified locally

A reviewer working from a transcript alone cannot confirm what appeared on the screen at any step.

[The recorder](TEACH_AI_SKILL_LAB.md#record-a-human-demonstration) saves selected, redacted window stills with the demonstrator’s own action descriptions and timestamped transcript excerpts. Migration 159 separates that evidence from agent reports. [The local browser trial](../scripts/qa/knowledge/demonstrations.py) rejected full screens and a late picker after discard, ended the selected track on pause and stop, saved two of three stills, compared masked bytes and checked gaps. It passed retry, viewer, cross-workspace, agent and premature review checks. A correction retained the original frame, required fresh approval and exported its label without raw pixels or transcript excerpts. Fifty server checks and nine recorder checks passed. The synthetic picker used a canvas. No real desktop, model provider or target application was used. Execution remains untested.

## External trials

| Task | What is still needed |
| --- | --- |
| MOBILE-02 | [Simulator workflows and unsigned archive passed](#ios-release-checks). Verify [final distribution signatures](../mobile/README.md#ios-release-checks). On authorized physical devices, [check](../mobile/README.md#device-acceptance) cold and warm shares, encrypted draft recovery, retries, revocation, accessibility and push delivery. Record the build, device and OS. |
| TEACH-03 | An approved isolated application and scoped adapters to test a reviewed skill on two inputs and inspect the resulting artifacts. |
| CLOUD-01 | Authorized staging, test mail and sandbox billing to verify tenant limits, event ordering and paid-account recovery. Local signup fixtures cannot establish these results. |
| PROC-02 | A separate evaluator controlling unseen synthetic material, independent labels and frozen scoring rules. The public cases were used in development. |
| PROC-03 | An approved manager usability protocol, independent evaluators and consenting participants. |
| PROC-04 | A separately authorized, preregistered learner study with informed consent, blinded assessment and protected answer keys. |

The local tests used synthetic accounts, local services and disposable storage. No live operator, identity provider, billing service, real learner or production backup participated.
