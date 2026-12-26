> Updated authoring/provisioning contract: see [Native Studio](H5P_NATIVE_STUDIO.md). Content types now ship in the repository and Studio authoring no longer uses an editor iframe.

## Transfer practice

Use [the author ZIP](CONTENT_API.md#author-zip-with-practice-drafts) only for an authorized author. It includes editable questions and answers. The package supports up to 20 drafts of Dialog Cards 1.9, Question Set 1.20, MultiChoice 1.16, Fill in the Blanks 1.14, Sort the Paragraphs 0.11, Branching Scenario 1.8, True/False 1.8 and Advanced Text 1.1 with supported local images, audio and video. The receiving server must already have the required libraries. A missing or unsupported type blocks the activity transfer. Use the standard lesson ZIP to leave exercises behind.

An imported draft starts at revision 1 with new storage and new placement IDs. Open Studio to preview and edit it. Check the answers and third-party media credits before publication. No attempts, learner state, launch grants, source authority, assignments or approvals travel with the drafts.

# H5P Studio

Open **H5P Studio** in either shell mode. SET includes 53 reviewed content types and 145 library versions for offline use.

## Recall cards from a page or notebook

1. Select **Make recall cards** on a saved page, in a notebook’s **Interactive** tab or in a **Find passages** reply. For a notebook result, **Matched passage** uses the indexed text with saved corrections. **Original source** uses the imported text. The agent’s reply stays out of the activity.
2. Select **Show answer** to turn a card over. Edit either side, add or remove cards and choose **Save and preview cards**. This saves a draft that workspace authors can see.
3. Turn the cards in the preview. To change an answer, choose **Edit**, **Save draft**, then **Preview draft**. Check **Review source** for the latest text and original revision.
4. Choose **Publish saved draft** to make the revision available to workspace members. With Learning Paths enabled, select **Add to learning path**, find the path and select **Add**. **Added** opens a path that already uses this activity.
5. Choose **Open learning path**. To assign the path, a member with assignment permission selects **Assign**, checks the roster and due date, then selects **Save assignment**. Adding practice leaves the roster, editions and completion records unchanged.

SET uses the approved lesson when one is active. It reads up to 20,000 characters and suggests up to twelve cards without calling a model. Written `Q:` and `A:` pairs take priority. For prose, SET hides a word on the front and shows the complete sentence on the back. For short or unsupported text, write the question or answer yourself.

After a lost reply, use **Retry save** without closing the form. If the source changed, refresh the excerpt and compare it with your retained edits. A blank or scanned source needs readable text. If the Dialog Cards library is missing, ask an owner to repair the bundle in Studio. After a failed media upload, retry the file in the open editor before saving.

In **Notebooks → Chunks**, select **Make recall cards** below a passage to use just that text. A card’s source link takes you back to the same passage. If the notebook was reindexed and the passage is gone, check the current chunks and choose a new one.

### When the source changes

For alerts, choose **Watch changes** in Studio. Choose **Connect and watch** the first time. With an existing SET agent, choose **Watch page** or **Watch notebook**. A notebook watch covers the whole notebook, even for cards from one passage.

Open an update in **Inbox → Agent work**. **Cards to review** links to activities whose own source has changed or become unavailable. Check **Review source** before editing. **Stop watching** ends the alerts.

**Source changed** means the saved page or notebook text has a different revision. Source edits leave the cards unchanged. Compare the latest text with your answers. Edit the current draft to keep its placements, or choose **Start separate draft** for new suggestions. A separate draft leaves the original and its learners alone.

Studio checks the reviewed source again when you publish. If someone edits it during review, check the latest text and try again.

After publication, **Source unchanged since publishing** means the source still matches the revision SET checked at publication. It does not verify the answers. Expand **Source revision** to see the original and publication references. A new draft can need review again. If you unpublish the activity or publish without a source check, SET compares against the original.

If the source is unavailable, choose **Retry check**. Use **Publish without source check** only after verifying the answers independently.

### Make recall cards with an agent

Ask a connected agent to “Make recall cards from **Checking in a return** and send me the Studio preview.” Identify one saved page or one ready notebook source. If several match, choose the source before creating the draft.

An author can call `h5p_create_from_source` directly over MCP. Replace both UUIDs with the page ID and a fresh request ID.

```json
{
  "source": { "kind": "page", "id": "1f0b0073-6431-4991-96cf-b7b24302288e" },
  "requestId": "a605539f-3eb7-4d48-83ec-689efadacd3e"
}
```

For a notebook, set `source` to `{"kind":"notebook","id":"<notebook UUID>","sourceId":"<source UUID>"}`. To check the questions before writing, call `h5p_preview_source_cards` with only `source`. Include the returned `origin.revision` as `revision` in the create request to reject changes since the preview.

- The connection needs `read_page` for a page or `get_source` for a notebook source, plus the requested card tool. MCP creation requires both `mcp:read` and `mcp:write`. For the Content API, grant those tool names with `tools:call` and POST `{"arguments": ...}` to `/api/v1/spaces/{spaceId}/tools/{toolName}`.
- For a specific indexed passage, add `chunkId` to the notebook reference. The connection also needs `list_source_chunks`. Use the same notebook, source and chunk IDs for preview, creation and publication.
- SET generates the cards locally. A preview sends the questions and answers to the caller. Use a client authorized to handle that material.
- Open the returned `studioUrl` in SET. Workspace authors can edit the draft. Publication and assignment are separate actions.
- Publish only on explicit approval. For a version check, include `expectedSource` with the original `source` reference and the reviewed `revision` in `h5p_publish_activity`, alongside `activityId` and `expectedRevision`. The same read grant is required. If the source changes, obtain a fresh preview and approval.
- If the response is lost, repeat the same request with the same ID. A replay returns `reused: true`. If the source changed before the first save, review a fresh preview. If no cards fit, edit the text or write cards in Studio.

## Training games

1. Open **Learning Paths → Import training** and upload your documents. Check the extracted lessons and any prepared recall questions. Complete numbered procedures, checklists, labeled facts and explicit question-and-answer pairs can supply recall prompts. Edit or remove any you don't want.
2. Under **Practice game**, leave **Choose from the lessons** selected, pick a format or choose **Skip the game**. Creating a path makes its lesson pages visible in the workspace. Assignments are separate. The game stays an editor-only draft.
3. Select **Review game** to play through the draft, check the answer key and try the phone preview. Edit in Studio, save, and select **Publish saved draft** when ready. If game creation fails, the path still exists. Open **Activities → Make a game** to try another format on this or any existing path.

| Game | What it uses |
|---|---|
| Rebuild the steps | One list with 3–8 distinct short steps numbered from 1. Learners drag or use the movement buttons. |
| Decision trail | A numbered procedure or at least two distinct recall pairs. Correct choices advance. A missed choice shows the source answer and offers a replay. |
| Role-play a handover | Choose a reply to a teammate. After a miss, read the original instruction together and try the reply again. The branching conversation follows a numbered procedure or at least two distinct recall pairs. |
| Find the mistake | Spot an incorrect entry in a practice handover and compare it with the correction. Requires a numbered procedure or at least two distinct recall pairs. |
| Quick quiz | Distinct recall pairs or steps from a procedure. Other answers become choices, so check for ambiguous alternatives. |
| Missing words | Up to six short source sentences with one keyword hidden in each. |
| Recall cards | Up to twelve questions with answers or a lesson title with a short excerpt. |

The built-in builder favors a numbered sequence, then a quiz for three or more distinct short answers, then cards for existing recall, missing words for suitable prose or excerpt cards. The server reads up to 40 available lessons and the first 20,000 characters of each. A draft samples material. It can omit exceptions, substeps and long paragraphs. Review against the source before publishing and create a fresh draft after a procedure changes.

Choose either handover format explicitly in **Practice game**. Both work offline with a scripted conversation and source answers. Learners do not need a model or a chat session.

**Daily challenge** uses completed lessons with recall prompts. It prioritizes recent difficulties within the due batch and offers a private replay. Scheduled practice adapts to your own ratings. After **Again**, you can ask for a cue. Two consecutive **Again** ratings start the next review with a missing word when the answer is suitable, then hide the cue for recall. Two consecutive **Good** or **Easy** ratings prompt you to apply the lesson. Typed answers stay in your browser. A game score or page checkmark alone cannot earn mastery.

### Updating a procedure

An editor or owner can open **Compare versions** on a learning path and upload or paste a replacement. Check the highlighted differences and the list of removed lessons. Select the lessons to include and use **Review refresher** to edit them, choose a game and create a separate, unassigned path. The existing pages, assignments and progress are preserved. Comparison runs on demand. If both the title and text change, a replacement may appear as a removal and an addition. Check the order and any omitted exceptions before assigning.

### Local game builder

The default builder works offline. For optional model assistance, use a current Ollama version with local-only model requests and [structured output](https://docs.ollama.com/capabilities/structured-outputs). Models run on the operator's machine. Each employee uses the normal browser app.

1. On a self-hosted server, open **Settings → AI Providers → Local game builder → Set up local models** to find the workspace ID. In the server's private `.env`, set `SET_LOCAL_GAME_SPACES` to the approved workspace UUIDs separated by commas. Keep the list empty to disable access. Registration alone can create workspace owners, so approval is per workspace.
2. For the included Ollama service, leave `SET_GAME_OLLAMA=compose` and run `docker compose --profile ollama up -d` on an updated installation. Keep port 11434 private. For a trusted host installation reachable from Docker, use `SET_GAME_OLLAMA=host` and recreate the API with `docker compose up -d server`. Use `loopback` if both processes run directly on the same machine. Direct API runs also need `SET_DEPLOYMENT_MODE=self-hosted`. Changing the location requires selecting a model there.
3. A workspace owner chooses **Install & use**. SET asks Ollama to download just that model. If the model is present, **Use model** skips the download. SET tests it without lesson data before switching. A first load that times out after four minutes gets one more test of up to three minutes with the same files. The owner can close the page and return.
4. **Stop** keeps the previous selection. **Use built-in** stops setup and turns off assistance for this workspace. Neither action deletes shared model files. After an interrupted setup, retry to reuse cached layers.

The optional Docker profile supplies the Ollama service. SET ships no model weights or separate llama.cpp executable. Installation needs registry access, disk space and enough memory to load the chosen model.

| Model | Local tag | Approximate download, varies by platform |
|---|---|---|
| [Gemma 4 E2B](https://ollama.com/library/gemma4/tags) | `gemma4:e2b` | 4.6–7.5 GB |
| [Inkling 2 Mini](https://ollama.com/library/inkling-2-mini/tags) | `inkling-2-mini:26b-a5b` | 19–20 GB |
| [Qwen 4](https://ollama.com/library/qwen4/tags) | `qwen4:35b-a3b` | 36–37 GB |

**Choose from the lessons** can turn numbered procedures into decision trails and distinct statements into scenario quizzes. With a model selected, new game requests can send up to four sets of lesson excerpts, cues and source answers (4,800 bytes total) to that local runner. SET keeps the sequence, correct choices and scoring rules. Ordered decisions use fixed questions with model hints and reflection after a mistake. Check the meaning of each generated question, hint and alternative before publication. Exact quotes alone cannot verify the reasoning.

SET checks the source answers and sends proposed wording to a fresh conversation with the same local model. This second request includes up to four items and 7,200 bytes of source cues, answers, relevant choices and suggested wording. The reviewer checks for contradictions, added rules, ambiguity and questions that reveal the answer. Both requests share a 90-second limit. A flagged or incomplete review, invalid output, a busy runner or a changed source can trigger a built-in draft. No failed request goes to a cloud provider. If the requested format needs more source material, the path is still saved.

The editor's first draft shows whether model wording was used. Reopening that draft also checks the original path's generation inputs for changes while the activity is attached. This check covers only the sampled material. Review outcomes do not apply to later manual edits. An editor still checks and publishes the game. Switching models affects future games only and leaves workspace chat alone.

### Player appearance

In SET, the player and editor preview use the workspace fonts, colors and light or dark theme for Sort the Paragraphs 0.11, Branching Scenario 1.8, Question Set 1.20, Fill in the Blanks 1.14 and Dialog Cards 1.9. The styling also applies to imported activities using those versions. Authoring fields and exported packages retain their original H5P behavior.

The adapter in `web/src/components/h5p/playerTheme.ts` checks the actual playing revision. Other versions and cross-origin frames keep their native appearance. When adding a library, check a real game with keyboard and touch, including feedback, solutions and retry in both themes. The synthetic browser suite checks isolation and theme changes. It does not load the library code.

### Connected agents

- Use `h5p_list_training_paths` to find the path by title. An editor receives IDs, titles, dates and counts. The discovery result omits lesson text, answers and learner history.
- To check placements, pass `activityId` to `h5p_list_training_paths`. Each result includes `attached`. After review, use `h5p_attach_activity` with `activityId`, `kind: "path"`, the path UUID in `id` and the reviewed revision in `expectedPublishedRevision`. A publication change requires another review. Retrying identical inputs never adds a second copy.
- Call `h5p_create_from_training` with `pathId`, a fresh UUID `requestId`, `type` (`auto`, `sequence`, `branching`, `roleplay`, `mistake`, `quiz`, `blanks` or `cards`) and an optional title. Return the saved revision and `studioUrl` to the trainer. A retry must use identical arguments. Copilot and MCP share the implementation with `POST /api/spaces/:spaceId/h5p/from-training`.
- If present, `builder.review.status` is `checked`, `flagged`, `discarded` or `unavailable`. A flagged item has a one-based index and reason. Keep the reviewed draft private until an editor approves it.
- The connected account needs editor or owner access and Learning Paths enabled. MCP also needs write permission to create a game. Publishing requires a separate explicit request with the reviewed revision. For custom games, inspect `h5p_content_types` and its optional nested `field` before saving native parameters.
- The import route accepts an optional `activity` format. A successful import returns the path even on generation failure. Inspect `game` or `gameError` before reporting success. `106_training_activities.sql` records request IDs and draft identities so concurrent retries share one result.
- The same workspace selection applies to agent calls. Report model assistance only when `builder.assisted` is true. The receipt records the original selection and outcome on retry. Agents do not need model management permissions. Editors can read `GET /api/spaces/:spaceId/ai/game-builder/selection`. Only owners can read installation status or start and stop setup at `/api/spaces/:spaceId/ai/game-builder` and its `/cancel` route.

## Author workflow

1. Open **Content types** to check installed versions. Owners can repair bundled libraries. A maintainer reviews any new executable library before including it in a build.
2. Create an activity or import a `.h5p` package. Use the native H5P editor and its **Save draft** button. Drafts are private to editors/owners. Reopen expired editor sessions before continuing; launches expire after 45 minutes.
3. Preview the saved draft, including the phone-width preview, then **Publish saved draft**. Each save creates a revision. Learners keep seeing the published content until you publish again.
4. When the saved draft matches the published revision, **Add to learning path** lets you link it from Studio. Future publications update every live placement. To reuse an activity elsewhere, choose **Attach existing** on a page, in a notebook’s **Interactive** tab or on another live path.
5. Export, duplicate, restore a revision as a new draft, unpublish, or archive from the activity workspace. Unpublishing/archiving immediately revokes existing launch grants. Restoring an archived activity resumes its publication status with fresh grants.

Study decks have **Open copy in H5P Studio**. Flashcards map to Dialog Cards, multiple-choice quizzes to Question Set/MultiChoice, and study-guide text/audio transcripts to Advanced Text. Install the relevant 1.x libraries first. Original decks are not changed. Audio transcripts do not become synthesized audio. Open-response assessed quizzes are deliberately not auto-converted: their manual grading stays in SET.

## Boundaries

- H5P is the interactive learning layer, not a replacement for authentication, notebooks, source ingestion, ordinary page editing, CAD, databases or authoritative assessments.
- Browser-reported scores are **practice data**, stored per learner/revision. They do not change assessed grades, certification, due dates, assignments or path checkmarks. Not every content type reports scores or supports resume state.
- This PR does not migrate existing content automatically or create public anonymous H5P sharing. Placements are workspace-private; public page shares do not inherit private activities.
- Supported content types still have their own accessibility/media/browser requirements. The catalog is extensible; it is not a claim that every H5P release has been individually tested.
- Exports contain editable content and may contain answer keys. Existing deck exports now require author access; published H5P activities are explicitly practice content.

## Installation and operations

```
cd server
npm ci
npm run h5p:setup
npm run migrate
npm run build
```

The Docker server build installs browser assets automatically. `H5P_ASSETS_DIR` overrides their runtime directory. Use Node 22.12 or later in the Node 22 series. SET pins `@lumieducation/h5p-server` **11.0.10** and uses the [matching core 1.28 and editor revisions](https://github.com/Lumieducation/H5P-Nodejs-library/blob/6daaa6e4fe8f9dfcba20c20ed565ac4926aa492d/scripts/install.sh).

- Core: `h5p/h5p-php-library` at `2aeb0b83fa603e331381b3a6b8bf42c3773ba140`.
- Editor: `h5p/h5p-editor-php-library` at `ab2daa18bd61b19e7f8729e22eec88f3b637a868`.

Preserve the upstream license files downloaded with the assets. The Node integration is GPL-3.0; SET remains under its existing license. Individual content libraries have their own licenses.

Startup verifies the repository bundle and provisions the pinned libraries. The existing bundle targets core 1.27 and runs with 1.28. The verifier also accepts reviewed 1.28 locks. Imported packages must reference versions already installed. The importer strips all uploaded library code; it never rewrites a library's advertised version. Active uploaded HTML/SVG/script files are rejected. Limits: 100 MB package, 64 MB per file, 256 MB expanded package, 8 MB parameter JSON, 8,192 ZIP entries, 1 MB learner state. Unsupported packages fail with an actionable error instead of producing an incomplete export.

Persistence:

- PostgreSQL migration `031_h5p_studio.sql`: activity identities, revision/publication pointers, placements, private learner state and latest practice results.
- `DATA_DIR/h5p/libraries`: trusted installed content libraries shared by this SET instance.
- `DATA_DIR/h5p/spaces/<space-id>/content/<revision-content-id>`: immutable revision media and native content metadata.
- `DATA_DIR/h5p/spaces/<space-id>/temporary`: staged editor media.

Back up PostgreSQL **and DATA_DIR together**. Browser core/editor assets are rebuildable; installed content libraries and user media are not disposable. Old revisions and archived content are retained. Files orphaned by a process crash or deleted workspace require administrative retention cleanup; automatic hard deletion is not part of this change. Do not delete media based solely on age.

This filesystem/lock adapter targets SET's existing **single server instance**. Do not deploy multiple independent writers over the same storage without a shared/distributed library-install lock and a suitable storage adapter. Monitor media storage consumption. A rollback can remove the application feature while retaining the additive database tables and files; do not drop user data.

## Security model

Management uses SET's bearer session and live workspace roles. Native iframe requests use separate audience-bound, short-lived grants scoped to user/workspace/activity/revision/mode. They contain no normal session `id` claim. Every runtime request rechecks membership and availability. Revision conflict checks prevent stale saves. Each iframe has a unique nonce; parent message handlers verify source window, origin and nonce. Grants are not logged by native route logging; configure reverse proxies to redact `/api/h5p/runtime/*` URLs as well. Referrer policy is `no-referrer`.

The iframe is **not a hostile-code security boundary**: the native editor needs scripts and same-origin access for nested editor frames. Only trusted, official Hub libraries may run on this origin. Package imports cannot install JavaScript. A workspace owner can install official code shared across the instance; restrict owner membership accordingly. Supporting arbitrary third-party libraries would require a separately isolated content origin and a stricter trust/approval design. Native cross-activity media clipboard access is scoped; use Studio Duplicate or package import/export for media-bearing reuse.

## Developer and agent integration

`server/src/h5p/runtime.ts` is the sole native-library adapter. `service.ts` owns persistence and authorization, `routes.ts` translates HTTP/native AJAX, `domain.ts` validates capabilities/imports, and `user-data.ts` adapts PostgreSQL. React has one `H5PFrame` and one contextual `H5PCollection` used by all learning surfaces.

The existing copilot and MCP registries both adapt `H5P_TOOLS` from `server/src/h5p/tools.ts`: list, inspect installed library semantics, create draft, save draft with expected revision, attach, and explicitly publish. There is no new agent runtime. Tools remain bound to their connected workspace, use the same services/permissions, and distinguish read/write capabilities.

HTTP management starts at `/api/spaces/:spaceId/h5p`; activity operations use `/api/h5p/activities/:id`. Launch responses expose a short-lived runtime URL, not a login credential. Agent authors should inspect installed semantics rather than invent parameter shapes or library versions.

## Verification

```
cd server
npm run typecheck
npm test
npm run build
# Against the seeded disposable test database and a running API only:
H5P_TEST_DATABASE=1 node h5p-smoke.mjs
cd ../web
npm run build
```

The normal API smoke checks Studio availability. CI installs the pinned browser assets and runs H5P integration checks after the existing API/MCP smoke suites. Unit coverage exercises grants, package safety, ranges, role separation, deck conversion and a real native save/preview/export round-trip. The integration suite uses an explicitly named test content library, not a production mock runtime; it verifies native first-save, immutable revisions, publication/role boundaries, state/results, import/export, placements, restoration and launch revocation. No test library is installed by production startup.
