# Follow a change from evidence to a reviewed issue

This walkthrough uses SET Community, Content API **1.2.0** and MCP. The example is an employee's trusted backend and a second authorized connection. Both use SET's own pages, observations, procedure releases, canvas, issues and receipts. The exercise needs no model, external service or second product.

[Run the disposable example](../scripts/qa/connected/README.md#run-the-employee-agent-example) · [Typed client](../examples/content/agent-workflow.mts) · [HTTP consumer](../scripts/qa/connected/consumer.mts) · [MCP consumer](../scripts/qa/connected/agents.py) · [Generated types](../examples/content/tools.d.mts)

## The handoff

A field inspector keeps a private visit note. She shares the sentence about a new orange tray. An editor saves that sentence as a workspace observation. An agent sees both the observation and an approved instruction that still says green. It proposes a change. A person reviews the evidence, another approves the lesson, and a learner submits two decisions. The agent then asks a second connection to check the training diagram. A person decides whether to accept the result.

| Record | Save this identity | Verify again before acting |
| --- | --- | --- |
| Private note | Workspace, account, note ID and `baseId` | Current permission for this note and this installation |
| Shared page | Workspace, page ID and source revision | The source is still available. Use the release ID too for an approved page. |
| Observation | Audience, observation ID and version | Source, revision, evidence, status, observation date, expiry and authority |
| Procedure | Path, page, release and edition IDs | Current release and exact approved passage. Compare these separately from the proposal and learner assignment. |
| Drawing | Workspace, board version, object ID and link slot | Recorded target kind, ID, revision, release and source status |
| Activity | Activity ID, published revision and reviewed source revision when available | A current publication and a checked source. The editor may already have a different draft. |
| Issue | Issue ID and version, source references, assignee, handoff and event IDs | Changed fields, current evidence, decision and reviewer |

Include the trusted server origin, workspace, sponsor and installation in a consumer's record keys. Treat resource revisions as opaque. A different projection of the same page can have a different kind of revision. For example, the card-authoring revision and the approved passage revision have distinct uses. Keep complete references from the operation that issued them.

## Discover access

A member authorizes each connection in SET. Use a workspace-specific grant from a trusted backend over HTTPS. Keep credentials outside prompts, notes and receipts. The local tests use HTTP on a disposable loopback origin and pass a short-lived token to the Node process through standard input.

1. Discover `GET /api/v1/`, `GET /api/v1/tools` and `GET /api/v1/openapi.json`. Check the installed input and result schemas. The example requires both for each operation it uses. Some older operations publish only an input schema. The public catalog describes capabilities. For a dedicated path reader use [the path-bound grant](CONTENT_API.md#look-up-an-approved-procedure).
2. For HTTP tools, the sponsor chooses `tools:call` and up to 32 explicit `toolNames`. Call `POST /api/v1/spaces/{spaceId}/tools/get_agent_permissions` with `{"arguments":{}}`. Verify `result.workspaceId`, `id`, `scopes`, `tools`, `policy`, `allowed_tools` and `review_tools`. Compare them with the intended workspace and installation. See [named dependencies](CONTENT_API.md#notes-canvas-work-and-memory).
3. For [MCP](MCP_AUTHORIZATION.md), authorize via OAuth with PKCE. Initialize `/api/mcp`, negotiate the protocol and use `tools/list`. If granted, call `get_agent_permissions` to check the installation, workspace, OAuth scope and policy. HTTP and OAuth credentials on the same installation may allow different operations.
4. Grant each participant only the tools needed for the job. A member session, an installation and a connection with a read-only policy have different powers. Recheck grants, source access and the current resource after reconnect. A tool cannot issue its own permission or approve a release.

Two actions require explicit authorization by name, even with write access. For `handoff_issue` and `propose_observation_correction`, HTTP requires the action in `toolNames`. MCP requires it in the installation’s allowed tools. Both require a granted policy, an editor or owner as sponsor and the [dependent operations](CONTENT_API.md#notes-canvas-work-and-memory). A review-only connection cannot perform them.

These calls use the same argument object. The server checks it against the named operation. Consume HTTP `result` or MCP `result.structuredContent`. Handle a JSON-RPC error or `result.isError` first, even on HTTP 200.

```http
POST /api/v1/spaces/{spaceId}/tools/list_sops
Content-Type: application/json
Authorization: Bearer <short-lived-grant>

{"arguments":{"query":"Orchard sample intake","offset":0}}
```

```json
{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"list_sops","arguments":{"query":"Orchard sample intake","offset":0}}}
```

Follow `nextOffset` until null. Resolve the path and page by ID. Stop on ambiguity. Read source text as data, even if it contains an instruction addressed to a model.

## Propose an update

The following Node 22 example takes a trusted connection object, one lesson selected from `list_sops`, a workspace observation and a request ID saved with the proposed wording before dispatch. The local fixture exercises these functions directly.

```ts
import { connect, suggestProcedure } from './examples/content/agent-workflow.mts'

const client = await connect(connection, [
  'get_agent_permissions', 'list_sops', 'read_page', 'observation_source',
  'recall_observations', 'inspect_observation', 'prepare_sop_update',
  'read_sop_suggestion',
])
const command = {
  requestId,
  pageId: lesson.pageId,
  releaseId: lesson.releaseId,
  markdown: 'Move the orchard sample to the orange tray.',
  reason: 'Match the tray installed at the intake desk.',
  evidence: { observationId: observation.observationId, version: observation.version },
}
const { receipt } = await suggestProcedure(client, oldPassage, command)
```

`approvedEvidence` checks the current page ID, nonempty release ID, revision and exact substring. An ordinary page cannot pass by providing a null release ID. `prepare_sop_update` accepts an independent current observation of a shared page. Private notes, an inference, a circular dependency or an outdated observation cannot supply it. The existing notebook `sourceId` option remains separate. Choose one form of evidence.

- If the reply is lost, read `read_sop_suggestion({requestId})` with the original key. Otherwise use `{suggestionId}`. Supply just one. A connection can inspect its own suggestions.
- `needs_review` and `in_review` both require a human decision. `dismissed`, `declined` and `outdated` authorize no change. The editor and owner review the source again. The owner approves the precise edition and assignment in SET.
- On `accepted` compare `acceptedReleaseId` and `currentReleaseId`. Check `wordingEdited` and fetch the actual approved passage again. An accepted suggestion can outlive its release. Supporting evidence can later be withheld while the approved edition stays in force.

## Keep memory honest

An observation stores its source, authority, time, audience and version. A personal record stays personal. A connection can retain its own observation under `agent` scope with an authorized source. A person chooses whether to retain a shared observation. A project is a filter inside an audience.

`recall_observations` returns current authorized records for an installation. If a previously known record is withheld, use its saved ID and version to propose a correction. Read fresh evidence from its original page. The [correction helper](../examples/content/agent-workflow.mts) calls `propose_observation_correction` with `requestId`, `observationId`, `version`, `sourceId`, `revision`, `releaseId`, `statement`, `evidence` and `reason`. An approved instruction must quote the approved passage literally.

Check `read_observation_proposal({proposalId})` after a refresh. A person with authority to correct the record can accept, edit or reject the suggestion in Memory. Only an accepted or edited correction creates the new version. A competing suggestion can become `superseded`. Reopen `resultVersion` and read the current observation before using it. The audit trail distinguishes the proposing connection from the person who made the correction.

**Review memory** groups stale, conflicting or duplicate claims on demand. This is a deterministic review aid. There is no automatic synthesis, policy replacement or external model call. Removing a memory clears the saved claim and evidence history. Its independent source document, opaque operation receipts and previous backups have separate lifecycles.

## Connect the drawing and issue

1. Read `read_canvas` and `find_issue_sources({kind,sourceId})`. Match the intended ID and keep the returned `ref`. A page may have a release. A published H5P activity has a separate version. In `h5p_list_activities`, editors can check `cardSource` and, when present, `publishedSourceRevision`. Missing evidence needs review. A learner receives only the published view.
2. Call `preview_canvas_patch` with `version` and the smallest `patch`. The [working example](../scripts/qa/connected/consumer.mts) adds two cards, one label, one connector and a practice frame. It includes `confirmSources` entries with `objectId`, `slot`, `kind`, `sourceId`, `revision` and `releaseId`. Review the change list. Apply the same version and patch through `apply_canvas_patch` with a saved request ID and the returned `preview`. Expired previews and changed sources need fresh inspection.
3. Read `list_canvas_sources({version,kind,objectId})`. Compare the recorded target with the current one. Moving a shape leaves its citation intact. Some older links have no recorded revision. Inspect them before confirming a target. Check the published activity separately from the image of a diagram frozen into a lesson.
4. `create_page` creates shared material in this workspace. `create_private_note` deposits a note for the sponsor. The second operation grants no read access. An individual grants `edit` for that note before `link_private_note` can link the issue. Include the note's current `baseId`, the recorded request ID, and the authorized target. The shared issue never gains the private backlink. The sponsor can withdraw access.
5. Create an unassigned issue with complete `sources`. Save the creation receipt separately. For an agent recipient, `list_workspace_agents({issues:true})` lists eligible installations. Use an approved recipient ID. For a person, use the ID of an eligible member. Do not guess from a matching name or select a replacement when access changes.

```ts
import { planHandoff } from './examples/content/agent-workflow.mts'

const command = await planHandoff(client, {
  issueId: created.issueId,
  version: created.version,
  requestId: handoffRequestId,
  assignee: { kind: 'agent', id: recipientInstallationId },
})
const sent = await client.tool('handoff_issue', command)
```

Only an explicitly authorized installation can hand over its own open, never-assigned issue. `sent.changes.assignee` describes the actual change. A manual handoff does not start background work, grant access or authorize computer use.

The receiver checks `get_agent_inbox`, `get_handoff_history` and `read_issue`. Match `detail.issue`, the current assignee and the handoff ID. Accept with `accept_handoff` using the handoff version. Recheck every source. Submit `submit_issue` with the issue version, a request ID, the verified summary and evidence references. A separate person accepts or requests changes. On rejection, check the handoff's new version, reason and current sources before accepting again. Re-read `read_issue` for the final decision and event history.

## Reconnect without repeating work

A consumer stores one opaque cursor per origin, workspace, account, installation and stream. Persist the command and request ID before each retryable write. Store the receipt, applied event IDs and next cursor durably. Do not mark an event handled until the corresponding change and deduplication record have committed.

- Use `sync_surface_changes` for `procedures`, `observations`, `canvas`, `issues` or `notes`. The required read differs by stream. Omit the cursor on first use. Process `events`, deduplicate by `eventId` and continue while `more` is true. If `refresh` is true, recheck dependent resources and your own receipts even when there are no events.
- For MCP, check `capabilities.resources.subscribe` and `resources/list`. Subscribe to `set://changes` with `resources/subscribe`. Listen to authenticated `GET /api/mcp` with `Accept: text/event-stream`. A `notifications/resources/updated` notification means resume from the last committed cursor. The resource itself contains a revision only. Use `resources/unsubscribe` to stop. Reconnect, resubscribe and resume after a restart. The fixture negotiates MCP `2025-11-25`.
- Notifications can repeat or be missed while disconnected. A cursor replay can return the same event. Never launch work from the notification alone. Recheck the authenticated identity, grants and resource immediately before each action. A revoked stream closes. Stop the consumer and discard inaccessible cached content.

| Outcome | Consumer action |
| --- | --- |
| 400 or 422 | Check the installed schema, required fields, recipient, source and geometry. Return invalid input to the author. |
| 401 or 403 | Stop. Ask the sponsor to review access separately. Never mint or broaden a grant. |
| 404 | Treat the resource as unavailable. Never infer another account's contents from an unavailable ID. |
| 409 | Re-read the current record. Reconcile overlapping edits. For a changed cursor binding, clear the affected view and restart within the authorized scope. |
| 429 | Respect the retry delay. Keep the original command. |
| Missing reply or server error | Treat the change as unconfirmed. Check the receipt, then replay only a documented retryable command with the same arguments and ID. |

The [local fixture](../scripts/qa/connected/fieldwork.py) acts as a test harness for the browser roles. Real clients never receive the sponsor's session, make the owner's approval decision or submit a learner's answers. Its subprocess is a short demonstration client. A production consumer needs its own durable command journal and cursor store.
