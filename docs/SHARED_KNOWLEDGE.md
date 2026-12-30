# Shared knowledge for people and agents

## Checking research evidence

Use **Deep research → Review privately**. A question and results remain with the requester and initiating installation until the requester chooses a destination. In **Claim evidence**, open a statement to check its source URL, retrieval time and exact text. A page or recording time appears when the captured text supplies one. The check compares sentences with normalized wording and flags simple number and negation disagreements, including conflicting passages elsewhere in the captured set. Unmatched wording, missing citations and missing sources need review. A match alone cannot establish truth. An earlier report without stored checks is labeled accordingly.

**Save to collection** creates a restricted note and makes the report and passages available under the same collection grants. A retry with the same reviewed version returns the original note. Collection-only and private evidence cannot feed a shared deck or page rewrite. For workspace-wide publication explicitly select a notebook when starting the run. That option creates independent workspace artifacts. A changed, missing or unavailable indexed source blocks the report, citations and further generation from that run. SET compares stored source content and URL. It does not revisit the public website to check for later changes.

Use `start_research_run`, `get_research_run` and `get_research_citations` with the run ID. Only set `body.saveToNotebook` when the user requested workspace publication. For an explicit restricted save, use `save_research_to_collection` with `id` and `body` containing `collectionId` and the reviewed `revision`. These tools use the same authenticated routes and configured page and time limits as the app. Keep diagnostic logs and blocked URL query strings out of messages. Site permission checks apply before page fetches. The worker skips unavailable robots policies and declined scrapes. A missing robots file (404 or 410) permits the usual site checks.

A solo user can save a document, let Hermes improve it and ask Codex for the latest version. A team can do the same with shared access rules, employee assignments and reviewable history. Both use the same server. The web app, iOS app, MCP and HTTP API must agree on who can see or change each item.

## Current implementation

For daily work, follow the [company knowledge guide](COMPANY_KNOWLEDGE.md). It covers storage, tags, recordings, SOP review, training and agent handoffs.

### Agent access and review

Members can find their own installations in **Connections → My access**. For workspace controls, open **Connections → Manage → Workspace agents**. Each OAuth authorization has its own installation ID, even for the same registered client, sponsor and workspace. Copy the ID beside the client name or read it from the token response as `installation_id`. Refresh rotates the credential once and preserves the ID. The named installation can also carry a short-lived [Content API](CONTENT_API.md) grant. Human administrators can label installations, limit tools, require review, pause and resume, or permanently revoke one installation. Revocation retires its credentials and collection grants. Prior history stays attributed. A new authorization starts separately and needs its own collection permissions.

Each operation checks the sponsor, workspace, current policy and applicable credential scope. For protected resources, the sponsor and installation must both qualify. An allowlist also applies to direct Content API operations using the `x-set-action` in OpenAPI. An operation outside the catalog is unavailable with an allowlist. A paused or revoked stream closes at the next permission check, normally within five seconds. Subscribe again after rotating an OAuth credential.

Migration 154 separates active tokens that previously shared an identity and copies the prior policy and collection restrictions. The first active grant retains the old ID. Earlier records stay as recorded. Old call logs lack a per-installation ID. Reissue pre-migration Content API grants. Use `SET_DISPOSABLE_TEST=1 SET_TEST_PORT=8080 python3 scripts/qa/knowledge/agents.py` with Playwright Chromium on a dedicated loopback stack to rehearse rotation, collection access and two live subscriptions.

### Revision history

An editor retrying a lost upload response can create a duplicate each time the server has already accepted the file. Use a fresh UUID as `requestId` per operation and reuse it with the same input on retry. A workspace file has one `series_id` and a separate immutable file ID per upload. **Pages → Search files and recordings → History** shows both versions after a replacement. Restoring selects an earlier file as current in a new revision. Existing links continue to read the bytes they referenced. Each retained file counts toward the storage quota. Index the new file for search.

In **Pages → History**, compare a rename, document formatting and the text before and after a change. **Restore before this edit** saves a new revision while keeping earlier entries. The optional Markdown `revision` identifies the text only. For full concurrency checks, send the current `history_id` as `baseId` with the edit and a new `requestId`. Page creation accepts `requestId`. Re-read and compare on a 409 response. Older clients that send only a Markdown revision retain their text check. They cannot detect a rename with unchanged text. An MCP connection can read page details, list versions and submit an edit with an explicit base. Activity links open an agent's recorded edit.

Migration 152 records before and after snapshots in the same database transaction as each page, file version and connected note. The authorizing user, agent identifier, tool, source, time and retry key are retained separately. Older snapshots keep missing results and attribution unknown. Read **Memory → Note history** from the connected note. An earlier version can be loaded for review and saved as new text. The same connection permissions govern access to historical text. Disconnecting removes access through the note.

History lasts for the workspace lifetime. Ordinary page, user and connection deletion does not erase the retained record. Deleting the workspace also deletes its history. Back up both metadata and file storage. Already pruned versions and missing file bytes cannot be reconstructed. Review retention requirements before importing private content. Allow space and migration time for the original snapshots.

### Merge ten standalone pages

1. Ask an authorized agent to read 2–12 standalone pages with `get_page_details`. Use each `id`, Markdown `revision` and `history_id` as `baseId`. Send those sources in order, a new UUID `requestId`, the proposed `title`, `markdown` and a separate `explanation` to `propose_page_merge`. Retry the same payload with the same ID. Pending proposals leave all pages untouched.
2. Retain each heading and the exact Markdown projection of supported rich paragraphs, tables and workspace media. SET restores matching rich blocks from the originals. Duplicate image sections combine only when their headings and diagrams match. References, unsupported formatting, unavailable media, missing rich blocks and comments can prevent approval. Nested, daily, template, database, training, shared, linked memory and incoming wiki link dependencies can also block consolidation.
3. Open **Activity → Review merge**. Compare each source section and preview the combined page. The server compares headings and text and flags common conflicting instructions, including negation, opposite actions, colors, times and numbered steps. These limited patterns can miss paraphrases and flag legitimate differences. Read the actual changes and verify that each important instruction survived. The explanation is the proposer's own account. A draft must retain one exact instruction for each flagged conflict. Confirm each choice or reject the proposal.
4. An authorized human approves once. The server checks the reviewed document, file references, source access and full page fingerprints again, creates one page and moves originals to Trash together. **Undo merge** restores all of them and moves the combined page to Trash. Review later edits separately if undo reports a conflict. Keep originals until review is complete. Older pending proposals without a rich review require resubmission.

### Restricted collections and automatic updates

Open **Pages → Restricted collections**. An owner creates a collection and names its roles under **Roles and access**. A role permits reading and can separately allow creating and editing notes. Saving the same role name changes it for all assignees. Select No access to revoke a grant. Workspace viewers cannot write. An agent needs its own grant and its sponsor must independently qualify. Owners have inherent human access. Migration 127 adds **Workspace editing rules**. An owner can search existing pages, databases, learning paths or files and choose **Limit editing**. A single collection controls each item. **Allow workspace editors** removes the restriction. The collection Edit capability governs changes, including database rows and views, training assignments and indexing a file. A database row with a backing page must satisfy both rules. A role with Create alone cannot modify an existing database. Assigning a collection role also grants access to its restricted notes. Use an empty collection if only editing rules are needed.

These controls preserve workspace reads, search, learner progress and existing public links. File rules cover indexing only. They do not make the underlying file confidential. Use restricted notes for private material. Use Compare revisions inside a note to review an earlier edition and bring it into a draft before saving a new revision.

Use an OAuth MCP read grant. Subscribe to `set://knowledge` with `resources/subscribe` and open an authenticated GET /api/mcp with Accept text/event-stream. The first event and later changes signal a refresh. Every five seconds the server checks for workspace and authorized note changes. Notifications may combine edits. They contain no document bodies. Subscribe again for a new token and call `resources/unsubscribe` to stop.

#### Resume a connector

Use `sync_knowledge_changes` on an installation. MCP requires read access. A Content API tool grant must explicitly include the replay tool and the applicable readers. The server checks current authorization with each page and binds the opaque cursor to the installation, workspace, sponsor and readable sources. A changed scope or invalid cursor requires clearing the local view and restarting. Stop and remove cached access after revocation.

1. Start with `{}` or the persisted `cursor`. Read up to 100 events per call. The first call freezes the upper bound while `more` is true. A subsequent pass picks up concurrent commits.
2. Deduplicate by `eventId` and update the local entry by `resourceId`. Drop deleted IDs. Use `read_page`, `recall_memory`, `read_collection_note` with `collectionId`, or `read_workspace_file` with `fileId` to fetch current permitted content. Reconcile an entire batch before fetching. Earlier edits can refer to a resource since removed. The file resource ID identifies the series. The file ID identifies immutable bytes.
3. Persist local changes and the cursor together. Send the cursor with `"confirm":{"conflicts":[]}` and include any unresolved event IDs, up to 100. Confirmation of a complete, clean pass updates the last successful sync. Retry the last persisted cursor after interruption. Events from the same installation are suppressed. Never publish received changes back to SET.
4. Recheck after notifications and on reconnect. Migration 155 seeds current resources and records subsequent edits in commit order. The stream retains identifiers and operations for the workspace lifetime. Only individually authorized collections and explicitly enabled linked notes appear.

**Memory** shows the last successful two-way pass separately from the latest attempt. Dropbox uses a stable provider ID after the first verified match. Notion retains its page ID. Path-only connectors report missing originals for review. They cannot reliably distinguish renames from unrelated files. Google imports are one-time private copies. For a rehearsal with two installations and no external provider, run `SET_DISPOSABLE_TEST=1 SET_TEST_PORT=8080 python3 scripts/qa/knowledge/replay.py` on the disposable stack.

### File indexing

Migration 126 stores searchable segments. Editors choose shared files for indexing under Pages. Members search the resulting text. MCP offers index_workspace_file and search_indexed_files. Text, Markdown, DOCX, PPTX and PDF can use the built-in extractor. Add `-f docker-compose.media.yml` following `-f docker-compose.yml` for local image OCR, scanned PDF fallback and video text. To add speech also set SET_WHISPER_DIRECTORY to a private local faster-whisper model directory containing model.bin and add `-f docker-compose.speech.yml`. The extraction service has an internal network and accepts bytes only.

Indexing is explicit. Extraction limits include 100 MiB, English OCR, 40 scanned pages, 80 video frames sampled every 15 seconds, 30 minutes of speech and 1,000 segments. Smaller installation upload limits and timeouts still apply. Review the original for missing text, mixed scanned PDFs and content outside those bounds. Extracted text is untrusted. The file index does not describe silent visual scenes.

### Mobile

The web phone layout uses one navigation row and a header button for Copilot. See [the Expo client](../mobile/README.md) for native iOS development and limitations.

### Team ownership and training

The authenticated person who creates a team receives the owner membership in the same database statement. The Members screen labels that team's owning member Super admin and the role endpoint protects that membership from demotion. This gives no installation-wide privileges. Additional owners can manage roles. Personal spaces retain their existing behavior. There is no automatic elevation of previously demoted members.

Owners can manage the roster. Use a learning path to assign lessons to employees, set a due date, and check Team progress by learner or lesson. Learners open My Tasks. Preserve previous assignments when issuing a refresher. Completion on a mutable page is insufficient evidence of which wording was approved.

### Sign in with Slack

The steps below use the first OIDC slot. If it is occupied, keep the existing issuer and use the [second provider settings and callback](#linked-sign-in-methods) for Slack. Slack channel messaging is separate.

1. Configure [Sign in with Slack](https://docs.slack.dev/authentication/sign-in-with-slack/) with a redirect of the public SET origin followed by `/api/auth/oidc/callback`. Use HTTPS and the scopes `openid email profile`.
2. Set `SLACK_TEAM_ID` to the allowed Slack workspace ID, `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET` to the Slack app credentials, and `APP_URL` to that origin. Keep secrets private. Leave `OIDC_ISSUER` empty or set it to `https://slack.com`. A conflicting issuer disables that provider. Private preview disables SSO as before.
3. Provision accounts first and set `REGISTRATION_OPEN=0` for invitation-only deployments. The preset requires Slack to confirm both the workspace and a verified email. Existing members must explicitly link Slack. Open registration can create an account. Login grants no automatic team membership or role.
4. In an isolated test installation verify the expected account, a different workspace, closed registration, revoked membership and password recovery before relying on SSO. Existing sessions are independent of Slack sign-out.

## Linked sign-in methods

**Before upgrading to migration 158**, verify a working SET password or approved reset path for each existing SSO-only member, especially the last owner. Old rows have no verified issuer and subject. SET cannot safely infer that binding from an email address. Confirm recovery before withdrawing or changing a provider. If the only access is legacy SSO and reset mail is off, arrange recovery with the private operator before switching.

| Provider | Configuration | Callback path on the public SET origin |
| --- | --- | --- |
| First | `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_NAME` | `/api/auth/oidc/callback` |
| Second | `OIDC_SECONDARY_ISSUER`, `OIDC_SECONDARY_CLIENT_ID`, `OIDC_SECONDARY_CLIENT_SECRET`, `OIDC_SECONDARY_NAME` | `/api/auth/oidc/callback/secondary` |

Configure two distinct HTTPS issuers and a trusted HTTPS `APP_URL`. Keep secrets in the installation environment. For Slack in the second position use `OIDC_SECONDARY_SLACK_TEAM_ID`. Private preview disables both. Both issuers need discovery, code exchange, a signed RS256 or ES256 ID token with nonce, public verification keys and a verified email from UserInfo. SET checks the issuer, subject and audience. See [OpenID Connect Core](https://openid.net/specs/openid-connect-core-1_0.html#UserInfoResponse) and [distinct OAuth callbacks](https://www.rfc-editor.org/rfc/rfc9700.html#section-4.4.2.2).

Sign in with your current method. Open **Settings → Account security** and choose the provider to link. Check the provider and account, then confirm or decline in that same session within five minutes. A link or removal requires a SET password or a recent sign-in with a provider you will keep. Removing a link ends sessions from that method. It preserves workspace membership. A changed provider email does not change the SET account address. New accounts require open registration. An existing email never signs someone into an unlinked account.

Rehearse the change with the [local issuer pair](../scripts/qa/identity/README.md).

### Optional self-hosted web research

The existing research profile runs SearXNG, Chrome and the research worker. The additional Compose file uses the digest-pinned official Firecrawl [v2.11.162](https://docs.firecrawl.dev/contributing/self-host) image with a separate database, queue, cache and browser. Base images remain independently versioned. Set a dedicated random `SET_CRAWL_DB_PASSWORD` in the operator's private environment. Validate the service list without printing rendered secrets.

```sh
docker compose -f docker-compose.yml -f docker-compose.firecrawl.yml --profile research config --services
```

Use the same files and profile for an isolated build and startup. Leave the workspace Firecrawl URL and key empty for the bundled endpoint. A workspace URL overrides it. SearXNG searches first. Firecrawl handles single-page extraction before the worker's existing fetch fallback. The research workflow still requires a configured model. Search queries can reach external engines and the configured model may receive fetched text. No crawler ports are published. The internal API is unauthenticated. Restrict network egress to approved public destinations before use, including redirects and browser requests. Docker networks alone do not provide this protection.

Set `SET_CRAWL_HOSTS` to a comma-separated list of exact public documentation hostnames. Leaving it empty disables multi-page crawl. Editors can use the optional Deep Research URL field or pass `crawlUrl` to the MCP `start_research_run` tool. Use an HTTPS URL without credentials, query parameters or fragment. The worker reads the seed and up to four direct same-host links through Firecrawl within the research budget. It checks public DNS and robots rules and records source URLs. This allowlist only limits the optional crawl. Ordinary research search and fetch can reach other sites. Configure network enforcement for the renderer, redirects, DNS changes and private networks. Jobs run serially per worker process because CrewAI tools share live state. Test search, scrape, failure fallback, queue recovery, resource limits and outbound restrictions on synthetic sites before enabling it for a team.

## Roadmap and acceptance criteria

These describe full target behavior, including work beyond the implemented features above.

1. **Team access and training.** Add explicit transfer and account-deletion safeguards for the last administrator, with confirmation and an audit event. Separate role administration, course authoring, assignment, employee progress and billing permissions. Add groups, manager scope, bulk assignments and overdue filters. Keep private workspaces simple. Verify cross-team denial and idempotent assignment retries. Bind acknowledgments to immutable approved editions and preserve past receipts. Support multiple sign-in providers and stable issuer/subject account links with explicit linking.
2. **Agent identities.** Give every installation a stable member ID, sponsor, name, credential rotation, pause and revoke controls. Bind OAuth and API grants to that ID. Intersect workspace, collection, action and grant permissions on every request. Offer observer, contributor, editor and autonomous presets. Require separate approval for permanent deletion. Disconnect one agent without affecting another. Preserve attribution after revocation.
3. **Revision ledger.** Extend the existing revision tables to all write paths and protect retained evidence against parent deletion. Record actor, authorizing human, source, base revision, outcome, time and retry key atomically with each write. Cover rich documents, files, metadata, sync and MCP. Preserve the prior 50-snapshot history without guessing missing attribution. Test concurrent writes, failed operations and retries. Revert with a new revision and flag later conflicting edits.
4. **Human review.** Use the [Projections](https://github.com/githubnext/projections) pattern to extract structure, compare revisions deterministically and render summaries, section changes and exact differences. Show sources and separate an agent's explanation from recorded facts. Group ten drafts into one proposed document, flag conflicts, approve once, archive originals and support a grouped undo. Filter Activity by person, agent, collection and outcome. Keep read logs separate and permission-aware.
5. **Connections and current knowledge.** Bring Miyo, Obsidian folders, Dropbox, Notion, local files and Google into one hub. Display actual import, mirror, two-way or live capabilities, last sync and conflicts. Preserve private defaults, source IDs and per-agent recall. Add a connector contract, repeatable sync cursors, deletion handling and loop prevention. Support incremental authorized changes and subscriptions with replay and revocation. Test that Codex retrieves a new Hermes revision without re-uploading.
6. **Research and media.** Offer the same permission-checked search, scrape and bounded crawl jobs to humans, MCP and HTTP clients. Limit domains, depth, time, size, cost and concurrent requests. Validate DNS, redirects and browser egress, respect robots policies, treat fetched text as untrusted, and require explicit save to a collection. Show progress, cancellation, source URLs and retrieval dates. Preserve originals and index approved OCR, transcripts, frames and tables with page or timestamp citations. Test blocked destinations and cancellation before enabling agents.
7. **Web and iOS.** Finish individual screen layouts and Home customization across both clients. Put account settings in the profile and contextual Copilot in a sheet. Surface team assignments on Home. Test light, dark and system modes, accessibility and keyboard behavior. Verify native capture and share, secure sessions, offline reading and conflict-aware queued writes on a signed build. Test on physical devices.
8. **Release gates.** Use pinned disposable instances with synthetic data. Exercise solo and team onboarding, role changes, two distinct agents, training views, connector conflicts, revision restoration, backups and isolated recovery. Run server and web checks, credential checks and migration rehearsals. Roll out behind independent feature switches. Do not publish or migrate live workspaces as part of development.

## Disposable browser regression checks

Run against isolated synthetic data only. Use separate editor and learner sessions at desktop and phone widths. Dismiss starter onboarding first.

1. Open Databases in an empty workspace. Expect an empty state, then create a database as an editor and refresh both sessions. Verify the title and row count. An unavailable API should show Retry.
2. Leave 3D disabled and visit Models directly. Expect a disabled message, a retry control and no upload action. Enable it only on a test team and confirm viewers still cannot upload.
3. Create a restricted collection, assign a read role to the learner and save a note. Reopen it, modify the text and save. Compare revision 1 with revision 2. Load the earlier text into the draft and save. Verify revision 3 and continued access to revision 2. Revoke the learner role and verify a fresh request for revision 1 is denied.
4. Upload an image containing a synthetic code. Verify a viewer cannot start indexing, then index as an editor and search for the code as the viewer. Check that an unrelated workspace cannot retrieve it.
5. With two distinct MCP clients, subscribe one to knowledge changes, save with the other, then read the updated note. Pause the subscriber and verify the stream closes and new reads fail.
