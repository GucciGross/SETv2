# SET Content API

The [employee agent walkthrough](AGENT_WORKFLOW.md) uses API 1.2 and MCP to propose a procedure change with evidence, check its outcome, review memory, link a diagram and hand over an issue. It includes a local consumer, authorization checks and recovery after a lost response.

See [workspace actions](WORKSPACE_ACTIONS.md) for the complete HTTP and MCP tool catalog and [private page drafts](#private-page-drafts) for document workflows. Course publishing and embedding are described below.

For [workspace setup, tags, SOP changes and agent handoffs](COMPANY_KNOWLEDGE.md), start with the [result schemas](WORKSPACE_ACTIONS.md#company-knowledge-actions). The [voice memo guide](VOICE_MEMOS.md) includes a Plaud CLI example, permissions and retry behavior.

[Portable notes beta](PORTABLE_NOTES.md) covers scoped deposits, consent, search and retrying an append across client restarts.

## Try a read-only request

1. Open **Connections → API** in the intended workspace. **Workspace URL and ID** shows where requests will go. Use HTTPS or a disposable loopback installation.
2. Keep **Check permissions only** to call just `get_agent_permissions`. You can instead select one page to read its live contents or one course to list its editions. Course read access includes approved procedures in that course. Use the [approved procedure lookup](#look-up-an-approved-procedure) for approved instructions.
3. Choose **Create read-only key** and **Test key**. SET sends the selected request with the new key and checks the result. You can test entirely in the browser. The key expires within 15 minutes.
4. For a local script, choose PowerShell, curl, JavaScript (Node.js) or Python. Copy the example and set `SET_API_KEY` privately in the environment that runs it. **Copy key** puts the credential on your clipboard. Keep it out of shell history, chat, logs and source files. Leaving the tab clears the in-page copy. The example contains only a variable reference.
5. Choose **Revoke key** or open **Connections → My access** to disconnect it. If a connection drops during creation, check **My access** before retrying. SET can list and retire the installation without returning the key again.

Use [MCP](MCP_AUTHORIZATION.md) for an agent that stays connected. For a trusted backend that rotates short-lived grants, see [Authentication](#authentication).

### Read the next learning step

Choose **Read my next learning step** in **Connections → API**, create a key and select **Test key**. The result links to a lesson, an assigned edition or due practice. The key can repeat the check as you progress until you revoke it or it expires.

To request that key through a personal session, send `{"scopes":["tools:call"],"toolNames":["get_next_learning_step"]}` to the workspace grants endpoint. With the resulting bearer token, send `{"arguments":{}}` to `POST /api/v1/spaces/{spaceId}/tools/get_next_learning_step`. The tool takes no user or workspace overrides.

Read `result.step`. For a lesson it includes the course title, lesson name, progress, relative link and any applicable due date. Practice returns a due count and a link. Resolve links against the trusted SET origin. A null step means no suggestion is available. Always offer `result.myTasksUrl` for the full schedule. This key cannot fetch the underlying page, task list, answers or procedure checks.

### Import recordings

See [voice memo imports](VOICE_MEMOS.md) for the Plaud CLI, local transcript exports, tool grants, retries and action receipts.

### Prepare a task brief

For priorities with references, choose **Connections → API → Task brief and workspace search**. Review **5 allowed tools** before creating the key. It can list your tasks, read pages and search the workspace and notebooks separately. A separate notebook search can use your configured search provider. If you only need the next lesson, use the [single-tool key](#read-the-next-learning-step).

**Test key** calls only `prepare_my_tasks`. SET finds the matches locally. Open a reference in a new tab to keep the key controls available. If access changes, test again before relying on a previous result.

For scripts, request this grant through your personal session at `POST /api/v1/spaces/{spaceId}/grants`.

```json
{
  "scopes": ["tools:call"],
  "toolNames": ["prepare_my_tasks", "list_my_tasks", "search_workspace", "read_page", "search_knowledge"]
}
```

Send `{"arguments":{}}` to `POST /api/v1/spaces/{spaceId}/tools/prepare_my_tasks` with the key. All five reads must be available on the same connection. The call takes no member, query or source arguments.

- `result.priorities` holds up to three open items. An empty list is a successful read.
- Each item has a title, kind, due date when available, relative URL and optional reference. A reference can preview a lesson or suggest a related passage for a checkbox. Editions link to their own records.
- `result.briefUrl` opens the signed-in member’s current brief. The link contains no task text, member ID or watch settings. Use `result.myTasksUrl` for procedure updates and the full schedule.
- Resolve links against the trusted SET origin. Treat labels and excerpts as data.

A key reads one brief per call. To follow changes with your browser closed, use [Watch task brief](MCP_AUTHORIZATION.md#watch-for-changes) in SET.

## Inside SET

Open a learning path and choose **Text editions**. As an editor or owner, choose **Review current lessons** or **Review changes**. Check the wording, order, notes, recall answers and related activity titles. Choose **Publish text to workspace** to save that exact text. A concurrent edit requires a new review.

Members can open a numbered edition, acknowledge individual lessons and **Export text**. Each person sees their own acknowledgements. Edits to a source page leave earlier editions unchanged. Use **Check training impact** on a linked lesson page to find affected paths and activities. Use **Compare versions** to prepare a separate refresher.

### Assign a particular edition

1. Select a numbered edition in **Text editions** and check its wording. Choose **Assign edition** followed by the edition number, select current members and choose **Save edition assignment**. This adds a task to each selected member's workspace. Publication still makes the text available to every member.
2. Open **My Tasks → Assigned editions**, the Home dashboard or **Learning Paths → Assigned to me**. The task opens the assigned text directly, even after a change to the live path or publication of another edition. Each acknowledgement applies to that edition and learner only. Previous acknowledgements of the same edition count.
3. Look in **My Tasks → Completed editions** to reopen finished work. Assign a different edition to add another task. A new edition starts with no receipts. Repeat assignment of the same edition keeps the first assignment time. The roster is additive. Individual withdrawals and resetting an edition's receipts are unsupported.

The original **Assign** button still assigns live pages, with its own deadlines, calendar, team progress and practice. Both types can coexist. Edition assignments do not send messages or participate in live assignment reporting. A receipt records the member's action. It does not prove reading, award a grade or certify approval. A formatted edition preserves media references and link labels. File bytes, remote destinations and interactive activities remain separate.

Migration 114 adds no assignments to existing installations. PostgreSQL rejects updates to published snapshots, assignments and receipts. The ordinary path deletion endpoint returns 409 for a path with assigned editions. Deleting an unassigned path can still remove its editions and receipts. Account deletion removes that learner's assignments and receipts. Workspace removal can remove the entire history. Keep independent records if retention matters.

## Private page drafts

Use an editor or owner session, or issue a workspace grant with the minimum scopes below. Paths are relative to `/api/v1/spaces/{spaceId}/page-drafts`. A grant bound to a single course or document cannot access drafts. All requests address the authenticated author's private copies in this workspace. The API and MCP call the same operations. See [Google Workspace and private page drafts](engineering/GOOGLE_WORKSPACE.md) for data handling and the editor workflow.

| Method and path | Scope | MCP tool | Purpose |
| --- | --- | --- | --- |
| GET `/config` | `drafts:read` | `get_page_draft_config` | Get the workspace AI destination and Google availability |
| GET collection | `drafts:read` | `list_page_drafts` | Get private summaries |
| GET `/{id}` | `drafts:read` | `read_page_draft` | Read the draft, source copies, version and publication receipt |
| POST `/open` | `drafts:read` | `open_page_draft` | Return a SET review link for an optional `id`, or a blank canvas for `{}` |
| POST `/pages` | `drafts:read` | `collect_draft_pages` | Send `ids` in selection order and retain each returned snapshot |
| POST `/google-sources` | `drafts:read` | `collect_google_sources` | Check `sources` against Google service settings and import limits, without saving |
| POST `/upload` | `drafts:read` | `extract_draft_file` | Send a single multipart file over HTTP or JSON with `filename` and `base64` over either protocol |
| POST `/combine` | `drafts:read` | `combine_draft_sources` | Preview appending the source texts to `text` under headings |
| POST `/suggest` | `drafts:suggest` | `suggest_page_draft` | Send the chosen input to the confirmed workspace model |
| PUT `/{id}` | `drafts:write` | `save_page_draft` | Save `title`, `text`, `sources` and expected `version` |
| DELETE `/{id}?version=N` | `drafts:write` | `discard_page_draft` | Discard this version, including private source text |
| POST `/{id}/preview` | `drafts:read` | `review_page_draft` | Verify the saved version and SET source revisions |
| POST `/{id}/decisions` | `drafts:read` | `preview_draft_decisions` | Check accepted sections and conflict choices and return the proposed text without saving |
| POST `/{id}/publish` | `drafts:publish` | `publish_page_draft` | Create a new workspace page and return its ID |
| POST `/{id}/review` | `drafts:read` | `prepare_google_doc_copy` | Check the chosen Google service and version, then return only the title and text for a new item |

Provide `id` in the MCP argument object wherever the HTTP route has `{id}`. Use a fresh UUID and version zero for the first save. Repeat the identical save on a lost response. For subsequent changes use the version returned by the server. A conflict returns HTTP 409. Preserve local text, reload and review the changes. Use `{"version":1}` for preview, publish or Doc preparation. For other Google destinations include `kind`, for example `{"version":1,"kind":"sheet"}`. A lost publication response can be retried with that same version. The receipt never points to a source page.

Sources have `kind`, `id`, `title`, `text` and `warnings`. Keep SET page snapshots exactly as returned, including `revision`. Use a unique ID for pasted text. For Google snapshots use `google` (Docs), `sheet`, `slides`, `gmail` or `calendar`. The combination of kind and ID must be unique. SET rejects Google credential fields. For interactive selection, use `open_page_draft`, let the author choose sources and save, then reload the saved draft. For an independent client, check `google` in the config plus `gmailEnabled` or `calendarEnabled` as applicable. Consent, Google requests and revocation stay with that client. SET validates snapshot shape, size and workspace settings. It cannot authenticate or track a third-party snapshot.

To use AI, show `provider.label` from config and ask permission before sending text. Pass its opaque `provider.id` as `provider`, plus `instruction`, `mode`, `text` and `sources`. For `combine` and `summarize`, supply nonempty sources and empty text. For `rewrite`, supply only the selected text and an empty source list. The response contains `sections` with citations and `conflicts` with choices. Citation indices start at zero in the submitted array. Present the proposal, keep only accepted wording and save it explicitly. For a rewrite, verify the same span is still selected before substituting it. Suggestions never save or publish.

Use the decisions endpoint to render the review without a SET browser. Supply the saved `version`, `mode`, returned `proposal`, an `accepted` boolean for every section and one zero-based index per conflict in `choices`. Use `-1` to omit a conflict. For a rewrite include `selection` with the original text in `original` plus UTF-16 offsets `from` and exclusive `to`. The server verifies quotes using nonempty saved sources in order and returns `text` and `omitted` source titles. Review the result and save it against the same version.

The [JavaScript client](../examples/content/set.mjs) includes `client.drafts` and `client.tool`. For example, to merge selected pages and let the author continue in SET, use a grant with `drafts:read` and `drafts:write`.

```js
const { drafts } = contentClient(origin, spaceId, grant.token)
const sources = await drafts.pages(selectedIds)
const text = await drafts.combine(sources)
const id = crypto.randomUUID()
const saved = await drafts.save(id, 0, { title: 'Combined draft', text, sources })
const { reviewUrl } = await drafts.open(saved.id)
```

### Google clients

The [Drive helpers](../examples/content/google-docs.mjs) and [mail and calendar helpers](../examples/content/google-personal.mjs) take a separately authorized `googleFetch(url, init)`. Supply the appropriate [Google permission](engineering/GOOGLE_WORKSPACE.md#configure-google-workspace) only to the Google endpoint for that action. Preserve the request settings, reject redirects and disable retries. Keep the entire client directory together. Never give a model, SET or an MCP tool the Google token.

| Source | Client read | Create after review |
| --- | --- | --- |
| Docs | `readGoogleDocs(googleFetch, selectedIds)` returns an array | `createGoogleDoc(googleFetch, reviewed)` |
| Sheets or Slides | `readGoogleFile(googleFetch, kind, id, range)` returns one source. Only Sheets takes an optional range. | `createGoogleFile(googleFetch, kind, reviewed)` |
| Gmail or Calendar | `listGoogleItems(googleFetch, kind, query)`, then `readGoogleItem(googleFetch, kind, id)` for a selected item | `createGmailDraft(googleFetch, title, text)` or `createCalendarEvent(googleFetch, title, text, startISO, endISO)` |

Check user-selected snapshots with `await drafts.googleSources(sources)` before combining them. For output, call `await drafts.googleCopy(id, version, kind)` using destination `docs` (default), `sheet`, `slides`, `gmail` or `calendar`. Show the returned title and text for approval. Ask the user to confirm both event times with UTC offsets before creating an event. The external helper creates a new item. SET's preparation call alone never writes to Google. Gmail leaves the message unsent with no recipients. Calendar creates a private event without guests.

## Look up an approved procedure

Content API 1.1 adds `currentProcedure` and `agentGuide` to `GET /api/v1/`. Check discovery before using the route on older self-hosts. For a known learning path, request `courses:read` and bind `resourceId` to that path. Use `GET /api/v1/spaces/{spaceId}/courses/{pathId}/procedure` or the [JavaScript client](../examples/content/set.mjs).

```js
const reader = contentClient(origin, spaceId, courseGrant)
const { procedure } = await reader.procedure(pathId)
const { releaseId, editionId, pageId, title, markdown, url } = procedure
```

Use the full text, including exceptions. Cite the title and the returned workspace-relative edition link on the trusted SET origin. Recheck before acting. A rollback can make a lower edition number current with a new `releaseId`. This operation returns no working copy, learner names, answers, scores or receipts. It reads one approval and cannot resolve conflicts with other procedures on its own.

For multiple lessons or a formatted lesson, `procedure.lessons` contains ordered `{pageId, title, markdown, content?}` entries from that exact approval. Repeated positions can share a page ID. Top-level `pageId` names the first source and `markdown` contains the full procedure. A single plain lesson keeps the original response shape. Missing or withheld sources make the whole lookup unavailable. Course grants cover the reviewed content. They do not confer permission to retrieve attachment bytes.

An edition read can return `currentAssignment: {releaseId, assignedAt}` beside `edition` for the enrolled member. Keep that live pointer separate from `edition.assignment` and `edition.receipts`, which can predate a reissue. Use `client.taskUrl(releaseId)` to open the personal assignment in SET. The sample embedded reader renders reviewed blocks without loading remote media and links to the authenticated edition for attachments.

An ordinary course, missing approval or withheld source returns 404. An invalid or insufficient grant can return 401 or 403. Stop on failure. Never substitute live authoring text, the newest edition, or cached answers. When permissions allow only page tools, use the [approved page workflow](WORKSPACE_ACTIONS.md#approved-procedures) instead of requesting a wider grant.

For historical questions, `read(pathId, editionId)` returns `edition.procedureState` when managed. Treat `superseded` as historical. A current procedure requires acknowledgement through **My Tasks**. The embedded reader labels both states and omits ordinary receipt controls for them. `document(pageId)` reads live authoring text and can flag `workingCopy` or `superseded`. Editing, publishing an ordinary course, recording a receipt or re-enabling a training rule cannot activate a procedure. The [personal workflow](PROCEDURE_CHANGES.md#operator-workflow) keeps the proposal, owner approval, repairs and decision checks in SET.

## Named workspace tools

Use `GET /api/v1/tools` for discovery. Every registered tool also has a documented HTTP operation and can be called through [MCP](MCP_AUTHORIZATION.md). The [coverage audit](WORKSPACE_ACTIONS.md) includes examples and describes actions that still require a person in SET. For a short-lived grant use scope `tools:call` and a nonempty `toolNames` array with up to 32 exact names. Submit `{"arguments":{}}` or the corresponding fields in that object to `POST /api/v1/spaces/{spaceId}/tools/{toolName}`. The response wraps the tool output in `result`. Treat named private reads as authorization to disclose saved material.

### Notes, Canvas, Work and memory

Use the same scoped `client.tool(name, arguments)` call for each operation. The [client declarations](../examples/content/set.d.mts) infer known inputs and results from the [generated contracts](../examples/content/tools.d.mts). Discover the installed tools and their schemas before using an optional feature. SET validates these results after JSON serialization. Check for a pending decision before treating a write as complete. See the [typed examples](../examples/content/connected.mts) and [local integration exercise](../scripts/qa/connected/sdk.mts).

| Goal | Name these tools explicitly | Check before use |
| --- | --- | --- |
| Deposit plain Markdown | `create_private_note` | The sponsor permits capture. The receipt contains identifiers only. |
| Open a private note | `find_private_notes`, `read_private_note` | The sponsor grants access per note in **Note actions → Agent access**. Following a link requires separate target access. |
| Change plain text or a link | `read_private_note` and `edit_private_note` or `link_private_note` | The sponsor permits edits. For a link, grant the corresponding target read. Preserve the note’s `baseId`. |
| Preview a drawing | `read_canvas`, `preview_canvas_patch` | Canvas is enabled. Review the changed objects against the returned version. |
| Save a reviewed patch | Both preview tools plus `apply_canvas_patch` | Send the same version and patch with the returned `preview` and a new `requestId`. A preview expires after 15 minutes. |
| Reference evidence | `find_issue_sources` plus `read_page`, `read_canvas` or `h5p_list_activities` | Match the target type and ID. Keep the whole returned `ref`, including its revision and nullable release ID. |
| Track work | `create_issue`, `read_issue` and any required `list_issues`, `update_issue`, `comment_issue` or `submit_issue` | Changes name only the fields to edit. Submitting as an agent requires an accepted handoff and `complete_handoff`. A person decides the outcome. |
| Hand over an issue | `handoff_issue`, `read_issue`, `update_issue`, `create_handoff` and, for an agent recipient, `list_workspace_agents` | The sender must be explicitly granted the action and have created the open, never-assigned issue. Check the receipt and wait for pickup. |
| Check a canvas link | `list_canvas_sources`, `read_canvas` and `read_page`, `read_issue` or `h5p_list_activities` | Compare the recorded and available target on the requested board version. Confirm a changed target in a fresh patch preview. |
| Retain a passage | `observation_source`, `recall_observations`, `retain_observation` and `read_page` or `read_private_note` | The passage is a literal substring of current Markdown. An installation writes only within its own `agent` scope. |
| Correct an observation | `recall_observations`, `inspect_observation`, `correct_observation`, `observation_source` and the source read | Use the latest version and complete corrected claim. Access to someone else’s record does not confer authorship. |
| Suggest a shared correction | `propose_observation_correction`, `read_observation_proposal`, `observation_source`, `read_page`, `recall_observations` and `inspect_observation` | Supply a literal passage from the same shared page. A person reviews it. |
| Suggest a procedure update with evidence | `prepare_sop_update`, `read_sop_suggestion`, `list_sops`, `read_page`, `recall_observations` and `inspect_observation` | Supply a current, independent shared observation and its version. Use `observation_source` to check exact approved text. |

For private backlinks, call `find_private_notes` with `{ "linkedTo": { "kind": "issue", "id": issueId } }` using the issue UUID. The filter matches explicit links, excluding code examples. It requires `read_private_note`, per-note access and the matching target read (`read_issue`, `read_page`, `read_canvas` or `h5p_list_activities`). It returns only authorized notes. Check the target separately before using it.

A shared page is not proof of approval. For operating guidance, first use the [current procedure](#look-up-an-approved-procedure) for the specific path. Match the lesson ID and release ID before retaining a passage. An approved instruction must use the exact text. Personal notes can never supply workspace observations.

When a reviewer requests changes to an agent submission, `get_agent_inbox` lists the same manual handoff with a new version. Look for `changes_requested` in `get_handoff_history`. Read the reason through `read_issue`. Verify that the issue still belongs to this installation and check the current sources before accepting again. A review decision never starts background work.

Use a durable UUID per logical write. Store the arguments before sending. After a timeout, replay the same arguments with the same UUID. On a conflict, read the current state and compare it to the version used for the proposal. Make a new request only after reconciliation. Do not copy a whole stale issue, document or board over the latest state.

```js
// supply a persistently stored requestId and the ID of a shared source
const { sources } = await client.tool('find_issue_sources', { kind: 'page', sourceId })
const match = sources.find(item => item.ref.id === sourceId)
if (!match) throw Error('Reopen the source and check its availability.')
const command = { requestId, fields: { title: 'Check the route', sources: [match.ref] } }
// Save command before dispatch. Retries reuse the stored command including ref.
const receipt = await client.tool('create_issue', command)
```

The member import screen handles archive review, attachment bytes and per-note grants. Use `create_private_note` for authorized text capture. Use the existing notebook source operations and course import routes for documents intended for the workspace. Never send an entire private vault to a connected agent for conversion.

### Resume after a disconnect

Grant `sync_surface_changes` and the relevant read. Choose `issues` with `read_issue`, `canvas` with `read_canvas`, `notes` with `read_private_note`, `observations` with `recall_observations` and access to its source, or `procedures` with `list_sops`. Procedure events identify releases. A refresh can also mean your own suggestion changed. Use a separate cursor per server, workspace, account, connection and stream.

1. On connection, subscribe to the MCP resource `set://changes` if advertised. For HTTP, call `sync_surface_changes` directly. Read an initial page even if there has been no notification. Omit `cursor` on the first request. The default `limit` is 50 and the maximum is 100.
2. Treat notifications as a reason to resume. A response contains `events`, `cursor`, `more` and `refresh`. Re-read authorized resources by ID. Deduplicate by `eventId`. If `refresh` is true, recheck source status even for an empty page. A procedure, report or expiry can change independently of an issue or memory.
3. Commit the events you applied and the opaque cursor together. Continue with that cursor until `more` is false. Replay the previous cursor if the last response was lost. Delivery can repeat. Resume on reconnect and recheck access before acting.
4. If a connection is revoked, stop consuming. Discard cached data you can no longer read. Start a new view after the owner grants access or the authorized set changes. Never reuse another installation’s cursor.

## Authentication

Discover the API at `GET /api/v1/`. The server generates [OpenAPI 3.1](../server/src/api/routes.ts) at `GET /api/v1/openapi.json`. All operations below are relative to `/api/v1/spaces/{spaceId}`. IDs are UUIDs. Send JSON and an `Authorization: Bearer` header over HTTPS. Use HTTP only on disposable loopback hosts.

A trusted backend acting for a signed-in SET user can exchange that user's session at `POST /grants`. Choose the minimum scopes and bind to a single document or course where possible. For example, to display one course and let its learner acknowledge lessons, send the following body with **that learner's** session.

```json
{
  "scopes": ["courses:read", "progress:write"],
  "resourceId": "10000000-0000-4000-8000-000000000001"
}
```

The response contains `token`, `installationId` and `expiresAt`. Store the installation ID in the trusted backend. Include `installationId` with the new scopes at renewal to rotate the previous token and preserve permissions and attribution. Omit it only to create a separate installation. A sponsor can also supply the ID of their own OAuth installation. That rotation changes only its API credential. Reissue grants created before migration 154.

Give the trusted host app only the short-lived token. Keep tokens out of URLs, markup, persistent browser storage and logs. Use exact allowed origins in `WEB_ORIGIN`. Any script running on the host page may exercise its grants.

- A grant expires within 15 minutes or at parent session expiry, whichever comes first. Logout invalidates the grant. Get a fresh grant from the backend after checking the user's identity again. Authorized administrators can pause or retire an installation under **Connections → Manage**. Its tool restrictions apply to named tool calls and the corresponding direct API operations. An action requiring review cannot be performed through a direct write.
- Each call checks the current role and workspace. A grant cannot issue grants, access the legacy API, authorize MCP or download private files. A personal session can call the API directly within its permissions.
- `resourceId` allows operations on one document or one path, including all its editions. It excludes collection creation and canvas requests. Issue a separate grant for another resource. A path grant does not authorize reading live source pages. Review and impact responses include related titles and IDs.
- Enable **Learning Paths** for course, impact and receipt operations. Enable **Canvas** for board operations.

| Method and path | Required scope | Who can use it |
| --- | --- | --- |
| `POST /grants` | Personal session | Members, limited to their permissions |
| `POST /documents` | `documents:write` | Editors and owners |
| `GET /documents/{documentId}` | `documents:read` | Members |
| `PATCH /documents/{documentId}` | `documents:write` | Editors and owners |
| `GET /documents/{documentId}/impact` | `courses:impact` | Editors and owners |
| `POST /courses` | `courses:create` | Editors and owners |
| `GET /courses/{pathId}/review` | `courses:publish` | Editors and owners |
| `GET /courses/{pathId}/procedure` | `courses:read` | Members with access to this path |
| `POST /courses/{pathId}/editions` | `courses:publish` | Editors and owners |
| `GET /courses/{pathId}/editions` | `courses:read` | Members |
| `GET /courses/{pathId}/editions/{editionId}` | `courses:read` | Members |
| `GET /courses/{pathId}/editions/{editionId}/assignments` | `courses:assign` | Editors and owners |
| `PUT /courses/{pathId}/editions/{editionId}/assignments` | `courses:assign` | Editors and owners |
| `PUT /courses/{pathId}/editions/{editionId}/receipts` | `progress:write` | Members, self only |
| `GET /canvas` | `canvas:read` | Members |
| `PUT /canvas` | `canvas:write` | Editors and owners |

## Use the client

The [JavaScript client](../examples/content/set.mjs) has [TypeScript declarations](../examples/content/set.d.mts). It takes a SET origin, workspace ID and grant. No package install or SET application bundle is required. Use the REST endpoints above for grants and [canvas](CANVAS.md).

```js
import { contentClient, exportCourse, importCourse } from './examples/content/set.mjs'

const author = contentClient(origin, spaceId, authorGrant)
// Persist one requestId per intended course creation and reuse it on retry.
const path = await author.createCourse({
  title: 'Print workshop',
  lessons: [{ title: 'Lift the paper', markdown: 'Lift one corner slowly.',
    note: 'Use a test sheet.', recall: { question: 'Where do you start?', answer: 'One corner.' } }]
}, requestId)
const preview = await author.review(path.id)
// Show the snapshot to the editor. Call publish only after their decision.
const { edition } = await author.publish(path.id, preview.digest)

// Use a separate courses:assign grant restricted to this path.
const manager = contentClient(origin, spaceId, assignmentGrant)
await manager.assign(path.id, edition.id, [learnerId])
const { assignments } = await manager.listAssignments(path.id, edition.id)

const learner = contentClient(origin, spaceId, learnerGrant)
const saved = await learner.read(path.id, edition.id)
// On an explicit learner action, acknowledge the first position.
const { receipt } = await learner.acknowledge(path.id, edition.id, 0)

// After reviewing the export and choosing a destination, use its author grant.
const pkg = exportCourse(saved.edition)
const copy = await importCourse(destinationClient, pkg, importRequestId)
```

### Edits and retries

- `createDocument(title, markdown)` creates a page. It has no idempotency key. Check for a successful creation before repeating a timed-out request. `document(id)` returns title, Markdown and an opaque body revision. `save(id, revision, markdown)` replaces the body using that revision. Repeating the current text succeeds. A divergent stale save returns 409. Preserve unsaved text and let the author reconcile it. Use SET's native editor for rich blocks that cannot survive Markdown replacement.
- `impact(id)` compares the page title and body to the latest edition on each linked path. A null change flag means there is no edition. It returns up to 100 paths and 100 associated H5P activities with a `truncated` flag. It does not trace arbitrary references in prose.
- `createCourse(course, requestId)` creates an unassigned workspace path and new pages in one transaction. Repeating the same request returns the same path. Reusing the ID for changed input returns 409. For a private draft from an agent use `prepare_course_draft` via [MCP](MCP_AUTHORIZATION.md) instead.
- `review(id)` returns the candidate snapshot, SHA-256 digest, changed zero-based lesson positions, latest edition number, match flag and up to 100 related activity titles and IDs. Changes in title or description alone can change the digest with no changed positions. Publication rechecks the digest under locks. Stale reviews return 409. Identical digests reuse the original edition, even after a reversion. A reversion does not move that edition to the top of the list.
- `list(id, before)` returns up to 20 editions newest first. Pass `next` as the exclusive `before` number until null. `acknowledge` sends `{ "index": 0 }` for the first lesson. Retries return the first timestamp. There is no caller-supplied learner ID.
- `assign` sends `{ "assignees": [memberId] }` with 1–100 current workspace member UUIDs per request. One invalid member rejects the whole batch. Concurrent additions accumulate. GET and PUT both return `{ assignments: [{ userId, assignedAt }] }` without learner receipts. Granting publication alone does not authorize assigning or reading a roster.
- `read` includes the signed-in person's `edition.assignment` as `{ assignedAt }` or null. The personal session endpoints `/api/spaces/{spaceId}/mytasks` and `/api/spaces/{spaceId}/paths` include `editionAssignments` when present. Each summary carries `pathId`, `editionId`, `number`, the published title, assignment time, total, done, next index and next lesson title. Use the exact edition ID even if there is a newer edition. For SET links use `/app/space/{spaceId}/paths?path={pathId}&edition={editionId}`.
- Responses use 200 on success. Check `error` on failure. Handle 400 for invalid fields, 401 for authentication, 403 for disallowed access, 404 for unavailable resources, 409 for conflicts and 413 for excessive request size. The route body limit is 2 MiB.

### Supported text and portability

Use 1–40 lessons and at most 200,000 UTF-16 code units of Markdown in total. Titles allow 160, descriptions and lesson notes 2,000 each, recall questions 400 and answers 1,500. The text importer rejects HTML, embedded media, executable blocks and checkpoints. The editor can create an empty standalone document. To include local media, add it to the page in SET or use **Prepare update** after creating the path.

Published snapshots may include a server-generated `content` document on each lesson, with a total edition limit of 2 MiB. Render only supported structure and marks. Never treat arbitrary attributes as HTML. **Export formatted copy** and `exportFormattedCourse(edition)` produce `set-course-rich/1` JSON for review. This keeps the read-only blocks and file references. It omits the underlying media files and cannot be imported as a text course. Keep workspace media in the same private backup as the database.

### Portable course files

For lessons and local media, select **Text editions → Export course**. The signed-in workspace route `GET /api/spaces/:spaceId/training/paths/:pathId/editions/:editionId/package` requires membership and Learning Paths. A Content API grant alone does not give access to attachments. The existing text-only Content API and MCP write contracts stay unchanged.

The ZIP contains `course.json` with `format` set to `set-course-bundle/1`, a `course` object, an `assets` array and optional `warnings`. Each asset lists `id` (lowercase SHA-256), `name`, `mime` and byte `size`. The bytes appear once under `media/<id>`. Text and formatted blocks point at these relative names. External media becomes a link. SET never downloads remote URLs during transfer.

Open **Import training** in the destination and select the ZIP. The preview also accepts `set-course-text/1` and `set-course-rich/1` JSON without media. Check the warnings, lesson order, notes, recall pairs and media before publishing. A missing or modified file prevents the import. External links stay inactive in the draft.

Select a passage in **Formatted lesson** to change just those words, including text inside a table. Enter or moving focus away applies the change. Escape cancels it. DOCX and PPTX imports keep supported combinations of marks, merged cells, image descriptions and repeated local media. Check the reading order against the original document. Slide layouts and private speaker notes are omitted.

**Edit Markdown** previews the converted lesson and identifies changes such as lost underlining or unmerged cells. Choose **Keep formatting** to cancel, or **Continue to Markdown** to edit the projection. **Restore original text and formatting** brings back the version from just before conversion, even after reordering or switching lessons. This leaves the title, note and recall question as edited. Restore before splitting, saving or creating the path. Restore points stay in the current editing session.

The ZIP limit is 36 MiB, including a manifest of at most 3 MiB. Include at most 100 distinct images, audio clips and videos totaling 32 MiB. Missing, unsupported or altered files block the transfer. Keep the download private. The destination creates new pages and files. It receives no assignments, progress, approval decisions, activity revisions or access credentials.

### Author ZIP with practice drafts

**Editable exercises can contain answers.** Share this file only with authorized authors. In **Text editions**, choose **Include practice drafts** to pair the selected lesson snapshot with the latest saved, non-archived exercises currently attached to its pages or path. These exercises can differ from what learners saw when the edition was released. Verify the placements and library versions. Changes after review require another preview.

An author with both training and H5P access can request `?version=2` on the same package URL. The review lists the titles, zero-based lesson positions, path placements, dependencies, media counts and issues. After reviewing, add `&review=<review>` to download `set-course-bundle/2`. The ZIP adds an `activities` array and shares the existing content-addressed media pool. It carries no executable libraries. See [supported practice](H5P_STUDIO.md#transfer-practice).

Open the author ZIP by itself in **Import training**. The signed-in destination route `POST /api/spaces/:spaceId/training/preview` returns the review under `practice`. Check for blocking issues. Submit the same multipart ZIP to `POST /api/spaces/:spaceId/training/import-package?version=2&requestId=<uuid>&review=<review>` with the destination review value. Keep the same request ID and file on retry. Files also require upload access. SET checks the bytes and current dependencies again before committing the independent path, pages and private Studio drafts together. Publish, assign and approve separately.

`set-course-text/1` contains a `course` with title, description and ordered lessons including title, Markdown, optional note and optional recall pair. Inspect literal links, personal details and answers before sharing. Import creates a new path and independent pages per position, even for repeated sources. Links in the text are not remapped. The package omits source IDs, revision history, publication status, assignments, receipts, assets, canvas layouts, games and H5P. Keep the original system or separately back up those records.

## Embed just an editor or reader

Load [elements.mjs](../examples/content/elements.mjs) in the host page. Attach elements to the document before connecting them. The reader displays text and navigates between lessons. The editor edits Markdown. Theme with `--lesson-ink`, `--lesson-heading`, `--lesson-accent` and `--lesson-on-accent`. Listen for bubbling `set-document-saved` and `set-lesson-acknowledged` events. Reconnect with a fresh client after expiration, preserving any unsaved changes.

```js
import './examples/content/elements.mjs'
document.querySelector('set-document').connect(documentClient, documentId)
document.querySelector('set-lesson').connect(learner, pathId, editionId)
```

The [Python host](../examples/content/demo.py) demonstrates standard-library HTTP calls and two synthetic roles on **one trusted test browser**. Anyone able to open that local demo can use both grants. Keep it off shared machines. A deployed host must authenticate each visitor separately and supply only their own grant.

Use [disposable installations](../AGENTS.md) on unused loopback ports. Set `APP_URL=http://127.0.0.1:8080` and `WEB_ORIGIN=http://127.0.0.1:8080,http://127.0.0.1:18286` on the source before starting. Adjust the example ports as needed. The demo binds to 18286. Both instances need the same contract and local registration enabled. These checks **write synthetic accounts and content**.

```sh
curl -fsS http://127.0.0.1:8080/api/ready
curl -fsS http://127.0.0.1:8081/api/ready
SET_DISPOSABLE_TEST=1 SET_TEST_PORT=8080 SET_IMPORT_PORT=8081 node server/content-smoke.mjs
SET_DISPOSABLE_TEST=1 SET_TEST_PORT=8080 python3 web/scripts/editions-smoke.py
SET_DISPOSABLE_TEST=1 SET_TEST_PORT=8080 python3 examples/content/browser_smoke.py
```

Omit `SET_IMPORT_PORT` for a same-instance copy. The browser checks require Python Playwright and local Chromium and WebKit. To explore separately, run `SET_DISPOSABLE_TEST=1 SET_TEST_PORT=8080 python3 examples/content/demo.py` and open `http://127.0.0.1:18286`. Stop that process before the automated browser check. For optional signed events see [operator instructions](EVENTS.md).
