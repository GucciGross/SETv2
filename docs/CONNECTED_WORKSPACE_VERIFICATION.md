# Connected workspace verification

29 December 2026 · First candidate · Synthetic data only

For the next build, see the [field school verification](FIELD_SCHOOL_VERIFICATION.md). It continues from this 27-journey baseline and records the new procedure, handoff, permission and restore checks. The original results below apply to the preserved tree `563f65a3387aa12b21fd34f3c7176599e4fa872e`.

Use the [workspace guide](WORK_SURFACES.md) for the user flows, the [HTTP and MCP examples](CONTENT_API.md#notes-canvas-work-and-memory) for integrations and the [test instructions](../scripts/qa/connected/README.md) to repeat the exercises. This record describes a working tree. No release, customer migration or production rollout took place.

## What changed

| Before | After | Why |
| --- | --- | --- |
| A new writer entered a workspace organized around shared content. | Choose **Write a private note** at setup. Notes, Canvas and Work sit alongside SET. Simple and Studio remain available in SET. | A personal thought can stay private in a team workspace. |
| Opening a different view could drop the selected learning material. | Return to the same edition, assignment, path step, notebook source or deck in the tab. Searches, credentials and one-time actions stay out of return links. | Learners can take notes and continue where they left off. |
| A conflicting save could require rebuilding a draft. | Independent edits can merge. A writer can compare overlapping text and an author can inspect a conflicting object field. | The person who knows the intended change makes the choice. |
| The shared board was difficult to reuse in fixed training. | Place and group editable strokes and shapes, link a source and insert a saved frame into a lesson. | Changing a drawing later leaves the approved illustration intact. |
| Page tasks, agent handoffs and reviews were hard to follow together. | An issue carries a source revision, assignee, discussion, dependencies, outcome and decision. The board and list use that record. | A reviewer can check exactly what changed without completing a page task or approving an unrelated publication. |
| A retained statement could outlive its evidence. | A memory quotes a specific source revision. Corrections keep the earlier version. Changed evidence and disputed statements are withheld from current recall. | The reader can distinguish a statement from evidence and check who can use it. |
| A learner could lose unfinished choices when leaving a check. | Save choices under the learner, release and stage. Allow an explicit submission after confirmation. | An interruption, reading a page or saving an answer earns no score. |

### Storage and access

The application keeps the existing workspace, editor, identity, page, file, connector, inbox, learning and research systems. Migrations [187](../server/sql/187_private_notes.sql) through [195](../server/sql/195_research_guidance.sql) are additive migration files. They extend the schema, including constraints and guidance views. There is no new required service or paid model. The server declares `yazl` directly for streaming ZIPs. Its version was already in the H5P dependency tree.

- **Notes** use a member-owned origin and existing knowledge revisions. A write-only agent capture returns identifiers. Reading or editing a saved note requires a separate grant. Private files have an owner-checked route. Linking from a shared object leaves its contents unchanged. Text lookup works during a local model outage. Meaning search is a separate opt-in with a local index.
- **Canvas and Work** use versioned workspace records. Field-aware patches and exact retries coexist with the original full-board version check. A canvas preview expires after 15 minutes. The saved version, affected fields and event ID identify the result. The handoff uses the existing agent inbox. An agent cannot approve its own result.
- **Memory** keeps personal, connection-specific and workspace records separate. A project filters records within that scope. Current source access is checked again on read. Duplicate, disputed and expired items surface for review. An approved instruction requires the exact approved evidence. A model-generated insight has no authority to supersede a release.
- **Learning** keeps a working page, approved edition, assignment, acknowledgement, saved draft, submitted decisions, practice and delayed recall distinct. The shared Graph and the approval preview show authorized relationships. Private notes and personal memories remain outside shared impact reports.
- **Connectivity** uses existing named grants, versioned HTTP calls, SDK declarations and MCP. Subscription notifications prompt a fresh authorized read. Consumers persist a cursor and deduplicate events by ID. A changed authorization set can require a new read. Background access and computer-use control remain separate.

## What ran

The initial clean revision passed 599 server tests and 457 web tests. A second isolated Linux checkout with the candidate files passed both locked installs, H5P setup, type checks, **610 server tests**, **480 web tests** and both production builds. The [connected runner](../scripts/qa/connected/run.py) passed **27 of 27** journeys in **664.2 seconds** through Nginx, including normal registration waits. The separate [SDK exercise](../scripts/qa/connected/sdk.mts) passed against the same contracts. The credential-path check and Git whitespace check included new files through a temporary index.

| Journey | Evidence observed |
| --- | --- |
| Capture, organize, find and leave | Chromium and WebKit opened the first note without training setup. Tests covered nested paths, links and backlinks, missing targets, templates, tables, images, media, history, interrupted saves, private grants, archive preview and repeat import. ZIP checks verified original bytes, frontmatter, relative links, folder export, interruption, retry and access revocation. |
| Author and learn | An editor inserted a canvas frame. An owner checked the preview and approved. A separate learner read the fixed illustration at phone width, recovered choices on a different browser, retried a failed save and submitted once. The earlier score remained 2/2 after reissue. Real H5P launches, activity source review, assignment, saved state and revoked access ran on a separate local stack. |
| Change an instruction | A draft edit left the approved answer unchanged. Reissue invalidated old guidance, changed memory state and blocked stale issue evidence. A human reviewed the updated agent submission. All eight [procedure benchmark](../scripts/qa/procedure-change/README.md) gates passed. In its labeled impact case the detector found all 20 expected items with zero extra matches. This small fixture cannot establish recall for arbitrary documents. |
| Collaborate and recover | Two writers edited separate blocks and then the same block. Two scoped agents made independent edits. Tests covered stale whole-board writes, conflicting fields, field-level receipts, duplicate actions, offline drafts, lost responses, reconnect, account changes, private event isolation and revocation. A live OAuth client kept its grant and cursor through a full Compose stop and start. An identical retry produced the original issue receipt and one event. Revocation closed the subscribed stream. |
| Retain and correct | A passage from approved material was recalled with its revision, corrected, inspected in history, withheld on source change and checked again after restore. An agent with a different installation and a separate member were denied private information. A correction in one window invalidated a removal prompt in another. A truncated export was retried and returned 105 scoped observations. |
| Research | Local fixed sources yielded 4/4 exact passages, two absent citations without invented text, and 6/6 support labels. The worker stopped after indexing one source. Five retries after restart produced two unique sources, one report and one study deck. Tests covered private defaults, owner-controlled sharing, revocation and withholding changed reports from guidance, recall and issue submission. |

The day-two and day-seven checks used three additional synthetic enrollments initialized 70 and 168 hours in the past, following the [continuity fixture](../server/test/procedure-continuity.test.ts). At 390 px in WebKit, practice left the state at `learning`. The two delayed submissions produced `mastered` and `decaying`. The owner saw one correct response out of two. These tests exercised windows, draft recovery and scoring. They do not measure long-term retention in people.

## Measured behavior

Use the [typing diagnostic](../scripts/qa/connected/note_latency.py) and [library test](../scripts/qa/connected/library.py) for the inputs. These are single-machine loopback samples. Browser timing starts at `beforeinput` and ends at a subsequent timer. Each document received 39 inputs. This excludes paint, the autosave delay and network durability. The script separately checks the saved Markdown.

| Interaction | Earlier working version | Rebuilt candidate |
| --- | --- | --- |
| 67,728-character document, median / p95 | 22.1 / 25.4 ms | 5.9 / 16.4 ms |
| 31,688-character document, median / p95 | No comparison recorded | 4.2 / 16.9 ms |
| Three saves and navigation after a rename, full library lookups | 15 requests, 750,287 decoded bytes | 0 full library requests |
| Open 476 notes in 164 folders | No comparison recorded | 0.40 s Chromium, 0.94 s WebKit |

The writer delays repeated document conversion and the library updates one saved entry at a time. Opening the first blank title from onboarding took 0.23 s in Chromium. The first opted-in meaning lookup took 1.01 s with indexing and debounce. An export with 560 notes and 106 attachments containing 40 MiB of media completed in 1.65 s. Timing varies with machine load, model and storage.

## Upgrade, restore and restart

The [recovery procedure](RECOVERY.md) describes the required keys, empty destination, matching images and limits. No shared volumes were used. The exercise used local PostgreSQL 16.16, Docker Engine 29.9.2, Compose 5.6.1 and age 1.4.0.

| Exercise | Observed result |
| --- | --- |
| Release upgrade | The tag started at `101_site_admin.sql`. After 94 migrations through `195_research_guidance.sql`, the same two accounts could open the original workspace. The share identity, authorized image bytes, path, due date and progress matched. The learner could not open the manager report. The current public page renders a description for a shared image. Its share-authorized file request returned the original bytes and a bare anonymous request was denied. |
| Rollback rehearsal | The tagged installation took 10.66 s to capture and 8.17 s to restore to an empty project with the old images. The original HTTP checks and the separate learner and signed-out browser reads passed there. No downgrade ran over the upgraded schema. |
| Current installation | With the writer stopped, the encrypted capture took 13.82 s and totaled 14,382,201 bytes. Restoring into a different project took 10.68 s. The helper compared the public tables, sequence values and complete local data inventory before starting SET. A second attempt refused the occupied target. |
| Application recovery | After startup and another full stop and start, the earlier revision, link, frontmatter, exact attachment, peer denials, H5P launch, prior 2/2 score, unsubmitted choices, observation correction, accepted issue and two board versions remained available. Chromium and WebKit opened an owner’s note at 1,280 px and a learner’s restored choice at 390 px. |
| Bucket and concurrency | The [separate trial](../scripts/qa/recovery/README.md) restored 326 synthetic rows, local files, server keys and a private test bucket. Both damaged data and the wrong key were refused. All 40 allowed and 44 denied controls passed after restart. Twelve clients made 600 calls including 120 intentional denials, with no unexpected results and a p95 of 33.44 ms. |

The two current databases each had 6,164 private note records, 160 private file records, 7,031 knowledge revisions, 98 issues, 280 issue log entries, 109 canvas versions, 13 lesson illustrations, 595 observations, 639 observation versions, 62 procedure releases, three decision drafts and 37 responses. Each also had 67 note import records, 52 note grants, three private note vectors and 8,059 connector events. These counts supplement the inventory and application checks. A real recovery requires protected operator keys, verified off-host copies and independent coverage of any external storage. Redis, device drafts, certificates and operator configuration are outside the local snapshot.

## Review and limits

A separate reviewer used the running app in Chromium and WebKit with three people and two agent connections. A second pass exercised the corrected cases on desktop and phone layouts.

- A verbatim observation follows its replacement quote. A distinct authored summary remains available to edit. A direct attempt to reuse a removed quotation was rejected.
- An editor working alone can mark work done. Review needs another authorized person. A reviewer can inspect and refresh an outdated source without losing its earlier revision.
- A rejected agent submission returned to the same assignment with the reason. The agent had to accept again. It did not start a background task.
- An owner received an explicit update when another device or agent edited an open note. A second editor received no private identifiers. An overlapping local draft survived disconnect, reconnect and retry.

Browsers covered 320–1,440 px, keyboard navigation, touch emulation, reduced motion, dark mode and enlarged type. The review left minor limitations visible. At a narrow width and 200% text size the sidebar can feel crowded. Very long recipient names can truncate. A current-memory list with only withheld records can look empty until **Review memory** is selected. One resize frame can show the outgoing sidebar. Four pre-existing style warnings in `web/src/index.css` remain.

**Native checks** passed TypeScript, 71 Node tests, six Python tests, Expo’s generated iOS project checks and the iOS bundle export. A separate offline Linux Swift 6.0.3 run compiled Expo’s payload types and passed the share-inbox tests. The mobile client harness exercised real HTTP, local SQLite, queued writes, paired restrictions, draft conflicts, interrupted checks and revocation. No shared Mac, signed build, simulator, physical iPhone or iPad was used in this pass. The harness cannot verify native text input, device encryption, signing, push, screen reader behavior or gesture feel. See the [iOS gates](../mobile/README.md#ios-release-checks).

**Compatibility checks** included learning, content, training games, H5P assets and embeds over HTTP and local TLS, source revision checks, public entry, knowledge history, editor and subscription tests, local enterprise and Cloud fixtures, storage recovery, MCP, agent handoffs, Hermes and a local connector stub. The broad `server/smoke.mjs` run passed 274 checks. Its one public catalog lookup failed on the outbound-isolated network. A fresh demo database and a test-only two-entry response for that specific listing exercised all 275 checks successfully. This verified catalog handling locally. External catalog results, paid services, real billing, federation and production devices remain unverified.

**Boundaries** remain deliberate. The board is bounded and shared per workspace. The conflict workflow uses explicit saves, comparisons and retries. It does not provide per-keystroke coediting. A CSV becomes a table with a preserved original file. Other applications’ formulas, permissions, automation and proprietary formatting cannot be reconstructed from that table. Meaning search is opt-in. Memory review uses source checks and deterministic suggestions on demand. It does not run continuous model-based consolidation. Staying offline can preserve eligible drafts on the same device, subject to storage availability. A browser draft is not an installation backup.

## Reference study and source pins

- [Notion’s first page](https://www.notion.com/help/create-your-first-page) and [export formats](https://www.notion.com/help/export-your-content) informed the blank writer and review of Markdown, CSV, nested files and skipped entries. [Obsidian links](https://help.obsidian.md/links) and [backlinks](https://help.obsidian.md/plugins/backlinks) informed relative resolution, aliases and the distinction between an explicit reference and a suggestion.
- [Excalidraw’s alignment code](https://github.com/excalidraw/excalidraw/blob/65d0ecd9010eb5aaba3e504ca7c5bf851e36489e/packages/element/src/align.ts) and [group handling](https://github.com/excalidraw/excalidraw/blob/65d0ecd9010eb5aaba3e504ca7c5bf851e36489e/packages/element/src/groups.ts) use geometry and group boundaries. The repository has an [MIT license](https://github.com/excalidraw/excalidraw/blob/65d0ecd9010eb5aaba3e504ca7c5bf851e36489e/LICENSE). SET retained its own DOM and SVG board, shared page cards, text alternative and H5P frames.
- [Plane’s issue model](https://github.com/makeplane/plane/blob/d0fef750515ea58114b1f2509127566b605acaf7/apps/api/plane/db/models/issue.py) and [work item guide](https://docs.plane.so/work-items/create-and-manage-work-items) informed the use of one record for filtered views. The inspected repository uses [AGPL v3](https://github.com/makeplane/plane/blob/d0fef750515ea58114b1f2509127566b605acaf7/LICENSE.txt). SET kept its own inbox, assignments, sources and decisions.
- [Hindsight’s memory engine](https://github.com/hindsightai/hindsight/blob/f96517530ee95852d5a47dcee320c6f61d1c493a/hindsight-api-slim/hindsight_api/engine/memory_engine.py) separates retention, recall and reflection. Its retrieval combines semantic, lexical, graph and temporal evidence with ranking. Its observations consolidate supporting memories. The inspected repository has an [MIT license](https://github.com/hindsightai/hindsight/blob/f96517530ee95852d5a47dcee320c6f61d1c493a/LICENSE). SET uses PostgreSQL records with dates, literal evidence, scoped recall and explicit correction. That keeps revocation and approved editions under the existing authority and avoids requiring a second service.

These were design and architecture references. No third-party source from those projects was copied into SET.

The base was `main` at `6fc14591a269bbe6a726ebde3b5e26b802eeb0f0`, also the remote head when checked. The release tag `v2.2.0-rc.1` resolved to `0bcb35d55660382beb1892584555fef6c3746d13`, 286 commits behind it. Separate checkouts pinned both revisions. The candidate included the local edits and new files. The additional storage migration trial used baseline `d6f93691d56f255cb800fd60cf0faef37bafb597`. Node was 22.24.0 on Linux. Playwright was 1.57.0 with Python 3.14.10.

| Candidate directory | Git tree for the local source and tests |
| --- | --- |
| `server` | `91269e8532aff0486cd43a3575c63dd33f248f87` |
| `web` | `7db13cdf5b5581a58f6c59df5282c258bba7d25f` |
| `mobile` | `fdd621f6e56e8ada32554d8a1d9847dcbc737ac5` |
| `examples/content` | `b9ecdbac1bf37e2937dead6a642911799bfdd3aa` |

Source pins do not freeze base images. These are local image IDs from the recovery exercise. Keep actual images separately for an operational restore.

| Image | Local SHA-256 |
| --- | --- |
| Tagged server | `61bae16f869c0d0785d5442d585d28f2bbde01c0f807cbdf167584577cd4e80a` |
| Tagged web | `3cf66e326d45d49d558d9c32fc1f6543a40891d8369bf30c3867772a3de2abe1` |
| Candidate server | `f46340ee16db9c5dd4c105c103dbffc8396b516da9b9908ae46ef5ca87dfdd53` |
| Candidate web | `3759e9296152074eb34d8a71171136139f7afde3c7c7556764cb1dec5e85013c` |
| Database | `e6d8e5e37ceb25639628e11ca011b90ff6f2b7beb9c2698b2575f3b0038a4c30` |
| Local intelligence | `2a6ab75595ab71a5179896777bd2203d91ff0fef7ab9a9f10edb58e20292bbb4` |
| Redis | `7f7d30b7fdd09467bac58198a1f166dd69789d348d4fe859cccb20e0cf287fbe` |
