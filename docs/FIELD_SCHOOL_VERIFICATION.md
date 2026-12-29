# Field school verification

29 December 2026 · Self-hosted Community · Synthetic accounts and files

An inspector reports a new orange tray. Can the team change an approved instruction, teach the change and check the diagram without revealing the inspector’s private notes? This exercise followed one sample from the original Markdown file to a reviewed outcome. Later, the inspection changed again. The supporting claim left current recall. The approved instruction and earlier decisions stayed available.

[Use the workspace](WORK_SURFACES.md) · [Implement the consumer](AGENT_WORKFLOW.md) · [Repeat the exercise](../scripts/qa/connected/README.md#run-the-employee-agent-example) · [Restore a separate installation](RECOVERY.md)

## Source and environment

| Pin | Revision |
| --- | --- |
| Starting main | `6fc14591a269bbe6a726ebde3b5e26b802eeb0f0` |
| Preserved [workspace candidate](CONNECTED_WORKSPACE_VERIFICATION.md) | `f868c06ae13f8e6ff966d9d70b001b3f930d854b` |
| First integrated build | `d23937825e1c55741bd8b33a3f803de5829c3725` |
| Full 36-journey run | `1110c3af49e2a355827b683beea77ea91cb10dd0` |
| Final application, screenshots and ten focused journeys | `ba742258a96eeefeac74fd0f6f3338afb4c68ba4` |
| Reviewed server image | `sha256:f6cc07f9f42b3ff07d3a803d710c2b2b0b6175101e7c8536fefb992611e1a841` |
| Reviewed web image | `sha256:7cc5d06e5c07ec20dc0369609b709c08c299b09b2410a2623364034354b7d520` |
| PostgreSQL image | `sha256:e6d8e5e37ceb25639628e11ca011b90ff6f2b7beb9c2698b2575f3b0038a4c30` |

The original recovery patch reconstructed the preserved candidate tree. The new changes extend that tree. Migrations [196](../server/sql/196_sop_evidence.sql) through [200](../server/sql/200_note_import_undo.sql) add evidence references, private excerpt receipts, correction proposals, canvas links and import reversal. Existing identities, pages, releases, assignments, connections and deployments retain their roles. No new service or dependency is required for this workflow.

Tests used separate Compose projects, fresh volumes, local secrets from `scripts/init-env.sh` and loopback ports. The API had no Internet route. Fresh Linux builds used Node 22.24, locked offline installs, cached H5P assets and existing SET runtime layers. The local build replaced the application bundles and SQL and retained the existing Windows companion download. These image IDs identify those builds. A build that fetches every base and dependency from public registries was outside this run.

## Follow the records

The [fixture](../scripts/qa/connected/fieldwork.py) took 22.8 seconds to seed and exercise the linked case. It combines real HTTP and MCP calls with [separate browser sessions](../scripts/qa/connected/fieldwork_ui.py) for an editor, owner and learner. Two deterministic clients act under separate grants. No model decided what to write, publish or accept. The short IDs below identify the records in the local 26-screen walkthrough. A repeat run generates new IDs.

| Step | Observed result |
| --- | --- |
| 1. Import privately | `Field/Visits/East counter.md` became note `ddd47038` with revision `fb6b437d`. The original frontmatter, reciprocal Inventory link, personal reminder and PNG survived export. The agent could not read the private note. |
| 2. Share one sentence | The writer confirmed “The intake desk now has one orange tray for orchard samples.” SET kept the writer, note revision and text offsets on the private side. The shared page `1d1680ce` and workspace observation `41cc1405` contained the selected evidence. The unrelated reminder stayed private. |
| 3. Propose and approve | The HTTP client verified the green-tray passage against release `3498d8ca` and proposed orange in suggestion `7004c498`. An editor reviewed the source and wrote decision questions. The owner approved release `2710c5b2`, edition `b27cb967`. Both clients and the learner received the same approved wording. |
| 4. Practice and decide | At 390 px the learner acknowledged the change, saved one answer and reloaded. The second choice failed to save offline. Submission stayed disabled. Retry after reconnect restored the draft. Explicit submission scored 2/2. The previous score stayed 2/2 on its own release. No delayed check was credited. |
| 5. Correct memory | The old instruction left current recall. A person reviewed and accepted correction `ec0b7d18`. Version 2 of `e44a2c5a` cites the new release and revision `d54db653d89a1eae5151225b529181c9`. Version 1 records its successor. The proposing connection and deciding person remain distinguishable. |
| 6. Link the diagram | The owner checked the source before publishing H5P activity `b5b7cb23`. Its published source revision matched the reviewed card source. The learner had no author metadata. A previewed canvas patch linked the inspection, approved card `56357a28` and practice frame `675cbe3c`. Replay kept one change. |
| 7. Check the work | Issue `fda43db9` cited the procedure, card, inspection and shared plan. An explicitly authorized agent handed it to a second installation. The MCP recipient checked the approved text, revision and release against the saved card. It submitted evidence once across a retry. Self-approval failed. A person accepted it. The assignment, submission and acceptance events begin `3f5a0078`, `7b9aa60f` and `a59c0c8c`. |
| 8. Change the evidence | The inspection changed. The memory disappeared from current recall, the source card and issue showed a changed reference, and the owner could reopen the affected procedure. The earlier review, approved edition, practice source and human decision remained intact after recovery. |

The only deliberate transfer of private text into shared content was the confirmed passage. The agent also created a shared plan and deposited a separate private note. Deposit gave no read access. An explicit per-note grant allowed a private issue link. Another member could not discover it. Removing that grant closed access again.

## Authority, retries and review

Both running installations reported [Content API](CONTENT_API.md) version 1.2.0 and the same 270 named tools. The HTTP, OpenAPI and MCP catalogs agreed on all 270 input schemas and 59 published result schemas. The SDK declared the same 59 typed operations. They included all 29 operations requested by the [local HTTP consumer](../scripts/qa/connected/consumer.mts). See the [catalog checks](../server/test/workspace-actions.test.ts) for the comparisons.

An operation required the sponsor’s permissions, installation policy, current credential and resource access to agree. The fixture negotiated MCP `2025-11-25`.

- [Transport checks](../scripts/qa/connected/transport.py) used a narrow HTTP key and a separate OAuth grant for the same installation. Rotating the key denied the old one with 401. A valid key with insufficient scope returned 403. Revocation closed the event stream and the OAuth connection then received 401.
- [Subscriptions](../scripts/qa/connected/agents.py) resumed after a full stop and start of the test project. The restart exercise took 22.5 seconds. A lost reply, duplicate delivery and cursor replay preserved the issue receipt and one logical event. The consumer rechecked scope before resuming. A changed authorization binding invalidated the old cursor.
- Separate accounts, workspaces and installations could not use another party’s private note, memory, proposal or cursor. Stale evidence blocked approval. Inferences, private sources and circular evidence could not support a procedure update. An ordinary page with a null release ID failed the approved-passage helper.
- Independent note, page, issue and drawing changes survived concurrent edits. Overlapping fields required reconciliation. A second proposal could coexist until a decision made it obsolete. An edited statement kept its human attribution. Shared records exposed no private note contents or backlinks.

## Independent review

A fresh reviewer used the running product at desktop, tablet and phone sizes with synthetic roles. A second pass exercised the changes below and reran the full suite against one pinned build.

| Before | After | Why it matters |
| --- | --- | --- |
| Shift and the arrow keys failed to select a passage in the read-only control. | Select by keyboard or trim an editable copy. The server requires one exact match. Chromium and WebKit excluded the private second line. | A keyboard user can share a sentence without exposing the rest of the note. |
| A tablet search could leave its only match offscreen in the last board lane. | Work opens as a list when lanes do not fit. An explicit board preference survives. A filtered board reveals the matching lane. | The first useful result is visible at 820 and 1,024 px. |
| A changed source opened the fixed edition and lost the reviewer’s place. | Authorized reviewers can open **Review procedure** and go back to the same observation. A learner sees only the fixed edition. | An editor can investigate a change without confusing the working draft with current guidance. |

The [workspace guide](WORK_SURFACES.md) describes the four surfaces. The gallery includes actual screens from the reviewed build, including the isolated restore. Chromium and WebKit sessions at 320, 390, 820 and 1,366 px checked navigation, keyboard focus, local images and reload. Product checks also included touch emulation, landscape, dark mode, reduced motion and a desktop up to 1,440 px.

## Regression and performance

| Check | Previous candidate | Reviewed candidate |
| --- | --- | --- |
| Linux server | 610 passed | 615 passed, H5P setup, type check and production build passed |
| Linux web | 480 passed | 487 passed in 89 files and production build passed |
| Mobile | 77 passed | 71 Node and 6 Python tests passed |
| Connected journeys through Nginx | 27/27 | 36/36 in 810.5 s including normal registration waits |
| 31,688 characters, median / p95 | 4.2 / 16.9 ms | 3.1 / 16.2 ms |
| 67,728 characters, median / p95 | 5.9 / 16.4 ms | 4.8 / 15.4 ms |
| 476 notes in 164 folders, Chromium / WebKit | 0.40 / 0.94 s | 0.39 / 0.96 s |
| ZIP with 560 notes, 106 attachments and 40 MiB of media | 1.65 s | 1.54 s for the successful download after an interrupted transfer |
| Opted-in local meaning search with indexing and debounce | 1.01 s | 1.13 s |

One fresh Community registration reached the focused title 0.15 s after choosing **Write a private note**. Automated typing and the first confirmed save took 1.13 s from the same click. The connected onboarding test measured 0.26 s to focus. These are individual loopback samples. Typing measured 39 inputs per document from `beforeinput` to a subsequent timer, excluding paint, autosave delay and network durability. Three saves and navigation after a rename triggered no full library reload.

The local semantic service ran on synthetic notes with explicit consent. Member isolation, deletion and opt-out passed. Text search also worked with the service stopped on the upgraded first build. No external provider received notes. Memory review is an on-demand check for stale, conflicting or repeated claims. The exercise made no model-generated inferences or claims of long-term retention.

The client examples passed 19 tests. Both typed consumer fixtures compiled. The live SDK exercise, learning path and mobile HTTP checks, snapshot failure test, credential-path check and Git whitespace checks passed. A default-heap web build exhausted memory. A 4 GiB Node heap completed the production build. One intermediate suite ran a new keyboard assertion against an older web image. The 36-journey run used the matching image and test tree.

Comparing the screenshots with the receipts showed that Canvas and Memory called a release ID an edition. The final web build distinguishes the linked release and revision from the edition URL. All 487 web tests, both web builds, and ten targeted journeys passed again. These covered canvas sources and editing, excerpts, memory, proposals, evidence review, issues, approval and import reversal. The final test update reloads the saved card and opens its details before comparing the full IDs. On the restored installation both IDs fit in Chromium and WebKit at 320, 390, 820 and 1,366 px. The linked example, restart and encrypted restore below ran again on new volumes with this web build. Server code and migration files stayed identical.

**One integration check failed.** The broad Community demo smoke passed 276 checks and failed the external catalog lookup on two outbound-isolated runs. Hugging Face was unreachable. This run did not substitute provider results.

## Upgrade and encrypted recovery

The [recovery runbook](RECOVERY.md) describes the required image IDs, operator secrets, local volumes and restrictions. All data in these rehearsals was fictional. No in-place database downgrade or restore to an occupied installation ran.

| Exercise | Observed result |
| --- | --- |
| Release and rollback | Pinned `v2.2.0-rc.1` at `0bcb35d55660382beb1892584555fef6c3746d13`, migration `101_site_admin.sql`. The release snapshot took 9.8 s. Restore to a different project with the matching release images took 6.9 s. The old application and its original records passed the [release checks](../scripts/qa/connected/upgrade.py). |
| Upgrade | The original release upgraded to the first build. The restored release upgraded directly to the server used for both reviewed builds through migration 200. Original accounts, workspace and share IDs, image bytes, Markdown, path, dates, progress and owner report survived. Anonymous private-file access and the learner’s manager-report request failed. |
| Fresh installation | The [first signup](../scripts/qa/connected/installation.py), linked example, [history fixture](../scripts/qa/connected/recovery.py), learning smoke and restart exercise ran on new volumes. Status reported a 18,996,247-byte database, migration 200 and zero bucket files. |
| Encrypted capture | With writes stopped, snapshot creation took 11.5 s. The encrypted database was 597,641 bytes, local files 10,964,040 bytes and manifest 2,370 bytes. A wrong key, wrong expected fingerprint and one-byte modifications to separate copies of each of the three encrypted files failed verification. The untouched copy passed. |
| Independent restore | A second empty project used matching images, a new database password, the same protected test identity material and closed registration. Restore took 9.5 s. Public table inventories, sequences and local files matched before startup. A second restore refused the occupied destination. |
| Use the restored workspace | All three fixture checks passed after startup and after a further full stop and start. An immediate repeat reached the sign-in rate limit. The remaining checks ran after the normal window cleared. A fresh phone-width session signed in and opened the original revision. Attachment bytes, private links, withheld source, H5P reference, drawing, issue events, prior scores, ungraded draft and access restrictions matched. The revoked connection was absent from eligible recipients. |

A local snapshot requires separate protection for configuration, secrets and certificates. It excludes browser drafts, Redis and external buckets. The tool refuses local-only backup when bucket files are present. The [earlier storage exercise](../scripts/qa/recovery/README.md) is separate evidence. Verify each operator’s actual storage, HTTPS, permissions, off-host copies and restore procedure before real onboarding.

## Native release gates

The final application source is `ba742258a96eeefeac74fd0f6f3338afb4c68ba4`. Mobile and its shared library were unchanged from the tested build. A fresh Node 22 offline install, mobile type check and iOS export passed. Expo bundled 1,369 modules into a 3.4 MB Hermes file. A disposable Linux project check generated version 0.1.0 (1) for iPhone and iPad with the share extension, App Group, SQLCipher setting and 25 native packages. A separate Linux Swift 6.0.3 check passed text, URL, occupied inbox, filename, byte and rejected-input cases. The protocol test covered uploads, pairing, assigned reads, offline drafts, personal acknowledgement, changed identity and revocation. Run the mobile tests with the full checkout. Two pairing tests import `scripts/phone-pairing.mjs`.

No Mac, new simulator run, signing material or physical device was used. The project’s App Group must match the authorized Apple team. Before release, use the [iOS checks](../mobile/README.md#ios-release-checks) and [device acceptance](../mobile/README.md#device-acceptance) for the exact build.

1. On approved Mac capacity, build and run Release on fresh phone and tablet simulators. Record the source, Xcode, OS, build number and screenshots. Check the unsigned arm64 archive separately.
2. With authorized signing, inspect both the distribution archive and the exported app. Verify the app and extension signatures, team, App Group, entitlements and embedded bundle. Repeat after re-signing.
3. On a physical iPhone and iPad, check keyboard and VoiceOver focus, pairing, private capture, encrypted storage, sharing, offline conflict recovery, acknowledgements and revocation with fictional accounts. Confirm that only an explicit personal decision changes progress.

## Remaining limits

- On a 320 px display the Canvas **Add** label can clip. Two quick saves can briefly cover **New note** with feedback on a phone. A malformed CSV with a name collision can show a numbered preview and still be skipped. Simultaneous creation of the very first shared Inbox page by two writers remains unverified.
- Impeccable reported one inherited gradient-text warning and three advisories about easing and a background grid. A separate `slop-sans-review` skill was unavailable. Layout, copy and interaction were also checked in the rendered app.
- A stress run that moved through over 100 gallery entries within seconds missed a URL update in WebKit. The ordinary navigation, zoom, focus return and reload checks passed in fresh sessions at each width. This concerns the offline walkthrough.
- The canvas is bounded. Collaboration reconciles saved revisions. Portable archives preserve compatible content and originals within the [documented limits](WORK_SURFACES.md#move-notes-in-and-out). The browser workflow does not imply native parity. No live federation, hosted provider account, production Cloud migration or release was attempted.
