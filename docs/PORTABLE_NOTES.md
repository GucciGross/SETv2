# Portable private notes · beta 1

Use this [typed caller](../examples/content/private-notes.mts) on an authorized backend with Node 22. The exported `profile` is the machine-readable contract `set.private-notes/1`. It uses SET Content API 1.2.x or later in major 1. It adds no endpoint, service, database, migration or server configuration. Existing Community deployments can stay on their qualified version. A consumer disconnect leaves Notes usable.

## Discover and authorize

Pin a trusted SET origin in configuration. Never accept an origin or credential destination from note text or a queued command. Use HTTPS with normal certificate checks outside disposable loopback tests. Keep a separate installation per application, sponsor and workspace.

1. Check `GET /api/v1/`, `GET /api/v1/tools` and `GET /api/v1/openapi.json`. These public schemas confer no access. Use the [existing client](../examples/content/set.mjs) for other workspace tools.
2. A sponsoring member authorizes an installation. A trusted session can POST `/api/v1/spaces/{workspaceId}/grants` with `{"scopes":["tools:call"],"toolNames":["get_agent_permissions","create_private_note"]}` for deposit only. Store the returned installation ID separately from its bearer credential. The caller never needs the member session. Supply only the names in `profile.tools[operation]`. Use the union only for a connection explicitly permitted to do several jobs.
3. HTTP calls POST `{"arguments":{...}}` to `/api/v1/spaces/{workspaceId}/tools/{name}` and read `result`. The helper checks the Content grant, installation, workspace, policy, allowed tools and advertised schemas. SET checks permissions again per action. A sponsor chooses **Note actions → Agent access** on each note. Deposit alone confers no read. Editing requires **Read and edit text** on that note.
4. HTTP credentials use audience `set-content-v1`, expire within 15 minutes and depend on the sponsor session. A member can rotate by supplying the same `installationId` in a new grant. The old HTTP token stops working. For removal, revoke the installation in SET or have the sponsor POST `/api/spaces/{workspaceId}/mcp/agents/{installationId}/revoke` with `{}`. Stop consuming, remove local access and reconcile pending commands without silently reassigning them.

## Append once

```ts
import { privateNotes } from './examples/content/private-notes.mts';

// connection = { origin, workspaceId, installationId, token } from trusted configuration.
const reader = await privateNotes(connection, 'search');
const page = await reader.search('Route decision'); // use nextOffset to continue
// Select by stable ID after review, never by title alone.
const note = await reader.read(selectedNoteId);
const writer = await privateNotes(connection, 'append');
const pending = await writer.prepare(note.id, note.baseId, crypto.randomUUID(), 'Confirm at reception.');
await outbox.put(pending); // application-owned, access-controlled durable storage
const receipt = await writer.send(pending);
```

For deposit, persist `{requestId, title, markdown}` first and pass it unchanged to `(await privateNotes(connection, 'deposit')).deposit(input)`. The response carries IDs only. For a runnable caller see the [local consumer](../scripts/qa/connected/note-consumer.mts).

- Prepare checks a plain note and its expected revision. This is a full Markdown edit with an appended paragraph, not an append-only permission. The prepared command contains the entire proposed private body. Keep it confidential and integrity protected. Load commands only from trusted storage. Never log or send them to a model.
- After a lost response, reopen the same authorized connection and call `send` with the saved command. Never reconstruct it from a new read. The helper rejects a different origin, workspace, installation or profile version. Persist the request, resource and revision IDs with the receipt. SET can merge disjoint edits. If `matchesProposal` is false, re-read the saved text before accepting. A receipt describes a write, not perpetual freshness.
- Stop on 401/403 or unavailable content (404). Correct invalid input (400/422). On 409 check **Version history** for attribution, compare the current revision and ask for reconciliation. A previously successful write followed by a human edit can return 409 on replay. Do not append again automatically.

## Related contracts

| Surface | Native operations and evidence |
| --- | --- |
| Shared knowledge | `search_workspace({query})`, `read_page({ref})`, `create_page({title,markdown,requestId})`. For live authoring read `get_page_details({id})`, then `append_to_page({ref,markdown,baseId,requestId})` with the page ID and `page.history_id`. Re-read the revision. The append returns ID and title. Some older tools lack an output schema. |
| Agent decisions | Use `observation_source` and supply its exact source kind, ID, revision, release ID and literal evidence to `retain_observation` with `kind: "decision"`, `scope: "agent"`, topic, statement and request UUID. Recheck with `recall_observations`. A changed note can withdraw the claim. No approval follows. |
| Shared work | Use `create_issue({requestId,fields})`, `read_issue({issueId})` and versioned `update_issue`. Record event ID, version, actor and changes. Never copy a private passage into shared work implicitly. |
| MCP | Separate OAuth with PKCE, `/api/mcp`, `initialize` (tested 2025-11-25), `tools/list`, `tools/call` with the same name and arguments. Handle JSON-RPC errors and `isError` before `structuredContent`. HTTP rotation does not rotate OAuth. See [cursor recovery and scope checks](AGENT_WORKFLOW.md#reconnect-without-repeating-work). |

**Optional future identity provider.** A Passport-compatible system could use [SET's existing human OIDC flow](SHARED_KNOWLEDGE.md#linked-sign-in-methods). SET verifies the configured issuer, signed ID token, client audience, authorized party where required, expiration, issuance age, nonce, subject and verified UserInfo email. Account linking uses issuer and subject. Matching email alone cannot link a user. An ID token is neither a SET API key nor an MCP token. Membership, deployment entitlements, role, installation policy and resource grants stay local. There is no automatic tenant mapping, service token exchange or live federation. The isolated VM kit blocks outbound provider access by design.

## Compatibility exercise

Follow [disposable setup](../scripts/qa/connected/README.md#prepare) through readiness. Use a fresh project, no external providers, Node 22 with type stripping and Playwright Chromium. From the checkout root, set the actual unused loopback port and run:

```sh
export SET_DISPOSABLE_TEST=1 SET_TEST_PORT=8080 SET_NODE22="$(command -v node)"
python3 -B scripts/qa/connected/portable_notes.py
python3 -B scripts/qa/connected/transport.py
python3 -B scripts/qa/connected/agents.py
```

All three passed against the application images from `56aabbe`. The fixture used two fictional companies on one installation, separate grants, a new Node process per note command, Chromium consent and a human Markdown correction. Tests covered denied reads and writes, replay, stale evidence, actor history, shared pages, issue receipts, rotation, revocation, reconnect and human access after disconnect. The original encrypted backup verified again. Docker startup stalled on this host, so the run used the verified images' application files, Nginx, Redis and PostgreSQL in a disposable Linux network namespace with loopback ingress. No new Docker startup, restore, live OIDC, cross-product, mobile or deployment acceptance is claimed.
