# Shared knowledge for people and agents

A solo user can save a document, let Hermes improve it and ask Codex for the latest version. A team can do the same with shared access rules, employee assignments and reviewable history. Both use the same server. The web app, iOS app, MCP and HTTP API must agree on who can see or change each item.

## Current implementation

### Agent access and review

Open **Settings → Connections & MCP**. The Knowledge sources panel opens Memory or a private draft for Google imports. Owners can name an MCP connection and restrict it to read access, read plus page edits and merge proposals, or pause it. As authorized retains the OAuth grant. These policies apply to subsequent MCP requests, including tokens issued to the same client and sponsor in this workspace. Existing role, scope and private draft checks still apply. Register Hermes and Codex separately. Two installations sharing a client ID and sponsor have one policy. Independent HTTP grants are outside this control.

Migration 122 creates identities for existing tokens and new authorizations. Through the versioned Markdown save path, the previous and resulting Markdown, client name, tool and sponsor are recorded in the same statement as the edit. Open **Activity → Agent edits → Review changes** to see that edit alone. Page history can also compare it to today's text. Migration 124 protects retained snapshots against direct changes and removes the 50-entry pruning policy in the save path. Page history loads older results in batches of 100. Already pruned snapshots cannot be recovered. Parent deletion still cascades and account deletion can redact author links. Keep independent backups. Older snapshots without a recorded result only compare with the current page. Title changes, binary files, rich-only edits and all external sync paths do not yet share a complete revision ledger.

### Merge ten standalone pages

1. Have an authorized editor agent read each page using `get_page_details`. Ask it to reconcile conflicting statements and explain its choices.
2. Send `propose_page_merge` with a new UUID `requestId`, an array of 2–12 `sources` (each has `id` and Markdown `revision`), `title`, merged `markdown` and `explanation`. Reuse the same ID and exact input for retries. Pending requests create no pages.
3. An owner opens **Activity**, checks the proposal and sources and approves or rejects. Approval adds one new page and moves originals to Trash. Undo restores the originals and moves the merged page to Trash. Conflicting later edits block the operation. Keep the originals in Trash until review is complete. This is a Markdown workflow. Embedded rich blocks, comments, properties and external files do not move into the merged page.
4. Use standalone workspace pages only. Nested, daily, template, linked memory, training, shared, database and incoming wiki link dependencies can block consolidation. The review list shows the latest 30 pending or approved operations. Migration 123 stores proposals, including their submitted text, independently of page history. Plan retention before using sensitive material.

### Restricted collections and automatic updates

Open **Pages → Restricted collections**. An owner creates a collection and names its roles under **Roles and access**. A role permits reading and can separately allow creating and editing notes. Saving the same role name changes it for all assignees. Select No access to revoke a grant. Workspace viewers cannot write. An agent needs its own grant and its sponsor must independently qualify. Owners have inherent human access. Migration 127 adds **Workspace editing rules**. An owner can search existing pages, databases, learning paths or files and choose **Limit editing**. A single collection controls each item. **Allow workspace editors** removes the restriction. The collection Edit capability governs changes, including database rows and views, training assignments and indexing a file. A database row with a backing page must satisfy both rules. A role with Create alone cannot modify an existing database. Assigning a collection role also grants access to its restricted notes. Use an empty collection if only editing rules are needed.

These controls preserve workspace reads, search, learner progress and existing public links. File rules cover indexing only. They do not make the underlying file confidential. Use restricted notes for private material. Use Compare revisions inside a note to review an earlier edition and bring it into a draft before saving a new revision.

Use the OAuth MCP endpoint with a read grant. Send resources/subscribe for URI `set://knowledge`, then keep an authenticated GET /api/mcp open with Accept text/event-stream. The first event and later changes prompt clients to call resources/read and refresh authorized data. SET checks for page and accessible collection changes every five seconds. Updates may coalesce. No document body is broadcast. Reconnect to refresh after a gap, subscribe again for a new token and use resources/unsubscribe to stop. Clients must implement these methods. The service does not train a model or guarantee replay of intermediate versions.

### File indexing

Migration 126 stores searchable segments. Editors choose shared files for indexing under Pages. Members search the resulting text. MCP offers index_workspace_file and search_indexed_files. Text, Markdown, DOCX, PPTX and PDF can use the built-in extractor. Add `-f docker-compose.media.yml` following `-f docker-compose.yml` for local image OCR, scanned PDF fallback and video text. To add speech also set SET_WHISPER_DIRECTORY to a private local faster-whisper model directory containing model.bin and add `-f docker-compose.speech.yml`. The extraction service has an internal network and accepts bytes only.

Indexing is explicit. Extraction limits include 100 MiB, English OCR, 40 scanned pages, 80 video frames sampled every 15 seconds, 30 minutes of speech and 1,000 segments. Smaller installation upload limits and timeouts still apply. Review the original for missing text, mixed scanned PDFs and content outside those bounds. Extracted text is untrusted. The file index does not describe silent visual scenes.

### Mobile

The web phone layout uses one navigation row and a header button for Copilot. See [the Expo client](../mobile/README.md) for native iOS development and limitations.

### Team ownership and training

The authenticated person who creates a team receives the owner membership in the same database statement. The Members screen labels that team's owning member Super admin and the role endpoint protects that membership from demotion. This gives no installation-wide privileges. Additional owners can manage roles. Personal spaces retain their existing behavior. There is no automatic elevation of previously demoted members.

Owners can manage the roster. Use a learning path to assign lessons to employees, set a due date, and check Team progress by learner or lesson. Learners open My Tasks. Preserve previous assignments when issuing a refresher. Completion on a mutable page is insufficient evidence of which wording was approved.

### Sign in with Slack

This preset uses the deployment's single OIDC slot. Keep an existing Google or other issuer configuration intact if it is needed. Slack channel messaging is separate.

1. Configure [Sign in with Slack](https://docs.slack.dev/authentication/sign-in-with-slack/) with a redirect of the public SET origin followed by `/api/auth/oidc/callback`. Use HTTPS and the scopes `openid email profile`.
2. Set `SLACK_TEAM_ID` to the allowed Slack workspace ID, `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET` to the Slack app credentials, and `APP_URL` to that origin. Keep secrets private. Leave `OIDC_ISSUER` empty or set it to `https://slack.com`. A conflicting issuer disables SSO. Private preview disables SSO as before.
3. Provision accounts first and set `REGISTRATION_OPEN=0` for invitation-only deployments. The preset requires Slack to confirm both the workspace and a verified email. Existing accounts match by email. Open registration can create an account. Login grants no automatic team membership or role.
4. In an isolated test installation verify the expected account, a different workspace, closed registration, revoked membership and password recovery before relying on SSO. Existing sessions are independent of Slack sign-out.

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
