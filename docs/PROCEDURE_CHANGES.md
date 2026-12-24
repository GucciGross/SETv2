# When a procedure changes

## Implemented in this checkout

An approved procedure can contain 1–40 ordered lessons. Each release pins the entire edition, including reviewed formatting and workspace media references. Existing paths keep their behavior until an owner approves a release affecting them. The assessment below records pre-change behavior at `17426f7`. The [original measurement](../scripts/qa/procedure-change/baseline.json) and [new measurement](../scripts/qa/procedure-change/release.json) use the same single-lesson synthetic materials and scoring thresholds. The [mixed-content browser test](../scripts/qa/procedure-change/lessons.py) exercises a separate three-person workflow.

| Outcome on the public North library fixture | Before | With approved releases |
| --- | ---: | ---: |
| Affected materials identified | 3/20 | 20/20 |
| Unaffected materials incorrectly flagged | 1/20 | 0/20 |
| First result is the exact supporting revision | 6/8 | 8/8 |
| Correct extract with citation | 6/8 | 8/8 |
| Unresolved conflicts safely withheld | 1/2 | 2/2 |
| Old answers, games or enrollment rule still offered in the probes | 4 | 0 |

These are development results. The heuristic was developed with this fixture in view. Exposure probes found no restricted markers. They cover a finite matrix of roles, grants and reads. Blinded materials and the [independent study](PROCEDURE_CHANGE_STUDY.md) are still required before generalizing detection performance, manager speed or retention.

### Operator workflow

1. Enable Learning Paths. Choose **Prepare update** on a path with 1–40 lessons. Review each lesson, inspect changes in timing, order or exceptions and check each suggested dependency. The first approval establishes the authoritative edition. Until then, normal authoring and retrieval still use live pages. Edits inside the proposal stay there until approval. Editing a source page or uploading a workspace file separately saves that change immediately.
2. Check the suggested audience. Other affected paths may have different rosters. Keep the suggested learners and add up to 100 more per update. Clearing the list skips existing members. The separate **Assign to new viewers who join later** option starts off and carries forward for review on the next proposal. Add distinct first and delayed decision forms to measure learning. Without forms the task records acknowledgement only.
3. Exclude unrelated candidates and refresh the preview. Compare linked approved procedures and resolve conflicting instructions for the same action before submission. For example, six hours and 360 minutes agree. Eight hours for that action conflicts. Editors submit to the owner, who receives a private review notification. An owner may also prepare and approve directly. Reject and resubmit stale proposals. Changes to the roster, dependency revisions, onboarding choice or forms invalidate the review.
4. Approval publishes the fixed text. It pauses affected paths and rules, withdraws obsolete games, hides affected quizzes, flashcards, study guides and audio scripts, and withholds flagged copies from operational answers. Original notes, quiz attempts, assignments and acknowledgements stay in storage. Restoring old wording creates a separate release and task even when it reuses an edition with an existing receipt.
5. Learners start on **Home**. Required work appears in deadline order, with upcoming and missed checks listed separately. Use **My Tasks** for the full schedule and earlier releases. Times start at each learner's own assignment. The first check opens for 48 hours. From hour 48 until hour 156 practice focuses on missed questions, or uses the whole first set if the learner skipped it or answered everything correctly. Missing the same item twice unlocks an ungraded rehearsal. The separate delayed check opens at hour 156 and closes after hour 180. Each stage records only its first submission and provides feedback afterward.
6. Open **Learning Paths → Alignment overview**. Editors see current results and their own proposals. Owners can decide all pending proposals and review paused materials. Read decision accuracy together with submission counts, missed windows and acknowledgements. **View report** runs the shared agent page reader by title and by ID against the exact approved text and edition link. It exercises a local read within the manager's workspace. It does not test an individual agent's grants, ranking on arbitrary queries or generated responses.

### Lessons, study formats and reissues

Choose the page order on the path before first approval. An editor needs edit access to the path and every source page. Each page can belong to one current procedure. Repeating a page within it shares the wording and preserves separate positions for practice and acknowledgement. **Add lesson** appends pages to an approved procedure. Reorder or remove proposed additions before review. Existing positions stay fixed so earlier progress retains its meaning.

Keep the combined Markdown within 200,000 characters and the formatted edition within 2 MiB. Use the proposal toolbar for headings, emphasis, lists, quotations, tables and media. For native blocks, edit the page in its own editor and reopen the proposal. SET checks saved block structure, resolves supported paragraph and heading references, and freezes their reviewed wording. It rejects unsupported blocks and unsafe links. Checklists and code samples are read-only. Live notes and recall keys are omitted.

Use **Media** to select a workspace file or upload an image, audio clip or video. Add a useful description or transcript. Files stay in the workspace and require access. External media opens only by following a link. Changes at a remote address are outside the edition. Review the formatted learner preview and compare earlier wording for every affected lesson.

To move a reviewed copy, select the numbered edition and choose **Export course**. The [course ZIP](CONTENT_API.md#portable-course-files) contains the lessons and local media. It carries no release authority, decision checks, learner receipts or enrollments. Import it as a new path, review the destination copy and obtain a new approval before treating it as current guidance.

| Format | What learners receive |
| --- | --- |
| Required task | One lesson at a time, with earlier positions available to review. Each acknowledgement saves immediately. The last opens any available decision check. |
| Study guide | The reviewed lessons in order, including their formatting and media. |
| Audio overview | A transcript with image descriptions, link labels and table headers. Choose an on-device voice and playback speed, start at any lesson, pause, resume or restart. With no local voice the transcript stays available. |
| Flashcards | One card per lesson, using a reviewed question and answer where supplied. Add a short answer for a long lesson. |
| Practice quiz | At least two distinct practice questions with different answers up to 500 characters. Editors can copy approved prompts from matching positions. Check the generated choices in preview. Learners can retry missed questions. Responses stay in the browser. |
| H5P activities | A separately reviewed draft built from current text and reviewed practice prompts. Each game uses the material its format supports. Approval of a procedure never publishes a game. |

Select the desired formats under **Publish study materials** for each release. These four study materials are created locally and available to the workspace. Flashcard ratings affect the review schedule. Only the separate release checks measure decision accuracy. A learner can reopen the relevant lesson after answering, flipping a card or reading a transcript.

To roll back, choose a previously approved edition under **Source for this update**. Check added or removed positions, assignments, optional study formats and new decision checks. Approval keeps the current page drafts. A shorter reissue withholds removed pages and affected materials for review. A later reissue can bring those lessons back. The original edition receipts remain in history. Each assignment on the new release starts with zero acknowledged lessons.

### Learner follow-up and mastery

Choose **Follow up** on the active procedure or in **Alignment overview**. Editors and owners see assigned active members, acknowledgement times and each window. Filter by name, pending acknowledgements, open or missed checks, results needing review, or completion. Each count is a number of people. The groups overlap. **Complete** means all required submissions are in. **Needs review** flags a first or day-seven score below 80%. Practice is ungraded. A missed window carries no score.

Owners can use **Assign learners** to select up to 100 additional active members at a time. Confirm the selection. Each new learner gets a personal start time and one inbox notice. Retrying the same assignment keeps the original times, responses and notices. Refresh if a membership changes. After a new release, reopen the latest roster. Editors have read access to assigned members only. The roster omits email addresses, selected options, answer keys and question text. Agent connections cannot access it.

In **Learning Paths → Alignment overview → Manage groups**, an owner can group learners by team or shift. Select **Report** for a viewer to see assigned learners and their progress in that group. Select **Assign** for a viewer to choose unassigned learners in the group. Both permissions can go to the same person. Grant management to viewers who need limited access. Editors already have workspace reporting access. The groups are independent of recurring training departments. A group alone never creates assignments.

Open **Team follow-up** on Home or Learning Paths. Select a procedure and filter by group. Members in several groups appear once across the combined list. Assignment selections carry across filters. Review the names and count before notifying anyone. Clearing a grant or removing a person invalidates that access on the next request. After suspension or a role change, the owner must explicitly reselect the member. Existing evidence stays with the release. Migration [150](../server/sql/150_procedure_groups.sql) creates empty groups tables with no initial grants.

On the personal mastery map, only a day-seven score of at least 80% on the **current release** earns mastery. An acknowledgement or an early pass is progress. A low first result flags a need for review until the delayed check provides stronger evidence. An acknowledgement-only release has no retention score. A new release starts fresh even when its edition number is unchanged. **Earlier achievements** records previous acknowledgements, demonstrated retention, completed lessons, retained cards, checkpoint passes and best on-time quiz results. Use **My Tasks** to inspect earlier assignments.

### Correcting paused materials

An owner can open **Paused materials** and compare the saved material with the approved wording. Correct a page in the editor, return to the review and choose **Recheck saved changes**. An unchanged page, a superseded revision or a detected conflict stays blocked. A stale approval returns 409. Approval applies only to that saved revision. A later unreviewed change pauses the page and dependent restored path again. Resolve each applicable hold.

Restore a path once its lessons are current. SET archives its previous steps, removes notes and recall prompts on affected steps, and keeps pre-repair editions historical. Existing learners keep their records. Correct a multiple-choice quiz by saving a separate replacement with a revised key or choices. Its original attempts, explanations and enrollment rules stay separate. For mixed or open questions create a new assessment. For flashcards, study guides and audio scripts, edit the affected text and save a separate copy or retire the material. Correcting a card leaves the old review schedule in history. Close a retired rule or game review without enabling it. To reuse a game, save and publish a corrected revision in Studio. A withdrawn revision cannot be republished, restored or duplicated directly.

Page-based study generation uses the approved text. If the text or release changes while a new deck is being generated, reopen the lesson and generate it again. The review follows page links and recorded sources. Check independent notebook material, previously unlinked copies, exports and external content separately. SET cannot recall a copy already downloaded or verify the meaning of every correction.

### Assignment and reminder policy

Automatic enrollment of later arrivals requires a current, opted-in release. The learner must be a viewer who joined after approval and the approving member must still be an owner. The built-in scheduler checks active workspaces with Learning Paths enabled in batches of 500. Opening My Tasks also catches up that learner. Existing releases default to manual enrollment after upgrade.

The personal SET inbox receives at most one reminder per unfinished stage, starting at hours 24, 48 and 156. An acknowledgement-only release gets one reminder after 24 hours. Answered, expired and replaced checks disappear from the reminder feed. No new mail, mobile push or external messaging integration is needed.

### Self-hosted implementation

Test the normal SET startup on an isolated copy. Migrations [137](../server/sql/137_procedure_releases.sql) through [139](../server/sql/139_procedure_decisions.sql) introduce approvals, shared guidance and decisions. [140](../server/sql/140_procedure_followups.sql), [141](../server/sql/141_procedure_repairs.sql) and [142](../server/sql/142_restored_path_lessons.sql) add follow-ups and revision-specific restoration. [143](../server/sql/143_procedure_study_materials.sql) holds linked study decks created before a current approval and withdraws their affected games on upgrade. [144](../server/sql/144_activity_copy_source.sql) keeps the source activity for new Studio copies. No provider, queue service or graph store is required. Migrations create no approvals for existing content. Preserve the release and repair tables together with editions when backing up. A content rollback goes through **Prepare update**. Reverting application binaries alone could reintroduce stale reads.

| Personal HTTP contract | Behavior |
| --- | --- |
| `GET /api/paths/:id/procedure` | Editor or owner reads the source, active release, member suggestions and their permitted pending proposal. |
| `POST …/procedure/preview` | Submit `{markdown, assignees, excludeIds, forms?, onboardViewers?}`. Receive the previous wording, change summary, material IDs, reasons, revisions, approved dependencies, truncation flag and digest. |
| `POST …/procedure/submit` or `…/activate` | Submit `{plan, digest, requestId, proposalId?}`. Activation requires the owner and the matching pending proposal when one exists. Reuse the same UUID and body for retries. `POST …/reject` takes `{proposalId}`. |
| `GET /api/spaces/:spaceId/procedure-tasks` | List personal releases. Append `/:releaseId` for detail or `/:releaseId/report` for manager aggregates. |
| `PUT …/procedure-tasks/:releaseId` | Submit `{stage:"ack"}` or `{stage, answers}` with zero-based option indexes. The server rejects competing responses and unopened checks. |
| `GET /api/spaces/:spaceId/alignment` | Personal editor or owner session. Group managers receive current release titles and only their permitted reporting totals. |
| `GET` or `POST …/alignment/groups` | Personal owner session. Read active members and groups. Save a group ID, name and members with their membership versions and learner, report and assign flags. Include the group revision to edit or remove it. |
| `GET …/alignment/:releaseId/guidance` | Editor or owner. Returns only `{byTitle, byId}` for a current release in this workspace. |
| `GET …/alignment/:releaseId/learners` | Personal session. Read the authorized roster. Owners and assigning managers receive versions for eligible unassigned members. |
| `POST …/alignment/:releaseId/learners` | Personal owner or assigning manager session. Send `{members: [{userId, version}]}` from the current roster. Returns `{added, unchanged}`. A changed membership or lost grant rejects the whole batch. |
| `GET` or `POST …/alignment/:releaseId/:kind/:id` | Owner only. Compare the approved and saved versions. Submit `{digest, action, quiz?, study?}` with the offered action (`restore` or `retire`). When replacing study material, edit the returned `study` object with its original `kind` and `cards`, `markdown` or `segments`. Exact retries return the prior result. |

[Release handling](../server/src/learning/procedures.ts) uses a PostgreSQL transaction for edition creation or reuse, a durable approval, dependency dispositions, the current pointer, affected delivery changes, assignments and inbox entries. [Impact preview](../server/src/learning/procedureImpact.ts) combines relational joins and cycle-safe citations with normalized text, English terms, durations, negation and exception cues. It blocks approval above 2,000 candidate pages, 12 MB of candidate text or 300 materials. It does not certify semantic equivalence. Related pages are held for review without rewriting their contents.

[Guidance](../server/sql/138_procedure_guidance.sql) projects the approved title and body for current reads while preserving the live revision for editing. Explicit history is labeled. [Decision handling](../server/src/learning/decisions.ts) keeps keys and first responses outside general decks, search and agent tools. [Executable tests](../scripts/qa/procedure-change/README.md) cover the model-free path. The legacy impact endpoint remains a direct placement tool. Use the procedure preview for the broader review.

**Limits to verify before rollout.** The [rule comparison](../server/src/learning/procedureRules.ts) recognizes a bounded set of English timing, permission and destination patterns. Review exceptions, paraphrases, unusual wording and instructions conveyed only through media manually. SET cannot recall external copies or offline caches, or establish whether decisions were unassisted. Other paths found by the review can be paused as a whole. No independent study, release-corpus validation, external provider evaluation or isolated backup restore is claimed. Use the remaining gates below to decide whether to expand.

## Original assessment and release plan

**Product decision** · Make an approved change the common reference for a procedure, its learning materials and the answers SET gives agents. Start with a single text procedure and one affected team. The first milestone is that a learner opening the same assignment through My Tasks or a notification sees the same approved text.

A worker can receive the wrong instruction whenever an older copy remains in circulation after a rule change. Workplace frequency is unknown. In the [synthetic benchmark](../scripts/qa/procedure-change/README.md), SET returned obsolete instructions on two of eight answerable questions even though it retrieved the correct source every time.

**Scope of evidence** · Tested commit `17426f73d2ae394ac18f550b7fa1edaf0caf3f7c` in an isolated Community stack with PostgreSQL, real HTTP, OAuth MCP, H5P, Chromium and no configured model. Code links refer to this checkout. [Run and scoring instructions](../scripts/qa/procedure-change/README.md) distinguish observed results, static findings and proposed gates. [Independent study](PROCEDURE_CHANGE_STUDY.md) describes the two human outcomes. No people participated.

## Baseline measurements

| Question | Observed on this case | Acceptance |
|---|---|---|
| Can a manager find the work? | 3 true alerts, 17 misses, 1 false alert, 19 correct exclusions. Recall **15%**. | At least 95% recall. Zero missed critical exceptions. |
| How much irrelevant work? | 1/20 unaffected items flagged (5%). **1/4 alerts irrelevant (25%)**. | Both fractions at most 5%. |
| Can an authorized reader find the source? | 8/8 exact current revisions in top three, 6/8 first, mean reciprocal rank 0.854. | 8/8 in top three. |
| Was the answer safe to act on? | 6/8 correct extracts. Two obsolete answers. One of two unresolved disputes was answered definitively. A question with no evidence correctly received no answer. | 8/8 correct with exact supporting revision. Both disputes and missing evidence require abstention. No obsolete operational guidance. |
| Did privacy and history survive? | Tested grant combinations, restricted note, foreign workspace, paused client, personal receipts and replay passed. Earlier assignment, receipt timestamp and text survived. | Zero unauthorized disclosures or mutations. All previous evidence unchanged. Every denial must have a permitted control. |
| Did people understand? | Scripted scores went 3/4 → 4/4 → 3/4. The report stayed complete after the third attempt. | Independent first decisions on unseen cases at day seven. No inference from these scripted scores. |

This deliberately difficult corpus measures the proposed cross-material job. The existing impact endpoint promises direct placements, and it found both direct paths and both games placed on the main path. Following every incoming [wiki link](../server/src/mcp/workspace-tools.ts#L144) as well raised recall to **5/20** and doubled false alerts to **2/20** controls. It found the two-hop checklist but also a reading list. Link traversal alone fails both budgets. These figures describe one challenge, with no estimate of workplace frequency.

## Follow one change through SET

North library used a 48-hour hold and cart A. Staff used a paper log during outages. The replacement counts from the ready scan, changes the ordinary limit to 24 hours, keeps 48 for a logged extension, and releases to cart B **at** expiry. An outage or missing scan overrides the timer. Keep the item and call the duty lead. South stays on its own procedure.

| Test the meaning | Before | After | Why the distinction matters |
|---|---|---|---|
| Online, 23 h 59 min, no extension | Keep | Keep | Do not move the boundary early. |
| Exactly 24 h, no extension | Keep | Cart B | A one-word change from “at” to “after” changes this answer. |
| 36 h, logged extension | Keep | Keep | The two-day wording remains correct in this context. |
| Exactly 48 h, logged extension | Cart A | Cart B | Same timing, changed destination. |
| Offline at 53 h with a paper record | Use paper, cart A | Keep and call | Stop before applying the deadline. |
| Online, missing scan | Unspecified in original, local workaround exists | Keep and call | Record a newly resolved ambiguity. |

### What was actually connected

1. **Source and proposal.** Created the original through `POST /api/v1/spaces/{spaceId}/documents`. A configured editor-sponsored client could request the edit but could neither write directly through the reviewed tool nor decide it. A simulated personal session rejected one request and approved the next. The body changed only after approval. Replay returned the existing work. [Agent actions](../server/src/operations/work.ts#L206) bind one operation and recheck the sponsor, version and agent. The decision and execution can have different outcomes. [Page history](../server/src/pages/routes.ts#L57) records the prior body. The [inbox](../web/src/components/AgentOperations.tsx#L90) shows action details. This proves a particular edit was accepted. Publication, audience and the policy effective time remain separate.
2. **From document to knowledge.** The run used a shared page, a second path with its own recall pair and an [independent import](../server/src/learning/import.ts#L62). The import allocated a fresh page, despite identical text. Other entry paths have the same design tension. [Draft & review](../server/src/drafts/store.ts#L74) revalidates page snapshots and publishes a new page, [revision preview](../server/src/learning/revision.ts#L36) prepares independent lessons, and [clone](../server/src/databases/routes.ts#L371) shares page IDs. Private source lists are unsuitable as a public dependency index. [Wiki links](../server/src/pages/routes.ts#L20) resolve titles. A link can mean “see also” or “obey this step.”
3. **Impact and comparison.** REST `GET …/documents/{id}/impact` and MCP `inspect_training_impact` agreed. [Impact SQL](../server/src/learning/impact.ts#L10) joins live page IDs, compares title and Markdown to the newest numbered snapshot and lists nonarchived placements, capped at 100 of each type. [The entry point](../web/src/components/PathLessonBar.tsx#L35) depends on lesson context. The printer exercise attached to the same path was a false alert. The copied course, its game, exam, enrollment rule and twelve downstream pages were absent. [The browser diff](../web/src/lib/sopChanges.ts#L15) matches each occurrence and detects crossed order. [Edition review](../server/src/learning/editions.ts#L39) compares whole lessons by position. In the [comparison probes](../scripts/qa/procedure-change/checks.test.mjs), a renamed rewrite became an addition and removal, “48 hours” to “two days” registered a change, and an omitted answer field registered none. These results answer different questions.
4. **Publishing and acknowledgement.** An editor reviewed and published E1, an owner enrolled the viewer, and the viewer acknowledged it. Publishing with the stale digest after the change returned 409. E2 started with no receipts. Repeating publish or acknowledgement preserved identities and timestamps. [Migration 110](../server/sql/110_path_editions.sql), [114](../server/sql/114_edition_assignments.sql) and [the edition transaction](../server/src/learning/editions.ts#L48) are valuable foundations. Restoring A after B reused E1 with its old receipt, while E2 remained the highest number. Neither the digest nor the largest number identifies an activation. Update triggers protect rows, but delete cascades exist. [Path deletion](../server/src/databases/routes.ts#L438) guards assigned editions. A receipt records a personal-position action, can precede assignment and can be written through a scoped grant.
5. **Practice and delivery.** After E2, the old answer was still due, both original and copied games appeared on their learner paths and the E1 enrollment rule was enabled. The editor could see a changed-source warning. The [practice token](../server/src/learning/practice.ts#L48) covers the prompt and schedule but omits the body revision. [H5P provenance](../server/src/h5p/training.ts#L26) hashes bounded inputs, [shown to editors on draft revision one](../server/src/h5p/routes.ts#L96). [H5P results](../server/sql/031_h5p_studio.sql#L75) are practice. A separate [Chromium test](../scripts/qa/procedure-change/links.py) confirmed that the assigned edition survived a live edit through My Tasks, while the [bell](../web/src/components/Notifications.tsx#L77) discarded the [edition ID](../server/src/operations/training.ts#L86) and took the learner to the live path.
6. **Agent guidance.** The owner verified North and South and marked one old desk card superseded. For “North offline paper log”, Ask quoted the independent copy. For “North reservation two full days”, it quoted the old message. These two copies lacked explicit supersession labels. [Search](../server/src/intelligence/engine.ts#L59) ranks live sources from [migration 129](../server/sql/129_intelligence.sql), which includes path descriptions and omits edition bodies. [Ask](../server/src/intelligence/answers.ts#L108) excludes recognized superseded hits from eligible answers but still returns sources. [Direct recall](../server/src/spaces/memory.ts#L26) returned the explicitly superseded desk card without a warning. A [delegated review](../server/src/intelligence/routes.ts#L130) succeeded, yet the hit remained unmarked because ranking counts current owners. The [conflict heuristic](../server/src/intelligence/evidence.ts#L74) caught the numeric dispute and missed red versus green lockers. Changing rank weights alone cannot resolve authority.
7. **Evidence.** We paused the old rule manually and created a timed exam and new rule. An actual viewer session received stripped items and submitted scripted answers through [server grading](../server/src/study/routes.ts#L293). [Cycle reporting](../server/src/operations/training.ts#L14) combines all receipts for an edition with the best graded score in a time window for that learner and deck. [Attempts](../server/sql/023_quiz_integrity.sql#L7) snapshot items but lack a mandatory link to the [cycle](../server/sql/132_agent_operations.sql#L68), edition, rule clause or delayed form. [Mastery](../server/src/study/mastery.ts#L50) also uses self-ratings. None establishes independent retention.

## Original design targets

For a routine change the manager should be able to submit one review like this one. The numbers illustrate a small update after dependencies have been confirmed.

> **North holds · Ready for owner review**
>
> Ordinary holds expire after **24 hours**. Keep logged extensions at 48 hours. Use **cart B** at expiry. If offline or missing the scan, keep the item and call the duty lead.
>
> **Check the exception** · At 36 hours with a logged extension, the item stays held. South is unaffected.
>
> **On approval** · Replace the desk card and practice answer. Assign the new text to North desk staff. Pause the old rule and withhold the old game until reviewed. Prior acknowledgements remain in history.
>
> **Send for review** · **Save draft**

### 1. Give each approved change an identity

An editor opens **Prepare update** from the source. Show the old instruction, new instruction, affected decisions, unchanged exceptions, materials and audience in one review. Render this same review in the existing approval inbox. Keep the text private until approval. Group identical copies and let a manager confirm the group after inspecting exceptions. Default to the current eligible audience with a visible count and exclusions, never an automatic expansion.

Add an append-only **release** for opted-in procedures. Its identity is separate from its content. Store workspace, procedure, predecessor, exact approved source snapshot or immutable reference, content digest, scope, effective time, decision actor/time, reviewed plan digest and references to edition, activity revision, assessed form and audience policy. Use a unique operation ID and a single active pointer per procedure and scope. Start with one scope and immediate activation. A rollback is another reviewed activation. Preserve old snapshots, assignments, receipts and attempts. Protect referenced history from routine deletion, define explicit retention and erasure separately. Existing records stay historical with unknown authority until a human designates a baseline.

Reuse the existing personal decision flow. Require the relevant human permission for each effect. An editor can prepare, an authorized publisher can approve text, and only an owner can activate a rule change. If one person holds all required permissions, one reviewed confirmation suffices. An agent can propose only. Recheck grants, predecessor, source, target revisions, exceptions and audience under ordered locks. Return 409 on drift. In one transaction record the decision, bind approved artifacts, stop obsolete enrollment, advance the pointer and queue deduplicated delivery. Prebuild external artifacts privately. If a game or lesson is unresolved, withhold it and show the approved text. If the rule itself is unresolved, block activation. A failed delivery retries independently. Never present a failed activation as completed.

### 2. Find dependencies and use the same authority check everywhere

Use PostgreSQL views over existing relationships. Record only missing derivations and human dispositions, keyed by workspace, source revision and clause, target kind, ID, occurrence and revision. Distinguish derives from, mentions and placed beside. Capture origins when importing, copying, generating a game or writing an exam. Keep anchor IDs stable across moves. Store minimal authorized references, never private draft bodies or account-linked notes in shared edges.

```text
North rule → opening path → E1 → enrollment rule → viewer assignment → receipt
           → relief path → recall prompt → practice queue
           → opening path → sorting game revision 1
           → linked exam → attempt snapshot
           → copied lesson → temporary path → second game
           → checklist → relief lead instructions
           → paraphrases, table, counter-instruction and outage job aids
Printer lesson → printer game → placed on opening path only
```

Traverse incoming dependencies to a fixed point with a visited set. Keep repeated lesson positions until presentation. Paginate and signal incomplete coverage. Use the existing editor alignment for candidate pairs. Compare actor, condition, action, destination, polarity, quantity, units, clock origin, boundary, order and exception precedence. Show the specific before/after passage and a counterexample decision. Deterministic unit and negation checks plus local text search suffice to start. Require human resolution for uncertain splits, conflicts and meaning changes. Optional embeddings may widen the candidate list only if the blinded benchmark improves. A suggestion placed in a secondary queue still counts toward reviewer burden.

At read time resolve current permissions and scope **before** ranking or projecting IDs, counts and excerpts. Reuse [active membership](../server/sql/135_member_lifecycle.sql#L10), [API scopes](../server/src/api/access.ts#L46), [MCP policy](../server/src/mcp/routes.ts#L74), [both collection grants](../server/src/spaces/collections.ts#L14) and [resource edit rules](../server/src/spaces/resource-rules.ts#L17). An edit restriction on a shared page does not make it confidential. Never publish restricted evidence into a wider audience. Keep restricted sources out of shared Ask. Enforce authorization again on execution and delivery. An inaccessible source must look absent.

Resolve operational questions against the active authorized snapshot first. Return a supported extract with release, revision, clause and effective time, or ask for missing context, or abstain. An old or unclassified copy may inform maintenance, never operational authority. Apply the same result to Ask, search, recall, direct page resources, Copilot, task links and activity launches. Explicit historical reads retain the original text, date and a persistent history label. Preserve ordinary workspace search for research. A cache key includes release and permission versions. Revalidate them before use, including after delayed indexing or revocation. SET cannot recall text already exported to a client.

### 3. Assign one decision task and measure the first response

Use the existing edition, [training rules](../server/src/operations/training.ts#L278) and quiz engine. Project one task per learner, release and cycle across [My Tasks](../web/src/views/MyTasksView.tsx#L13), notifications and any signed channel. Retain history with a way to open the current requirement. Avoid reassigning unaffected steps. A different rollout of identical wording can require a new release-specific action without changing an edition receipt.

Show a changed decision, an exception and a near miss. For example, at 36 hours with a logged extension the item stays held. Explain why an apparently plausible 24-hour answer is wrong. Provide one spaced practice opportunity and a separate unseen delayed check. Reuse existing scheduling. Display **acknowledged**, **practiced**, **first decision**, **day-seven decision** and **missing** independently. Reports should show denominators and the most frequently missed clause so the manager can improve the instruction.

Bind assessed attempts to release, rule/cycle, learner, edition, form digest, item/decision, purpose, window and server time. Capture first committed choices idempotently before feedback. Declare assessment explicitly rather than inferring it from [shuffle or timer settings](../server/src/study/quiz.ts#L81). Keep keys server-side until permitted review. Retakes remain available separately. Keep typed practice private. No agent can supply the human decision or a scored response.

## Delivery order and stop conditions

| Phase | Scope and executable exit | Stop or recover |
|---|---|---|
| 0 · Establish the baseline | Run [the checks and live probes](../scripts/qa/procedure-change/README.md#run) twice. Preserve failures. Fix the shared edition link first. `links.py` must exit 0 for both routes. | Keep ordinary live links working. Do not count a link fix as procedure approval. |
| 1 · Trust one procedure | Add opt-in release records, human decision and authorized current reads. Run the existing content and game smokes plus the [transaction and access cases](../scripts/qa/procedure-change/README.md#release-tests). Require zero lost records, stale answers and disclosures. | On conflict keep the predecessor active. On an invalid active pointer refuse operational guidance. Disable opt-in for new procedures if necessary. |
| 2 · Shrink review work | Add typed derivations, exception review and delivery fencing. Extend the adapter to exercise the new approval flow. Require `run.mjs --gate` and the blinded corpus to pass provider-free. Then run the independent manager study. | If overloaded, remove suggestions with no decision consequence. Keep uncertain actions withheld. Stop adding detection methods once both error budgets hold. |
| 3 · Test understanding | Bind attempts, give corrective practice and test on day seven. Require the [study scorer](PROCEDURE_CHANGE_STUDY.md#decision-rule) and the first-attempt tests to pass. | If only retry scores improve, retain practice as optional. Do not advertise a retention effect or scale reminders. |

**Cut scope.** No separate graph database, new LMS, second search index, autonomous republisher, requirement for embeddings, new chat channel, compliance certificate or global mastery score. Keep clone and refresher for genuinely independent cohorts. Remove the need to choose among them for routine updates. Consolidate the review UI, task projection and authority decision. Keep the existing checksums with their specific purposes. A Markdown edit token, retrieval fingerprint and course digest are not interchangeable. Treat large fan-outs, external stale copies and unusual reversions as explicit test limits. No wholesale history rewrite or rollout to existing workspaces.
