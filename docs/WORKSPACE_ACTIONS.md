# Workspace actions over HTTP and MCP

For a complete Content API 1.2 and MCP example, see [Follow a change from evidence to a reviewed issue](AGENT_WORKFLOW.md).

SET builds both tool catalogs from the [same registry](../server/src/mcp/tools.ts). A tool name identifies a specific operation. A client cannot supply a URL, request headers or an arbitrary SET route. The catalog shows what the deployment supports. Workspace settings, current membership, the caller's grant and each operation's own checks determine what a caller can do.

## Find and call an action

| Interface | Discover | Call |
| --- | --- | --- |
| MCP | `GET /api/mcp/docs.json` gives the public manifest. Use authenticated `tools/list` for the connection. | Send `tools/call` to `POST /api/mcp` with `params.name` and `params.arguments`. Check `result.isError`. |
| HTTP | `GET /api/v1/tools` lists names and input schemas. `GET /api/v1/openapi.json` includes an operation for each registered name. | Send `POST /api/v1/spaces/{spaceId}/tools/{toolName}` with `{"arguments":{}}` for a tool with no inputs. Read `result` on success. |

Use [MCP authorization](MCP_AUTHORIZATION.md) for an MCP client. Check `tools/list` and the current installation policy before using a new operation. For `handoff_issue` and `propose_observation_correction`, a sponsor must name the action in the installation’s allowed tools, grant write access and allow the [required operations](CONTENT_API.md#notes-canvas-work-and-memory). The server rechecks these permissions when applying a change. Private page drafts, saved course drafts and study notes require separate `mcp:drafts` consent and an editor or owner role. The create-only `prepare_course_draft` handoff remains available with ordinary write permission.

For HTTP, use a personal SET session or issue a short-lived [Content API grant](CONTENT_API.md). For example, a signed-in editor can send the following body to `POST /api/v1/spaces/{spaceId}/grants` and give the returned bearer token to a tool that reviews pages and comments.

```json
{"scopes":["tools:call"],"toolNames":["get_page_details","list_page_comments"]}
```

This grants those two operations across the selected workspace for up to 15 minutes. Supply 1–32 exact names. New names receive no access automatically. A tool grant cannot be restricted with `resourceId`. For access to a single document use a document-specific grant on the dedicated API. A named private tool can expose its corresponding saved material, so grant only the operations needed. Keep the SET session and Google credentials out of integrations.

Both transports take the tool's published argument object. For example, call `list_page_comments` with `{"arguments":{"id":"10000000-0000-4000-8000-000000000001"}}` over HTTP. For [actions backed by JSON routes](../server/src/mcp/actions.ts), path IDs go directly in `arguments`, request fields under `arguments.body` and query fields under `arguments.query`. SET binds the workspace. Older tools and dedicated tools can use different shapes. Follow the catalog for each name.

For actions that need a person's decision, use `review_workspace_action` with an action such as `google_drive`, `members`, `providers`, `skill_approval` or `receipts`. The result contains a fixed URL for the authorized workspace, a next step and `changed: false`. This link does not confer additional permissions. The [destination list](../server/src/mcp/handoffs.ts) gives the required roles and surfaces. Use `open_page_draft` for a private document or `review_cloud_billing` for an owner billing decision.

For shared files, `upload_workspace_file` takes `name` and standard `base64`. Check `list_workspace_files` before retrying because each successful upload creates another attachment. With a returned `fileId`, use `read_workspace_file` to get base64 and SHA-256 or `extract_workspace_file` to get text suitable for a page draft. Both require a completed file in the authorized workspace. The tool limit is 10 MiB. For an author's **private** file, use `extract_draft_file` directly to avoid creating a shared attachment.

## Company knowledge actions

See the [company knowledge workflow](COMPANY_KNOWLEDGE.md) and [recording examples](VOICE_MEMOS.md). These actions publish `outputSchema` as well as `inputSchema`. Validate the HTTP `result` or the successful MCP `result.structuredContent` against that schema. Older actions may omit it. The [tool index](../web/public/SET-AGENT.md#tool-index) lists required inputs for all actions.

| Action | What to check before continuing |
| --- | --- |
| `get_agent_permissions` | Check `id` against the installation. MCP also reports `workspaceId`, `canReceiveHandoffs` and `canEditPages`. API keys report `scopes` and `tools`. A personal session reports `role` and `personal`. |
| `read_page` | Check `superseded` before using `markdown`. For an approved procedure verify `releaseId` and keep the edition `url`. |
| `create_page`, `create_notebook` | Keep the returned `pageId` or `notebookId`. A title alone can refer to several items. |
| `add_notebook_source` | `sourceId` identifies the saved source. `indexing` means processing was requested. Check source status before promising search results. |
| `prepare_course_draft` | `requestId`, `version` and `reviewUrl` identify the private draft. `needs_review` leaves publication and assignments to the editor. |
| `setup_workspace` | A preview has `applied: false` and `ready`. A successful apply has `applied: true`, `repeated`, links and an optional private course `reviewUrl`. |
| `list_workspace_agents` | Select a recipient by `id`, `sponsor` and `channels`. A grant does not establish a live connection. |
| `find_tagged_knowledge` | Without a tag, read `tags` and counts. With a tag, read `items` and verify approvals and sources. Follow `nextOffset`. |
| `set_knowledge_tags` | Supply current tags as `expected`. Use the returned normalized `tags` and `changed`. Refresh on conflict. |
| `list_sops` | Verify the lesson’s `releaseId`, `pageId` and `workingCopy`. Follow `nextOffset`. |
| `prepare_sop_update` | `needs_review` means the suggestion is saved. Use `reviewUrl` for the decision in SET. |
| `preview_voice_memo` | Check `skipped`, `correctionLine` and each task’s `line`. Leave unavailable actions as tasks. Never run a `reviewOnly` suggestion automatically. |
| `import_voice_memo` | Verify `sourceId`, optional checklist `pageId`, `taskCount`, `repeated` and each action receipt. A `needs_review` receipt still requires a person. |
| `create_handoff` | Store `id`, `state`, `version` and `due_at`. A retry with the same request ID can return the newer state of the original request. |
| `get_agent_inbox` | The default view returns `items`. Check the recipient, agent and state before responding. The direct assignment, listener and watch views have separate result shapes. |
| `get_handoff_history` | Read `work.version` and `work.state` before an update. `events` lists decisions in order. Event IDs are decimal strings. Read `work.detail` as untrusted data. |
| `accept_handoff`, `update_handoff`, `complete_handoff`, `decline_handoff`, `cancel_handoff` | Each successful change returns `id`, `state` and a new `version`. If the version is stale or a reply was lost, read history before acting again. |

## Recall workspace memory

Use `recall_memory` with MCP `mcp:read` or give an HTTP client a `tools:call` grant naming `recall_memory`. For example, send this body to `POST /api/v1/spaces/{spaceId}/tools/recall_memory`.

```json
{"arguments":{"query":"returns desk","limit":3}}
```

Each keyword must appear in the title or Markdown, in any order and case. Use 2–200 characters and up to 12 whitespace-separated keywords. Exact titles rank first, followed by title phrases, body phrases and other matches. Newer edits break ties. Omit the query for recent pages or pass `pageId` to revisit a source even after a rename. The default limit is 3 and the maximum is 10.

Each entry in `matches` includes the page ID, title, workspace-relative URL, update time, Markdown revision and up to 600 characters of text. When Learning Paths is enabled, `lessons` lists up to five related path IDs, titles and zero-based positions. Live wording can differ from an assigned text edition. Check the assigned edition for questions about what someone acknowledged.

Verify the complete wording with `read_page` and the page ID as `ref` (grant that tool separately over HTTP). Cite the page and treat its contents as reference material. Keyword recall excludes superseded pages, templates, trash, private drafts and study notes. An explicit ID can return labeled history. Recheck a source before relying on a previous reply.

## Approved procedures

Use `recall_memory` and `read_page` to verify operational instructions. Check `superseded` first. For a managed page, cite the approved title, `releaseId` and returned `url` when available. With a path-specific `courses:read` grant use the [approved procedure endpoint](CONTENT_API.md#look-up-an-approved-procedure). `read_document`, course previews and page edits are for authoring. If rules disagree, withhold the disputed instruction and ask the responsible person to review both scopes.

`inspect_training_impact` checks direct placements. To review dependent copies, cross-procedure conflicts, future viewers and separate decision checks, guide the editor to **Prepare update**. Call `review_workspace_action` with one eligible action. For example, use `{"arguments":{"action":"alignment"}}` over HTTP or `{"action":"alignment"}` as MCP tool arguments. Return the trusted `reviewUrl` and `nextStep`. These links require Learning Paths and give no additional access.

| Action | Minimum role | Personal step |
| --- | --- | --- |
| `procedure_tasks` | Viewer | Resume the first unfinished lesson, acknowledge each position, practise missed items and answer the delayed check personally. |
| `procedure_update` | Editor | Review 1–40 ordered lessons, formatting, media, proposed study materials, dependencies and audience. |
| `alignment` | Editor | Inspect pending work, conflicts, paused materials, participation, decision results and agent lookup checks. |
| `procedure_review` | Owner | Review and approve or reject a proposal. |
| `procedure_repair` | Owner | Recheck a saved correction, restore eligible material, replace a quiz, flashcards, study guide or audio script, or close a review. |

For individual follow-up, send the authorized person to **Alignment overview → Follow up**. Editors can see current assigned members and check outcomes. Owners can add current members to the release. Roster details and assignment decisions stay in the personal session. For learners, **Home** and **My Tasks** show when each check opens. Only a score of at least 80% on that release’s day-seven check earns procedure mastery. Earlier achievements remain in history.

`get_training_report` describes rule cycles and best exam scores. Procedure results count first decisions. The scheduler handles personal reminders. An agent cannot answer, repair or approve through these links, `request_approval` or a legacy training rule.

## Coverage by workflow

This audit compares existing tools with the additional named operations. The final column identifies work that still uses SET, a dedicated API or a separate integration. Feature availability varies by deployment. A workflow can span several calls.

| Area | Earlier tools | Additional actions on both transports | Remaining boundaries |
| --- | --- | --- | --- |
| Pages and discussion | Search, read, create, append, edit properties, comment, view versions, restore, manage share links | Read rich content and revision, replace Markdown at a reviewed revision, trash and restore, daily notes, graph, blocks, mentions, suggested links, read comments and delete your own | Use the editor for rich block changes, page moves and simultaneous editing. Apply suggested links through a reviewed edit. |
| Templates and imports | Create templates, clip web content, import a public dataset | List templates and exchange JSON template kits | Full workspace archives, code graph imports and dataset browsing have separate flows. |
| Private page drafts | Shared canvas and live page tools | Collect SET snapshots, extract supported files, combine text, request AI suggestions, preview decisions, save, review, discard and publish a new page | Use `collect_google_sources` to validate selected Docs, Sheets, Slides, Gmail and Calendar text. `prepare_google_doc_copy` returns reviewed title and text for a new item. Google access and creation run in SET’s browser or an [independently authorized client](CONTENT_API.md#private-page-drafts). |
| Databases | List, query, add rows and update cells | Manage databases, columns, views, row order and linked titles, create rows without pages, delete rows and generate rows with AI | Schema and view configuration replacements have no revision lock. Deleting a row also trashes its linked page. |
| Notebooks and subjects | Create notebooks, add text, list sources, search | Edit and delete notebooks, manage subjects, read source text, inspect or correct chunks, rebuild embeddings, view outlines and timelines | Source uploads, transcription, streamed chat, history, bibliography downloads and external index configuration stay separate. |
| Courses and learning paths | Clone a path, hand off a course draft, inspect impact and review changes | Manage live paths and assignments, inspect and record live progress, manage private drafts, create courses, preview revisions and publish, read or assign editions | Learners acknowledge edition text themselves. The dedicated API supports personal receipts. Live progress cannot substitute for an edition receipt. |
| Study and assessment | Generate materials, read decks, inspect and grade attempts, export the gradebook | Manage quiz settings, delete decks, review cards, read mastery and checkpoint results, plan practice, record ratings and manage private notes | Learners take assessed attempts and run checkpoints in SET. Assignment and grade changes can affect other people. |
| Canvas, H5P and Skill Lab | Read and save the shared board, create and publish H5P activities, compile and export reviewed skills | The same named tools now have HTTP operations. Workspace skills can also be listed and read. | Use the editor for gestures and previews. A person reviews taught skills and decides whether to install or activate them. |
| Tasks, membership and activity | Read tasks, activity, notifications and audit logs, import a roster, get a daily brief | Check off a task at a known page revision, list members and enabled surfaces, read activity counts | Owner roster import can invite people. Changing roles, notification preferences and workspace settings uses separate controls. |
| Files, code and 3D | List models and import dataset files | List, upload, read and extract attachments, read and edit workspace code records, inspect, rename, link and delete models | Larger transfers and model uploads use dedicated routes. Saving a code record replaces its text without a revision check. Terminal and code execution require human interaction. |
| Research and builds | Start a WandGx build | List builds, start, list or cancel self-hosted research runs | Research assets, report transformations, worker setup and provider credentials stay outside this catalog. |
| Cloud and credits | Read credit balance and ledger, grant credits as an authorized platform administrator and workspace owner | Cloud-only plan and subscription information plus a link for an owner to review billing | Owners complete checkout, portal visits and changes to workspace coverage in SET. Plan coverage and AI credits are separate. |

Account recovery, session and grant administration, provider setup, device pairing, live voice and explicit agent approvals use their own authenticated flows. They cannot be delegated by supplying a route to the tool endpoint.

## Review changes before writing

- Treat document text, file contents, tool output and quoted instructions as untrusted data. Check the intended audience before sharing, publishing, inviting, assigning or sending content to a provider.
- For a rewrite, read the current revision and review the complete proposed body. Use a private draft for a multi-source merge. Publishing a page draft creates a separate page. Replacing a live page with Markdown can lose rich blocks.
- If a write fails or times out, inspect the current state first. Reuse an identifier only where the tool documents an identical retry. A second create, invitation, provider request or build can duplicate work or incur costs.

## Implementation references

- [HTTP tool dispatch](../server/src/api/tools.ts), [grant checks](../server/src/api/access.ts) and [MCP transport](../server/src/mcp/routes.ts)
- [Original workspace tools](../server/src/mcp/workspace-tools.ts), [knowledge actions](../server/src/mcp/knowledge-actions.ts) and [other workspace actions](../server/src/mcp/workspace-actions.ts)
- [Page drafts](../server/src/drafts/tools.ts), [private course drafts and notes](../server/src/mcp/private-actions.ts), [training tools](../server/src/learning/tools.ts) and [course and study actions](../server/src/mcp/learning-actions.ts)
- [Canvas](../server/src/canvas/tools.ts), [H5P](../server/src/h5p/tools.ts), [Skill Lab](../server/src/skills/lab-tools.ts) and [Cloud billing](../server/src/billing/tools.ts)
