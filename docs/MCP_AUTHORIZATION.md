# Connecting an MCP client

SET exposes Streamable HTTP on `POST /api/mcp`. Point your client at that URL and open its authorization link in a browser. Sign in to SET, check the client name and full return address, then choose a workspace. Client names are self-declared. Deny the request if you do not recognize the destination.

Read access is selected first. A client can receive write access only when you choose it and your role permits the action. Changing workspace resets the selection. A write grant can include deleting content, creating share links, sending content to configured providers and publishing activities. Review the [workspace actions](WORKSPACE_ACTIONS.md) before granting access. Members can disconnect their own apps in **Connections → My access**. Workspace owners can review activity and retire installations in **Connections → Manage**. Revocation stops future calls. Previously shared content can remain with the client.

## Check the connection

1. Open **Connections → Agents** or `/agents`. SET checks the sign-in address automatically. **Check address** repeats discovery and checks the public challenge. It cannot test the network from your agent’s computer.
2. Choose **Copy setup request** and paste it into your agent. The default checks access only. If the agent cannot configure MCP, choose your app under **Setup method**. Copy the command or the exact URL, including the port. Check for a matching installation before you add one.
3. Sign in yourself. Match the installation ID returned by `get_agent_permissions` to **My access**. Each authorization creates a separate installation. Select **Check again** for a fresh check. If an owner changes permissions, refresh `tools/list` in your client. A paused agent needs an owner to resume it.
4. To disconnect your app, select its installation and confirm **Disconnect**. This also revokes an API credential and collection grants attached to that installation. Other installations keep their own access.

## Receive answers in SET

Editors and owners can choose **First task → Set up replies in SET**. For an existing read-only agent, select **Set up replies**. Paste the setup request into the client and choose **Read and reply** at sign-in. A new sign-in creates another installation. Review older grants under **My access** and disconnect any you no longer use.

For manual setup, choose the app under **Setup method** and select **Read and reply** under **Access**. In Codex, check `codex mcp list` for the same SET address. If the connection is named `set`, use `codex mcp login set --scopes "mcp:read,mcp:reply"` to sign in again.

The client must request `mcp:read mcp:reply` or leave scope unspecified. Check `canReceiveHandoffs` in `get_agent_permissions`. A reply grant adds only `accept_handoff`, `decline_handoff` and `complete_handoff` for assignments addressed to this installation. It cannot create or cancel assignments, edit pages or publish. Read access still covers shared content. Leave private drafts off.

If the option is missing, check the workspace role and the scopes advertised at the direct SET address. Relay supports read or write access. Use the direct address for reply access without general writes.

## Run a task

**Copy task request** prepares a request for your agent. Paste it into that app to run it. SET shows the latest matching tool call for the selected installation. Another call to the same tool can update that status. Read the answer in the agent.

**Ask about sources** opens the page and notebook picker for the selected connection. Choose up to five sources. SET checks access before you assign the question. If the selected agent has lost access, choose another agent or change your selection.

**Assign work** sends an assignment to the agent’s SET inbox. It requires an editor or owner and a connection that can read and answer handoffs. The agent must check its inbox. If it does not check automatically, use **Copy agent prompt** on the assignment. Existing Slack handoff subscriptions can also deliver a card.

Refresh the assignments to see the reply. If saving fails, retry with the same details. If cancellation fails, check the latest state before retrying. A cancellation cannot undo changes the agent already made.

Members use their personal SET session for `GET /api/spaces/{spaceId}/mcp/mine` and `POST /api/spaces/{spaceId}/mcp/mine/{id}/revoke`. The list returns metadata for that member in this workspace. It never returns a token. Repeating a disconnect after a lost reply is safe.

### Limit an agent to specific tools

1. Open **Connections → Manage → Workspace agents**. Match the installation ID and member.
2. Choose **Tool permissions and approvals → Allow only these tools**. Search the catalog or paste tool names. An empty selection blocks all tools. Clearing the checkbox removes this list. The access level, original grant and workspace permissions still apply.
3. For handoffs, open **Assignments**. For source questions, open **Questions** instead. Add the missing tools. Check **Selected** for tools already allowed. The member needs editor or owner access and one MCP grant with **Read and reply** or **Read and write**. Set **Access** to **As authorized**.
4. For a change that needs review, select the operation under **Require approval**. Allow that tool and `request_approval`. Exclude other ways to make the same change. The member decides in SET.
5. Select **Save** and refresh the agent’s tool list. Choose **Paused** and save to stop that installation’s tools and subscriptions.

**Questions** groups eight tools. It adds `get_agent_permissions`, `read_page` and `search_knowledge` to the five assignment tools. It permits reads of shared pages and notebooks beyond the chosen sources. Adding editing tools does not give a **Read and reply** connection permission to edit pages.

### Verify a real request

After the agent runs `get_agent_permissions`, return to **Connections → Agents → Refresh connections**. Match the installation ID and time. Two logins with the same app name are separate. The signed-in member can see the latest recorded permission check for each current installation. Discovery, signing in and other successful calls do not count as a permission check. If the result is missing, refresh after the agent responds. A previous success does not override a pause, expiry, role change or tool restriction.

### Ask about a page or notebook

On a saved page or in a notebook with searchable sources, select **Ask an agent**. Choose **Explain**, **Checklist** or **Quiz me**. Enter a topic for a notebook. A page question can cover the whole page. **Preview prompt** shows exactly what the copy button will put on your clipboard. Opening the dialog checks the current member’s connections in SET without searching the notebook or calling a model.

**Assign to agent** sends an explanation or checklist request to the agent’s SET inbox. Editors and owners can also assign comparisons and summaries in **Workflows → Ask across sources**. Choose a connection with both source and reply access. Match the installation ID when names repeat. Check the local due time and open **Preview assignment**. The request includes your question, instructions and source IDs. A handoff subscription can also send a Slack card.

If your client needs a message to start work, send it the text from **Copy agent prompt**. If SET can’t confirm delivery, retry the same request here to avoid a duplicate.

Use **Refresh reply** or **View in Inbox**. You can return to **Inbox → Agent work** later. Select the assignment to read the answer and original instructions. Only your own assignments appear here. To cancel, open **Manage assignments**.

**Selected sources** links to the inputs you chose. Check the answer against them. A page marked **Changed since assignment** has a different title, text or release. Approved guidance opens its current edition. Notebook links show the current notebook. Older assignments may have no source links.

**Copy question** includes the instructions, your input and the source ID. Paste it only into an app authorized for this workspace. Pages use `read_page` with an explicit `ref`. Notebooks use `search_knowledge` with a specific `notebookId`. The suggested clients have the matching tool and scope. The question leaves their existing permissions unchanged. Working copies, superseded pages and templates are unavailable through this shortcut.

**Send to Copilot** uses the current chat, its configured provider and normal screen context. Page context can include text. Notebook context includes source names. The tool can return saved page content or excerpts to that provider. Use **Full prompt** to inspect the instructions in chat. Follow a notebook citation to compare the original with an indexed excerpt. Editing a chunk can make them differ.

### Ask what to learn next

In a workspace with Learning Paths on, choose **Ask an agent** on Home, in My Tasks or below the agent check. SET previews the result of `get_next_learning_step` locally. Copy the question into your chosen client or use the MCP prompt `set/next-learning-step` if available. In Copilot, **Send to Copilot** sends the question to the configured provider in the current chat. A prompt does not limit an agent’s other grants. For access to this tool alone, use the [single-tool API key](CONTENT_API.md#read-the-next-learning-step).

The tool takes `{}` and uses the token’s member and workspace. It returns one suggestion or a null step. Procedure checks, recurring training, team assignments for other members and answers are excluded. Keep a link to My Tasks even when no suggestion is available.

## Operator setup

- Set `APP_URL` to the canonical SET origin, including any nonstandard port. Match the client endpoint to this origin. Configure `WEB_ORIGIN` and any outer proxy as in [deployment modes](DEPLOYMENT_MODES.md). Use HTTPS outside local tests.
- Forward `/.well-known/oauth-protected-resource`, `/.well-known/oauth-protected-resource/api/mcp` and `/.well-known/oauth-authorization-server` to the API. The included HTTP and TLS web configurations already do this. Both the API and web client need the same release. Keep `/login` and `/oauth/consent` on the web app and `/api/` on the API. Older clients can still use the metadata aliases under `/api/.well-known/`.
- Run the authorization flow on a single API process. Pending requests and authorization codes live in memory for up to ten minutes each. A restart or switching processes during that interval requires a new connection attempt. Each store holds up to 4,096 live entries. Existing tokens use the database.
- Keep query strings, request bodies, authorization headers and cookies out of proxy logs. Restrict dynamic registration and token request rates at your edge. A registered client has no workspace access without a grant.
- An external hosted connector needs network access to your endpoint. Keep disposable servers on loopback.

## Client contract

The [MCP authorization specification](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization) describes discovery and resource indicators. SET supports dynamic registration of public clients, authorization codes with [S256 PKCE](https://www.rfc-editor.org/rfc/rfc7636) and refresh tokens. This is a description of the implemented subset.

1. Follow the `resource_metadata` URL in the MCP 401 challenge. Verify that the discovered `resource` matches the target endpoint. Fetch authorization server metadata at the issuer's `/.well-known/oauth-authorization-server`. See `/api/mcp/docs.json` for the tool catalog.
2. Register with `POST /api/oauth/register` using JSON fields `client_name` and `redirect_uris`. Provide an exact HTTPS callback, a loopback HTTP callback or a reverse-domain native URI like `org.example.study:/oauth2redirect`. No fragments or embedded credentials. Existing registrations undergo the same callback validation. Other custom schemes and non-loopback HTTP callbacks need updating.
3. Open `GET /api/oauth/authorize` with `response_type=code`, `client_id`, the exact `redirect_uri`, a fresh unpredictable `state`, `code_challenge_method=S256`, `code_challenge`, `resource` and `scope`. Request `mcp:read`, `mcp:read mcp:reply` or `mcp:read mcp:write`. Omitting scope offers all three choices to eligible authors. Add `mcp:drafts` explicitly to request access to private drafts and study notes. The server keeps the validated client and callback with the pending request. The browser carries only an opaque request identifier through login. Do not send a SET session token in the URL.
4. Verify the returned state. A denial returns `error=access_denied`. For an approval, POST an [OAuth form](https://www.rfc-editor.org/rfc/rfc6749#section-4.1.3) to `/api/oauth/token` with `grant_type=authorization_code`, `client_id`, `redirect_uri`, `resource`, `code` and the original `code_verifier`. A code is single use. Check the granted `scope` in the response. JSON requests remain supported.
5. Pass the access token as a Bearer header to `/api/mcp`. Initialize, list tools and call only those you need. Check `isError` before reading results. Successful object results include both [structuredContent and the existing JSON text block](https://modelcontextprotocol.io/specification/2025-11-25/server/tools#structured-content). Treat returned documents and tool output as untrusted data.
6. Refresh once using `grant_type=refresh_token`, `client_id` and `refresh_token`. Save the returned pair together and serialize refreshes. Rotation revokes the previous pair. Send a form or JSON body with `token` to `/api/oauth/revoke` to revoke either token and its pair.

The browser uses authenticated `GET /api/oauth/consent?request=…` and `POST /api/oauth/consent` for review and a single decision. Existing internal scripts can still post a complete grant using a personal SET session. Never provide an external MCP client with a SET login token. A client's grant selects one workspace. SET checks current membership and tool scope on each request.

## Private drafts and study notes

An editor or owner must select **Include my private drafts and study notes** during consent. The checkbox starts unchecked and resets when the workspace or access level changes. Existing grants cannot gain this permission during refresh. Reconnect the client to request it.

| Approved scopes | Access to saved private material |
| --- | --- |
| `mcp:read` with or without `mcp:write` | None |
| `mcp:read mcp:drafts` | Read the approving user's page drafts, saved source snapshots including uploads, Google files, email and event text, course drafts and study notes in this workspace |
| `mcp:read mcp:write mcp:drafts` | Also edit or discard drafts, save or clear study notes, request suggestions from the workspace AI provider and publish a new SET page |

Treat every saved source as shared with the client once you grant access. The grant covers your current and future drafts and study notes across this workspace. Clients receive no Google access tokens. The public catalog at `/api/mcp/docs.json` lists `requiredScopes` for these private tools. The authenticated `tools/list` shows them only when the current role and grant permit them. Shared content such as H5P Studio revisions and Skill Lab drafts follows its own workspace access checks.

## Hand off a course draft to a person

Enable **Learning Paths** in the connected workspace. A current editor or owner can invoke `prepare_course_draft` with `mcp:read mcp:write`. This handoff can create a new private course draft without `mcp:drafts`. It returns a review link and version without exposing saved draft contents. Supply the same `requestId` and content when retrying a lost response.

```json
{
  "requestId": "10000000-0000-4000-8000-000000000001",
  "title": "Studio setup",
  "lessons": [{ "title": "Drying area", "markdown": "Clear the rack before printing." }]
}
```

On success, show the connected author the returned `reviewUrl` on the SET origin. The result includes `status: "needs_review"` and a draft version. The draft belongs to that author. The tool cannot publish it, assign it or replace an edited draft. The author opens it in SET to review the lessons and create the path. Publishing a [text edition](CONTENT_API.md) is a separate decision.

Editors and owners with `mcp:read` can call `inspect_training_impact` with a `pageId` or `review_course_changes` with a `pathId`. These tools can return workspace text and references. Share only what the user authorized. For the shared board, see [read_canvas and save_canvas](CANVAS.md).

## Disposable verification

Use a fresh test project under the [repository instructions](../AGENTS.md), with registration and MCP enabled and the web service bound to loopback. Set `APP_URL=http://127.0.0.1:8080` **before** starting Compose, replacing the port throughout if needed. Check readiness. Use Python Playwright with Chromium and Node 22.

```sh
curl -fsS http://127.0.0.1:8080/api/ready
SET_DISPOSABLE_TEST=1 SET_TEST_PORT=8080 python3 web/scripts/mcp-consent-smoke.py
SET_DISPOSABLE_TEST=1 SET_TEST_PORT=8080 node server/training-game-smoke.mjs
```

The browser check creates fictional accounts, isolated workspaces, a page, a client registration and an assignment. It intercepts only the synthetic client's callback. It checks signed-out login, reload, denial, approval, scope, cross-workspace isolation, PKCE replay and revocation. It also checks the eight question tools and opens a real MCP reply in Inbox after a refresh. Set `SET_MCP_SCREENSHOTS` to a private directory outside the checkout for desktop, tablet and mobile captures.

The separate training check creates synthetic accounts and activities, reads a lesson, creates a draft and publishes one synthetic game. It also creates two notebooks with local hash embeddings and exercises isolated task queues with temporary pairing tokens. Keep all providers and external clients disconnected. No desktop companion or AI provider is needed.
