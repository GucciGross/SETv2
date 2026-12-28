# Connecting an MCP client

For several agents in one workspace, [connect each separately and hand off work](COMPANY_KNOWLEDGE.md#hand-off-follow-up-work). See [company knowledge actions](WORKSPACE_ACTIONS.md#company-knowledge-actions) for setup, voice memos, tags and SOP review.

For a background agent that runs on your SET server, [connect the SET agent](#automatic-pickup). To run work in a separate app, open **Connections → Agents → Connect an MCP app**. Choose where you want the answer.

| Goal | First task | Choose at sign-in |
| --- | --- | --- |
| Test without a content request | **Check access only** | **Read only** |
| Get a short task list in the agent | **Prioritize my tasks** | **Read only** |
| Get replies in SET | **Set up replies in SET** | **Read and reply** |

Both levels let the agent read other permitted shared content. Neither allows page edits. Replies require a direct SET connection and an editor or owner account. Leave private drafts off.

## Check the connection

1. Check for a matching installation before you add one. Select **Copy setup request** and paste it into the agent. For manual setup, select your app under **Setup method**. Use the exact address and port.
2. Sign in yourself. Check the app, full return address and workspace. Apps supply their own names. Deny an unfamiliar destination. SET defaults to **Read only** and resets your choice when you change workspaces.
3. Check the access level. Broader **Read and write** access can allow deletion, share links, requests to providers and publication. Review [workspace actions](WORKSPACE_ACTIONS.md) before you grant it.
4. Match the installation ID from `get_agent_permissions` to **Connections → My access**. Look for **Permission check passed**. Use **Check again** for a fresh check.

**Check address** verifies sign-in from this browser. If it fails, choose **Try again**. Open **Server details** for the route or configuration to check. A remote agent needs its own network access. For manual setup outside a workspace, open `/agents` or point a Streamable HTTP client at `POST /api/mcp`.

### Tell connections apart

When two apps share a name, match the installation ID first. Under **Connections → Agents** or **My access**, choose **Portrait** for that installation. Pick a look, enter a name and select **Save portrait**. To follow your personal bot again, check **Match my bot** and save.

The portrait and nickname are private to you. Search the nickname in **Inbox → Agent work**. The app keeps its original name, permissions and pickup settings. If another device changed the portrait, **Load latest** replaces your unsaved edits.

## Receive answers in SET

If your agent already has reply access, [use the existing connection](#automatic-pickup). If it has read access only, select **Set up replies** when available. To add a separate connection, select **Connect another agent**, then **Connect an MCP app** if offered. Set **First task** to **Set up replies in SET**.

At sign-in, choose **Read and reply**. For background tasks, check **Run in SET** and select **Approve access**. Open the assignment link from the app or choose **Inbox → Assign to agent**. Look for **Runs in SET** and try **Find passages** with a phrase from a saved page.

SET runs these tasks on the server. The connected app can read its assignments, even when SET answers them. This choice leaves custom AI replies off. Each sign-in creates another installation. Review older grants in **My access**.

For manual setup, choose the app under **Setup method** and select **Access → Read and reply**. In Codex, use `codex mcp list` to check the SET address. For an existing connection named `set`, run `codex mcp login set --scopes "mcp:read,mcp:reply"`.

If you have no active SET queue for a task, look for **Run with** in **Task brief**, **Watch this search** or a page or notebook’s **Search** and **Watch** tabs. Choose a connected app by name and installation ID. Only apps with the required tools and reply access appear. Select **Run in SET**, then confirm the task. The app can read assignments and replies. Choose **New SET agent** to keep them separate.

You can also ask a connected app for **Background replies**. Use `pickupSetupUrl` from `get_agent_permissions` when available. Check the workspace and installation, then choose **Run in SET**. This keeps custom AI replies off. Switching from a desktop listener leaves queued work for manual pickup. Work in progress can finish.

For eligible direct connections, `get_agent_permissions` returns `assignmentUrl`. It opens a blank form for that installation, even if two apps have the same name. Sign in with the account you used to connect it. If access changed, choose another agent.

With **Run in SET**, the app can offer a specific task. Look in `get_agent_permissions` under `runInSet.tasks`. Each entry has an `id`, a `title` and a `watchable` flag. A passage search also lists its `searchIn` scope. Use the supplied `reviewUrl` when available. Keep it in the signed-in member’s private session. Relay omits local links.

When a member already watches task priorities, a task brief or the next lesson on this installation, the matching entry includes `watching: true`. Offer **Open latest reply** with `latestReplyUrl` if present. Reading permissions leaves the notification unread. Search watches depend on the selected keywords and sources, so this shortcut skips them.

The review link opens a task without instructions, keywords or permission to send. Enter any search terms in SET. Select **Watch for changes** if you want updates, then select the task. If it’s unavailable, use **All tasks for this agent** or refresh the connection.

The client can request `mcp:read mcp:reply` or omit the scope. Check the actual grant and `canReceiveHandoffs` in `get_agent_permissions`. A reply grant adds only `accept_handoff`, `decline_handoff` and `complete_handoff` for this installation. It cannot create or cancel assignments.

If the option is missing, check the workspace role and the scopes at the direct SET address. Relay supports read or write access. Use the direct address for replies without general writes.

## Automatic pickup

In **Quick guide**, choose **Use the SET agent** for background replies. **Connect an MCP app** opens your client setup. **Set up an API key** opens the Content API. The guide shows only the options available to your workspace role.

Editors and owners with MCP access can get replies while the browser is closed. The SET server must stay online. If you host SET on your laptop, keep that computer awake.

1. Press Ctrl+K (⌘K on Mac) and choose **SET agent**. You can also open **Home → Assign to agent**.
2. Under **First task**, choose **Prioritize my tasks**. To check the current results before connecting, select **Preview results**. For **Find passages**, type your keywords and press Enter to preview. A preview creates no assignment or connection.
3. Choose **Connect and run** for a single reply. For updates, select **Send Inbox updates when the result changes**, then **Connect and watch**. Select **Pin watch to Home** before connecting if you want the latest reply on Home.
4. SET opens the assignment. To return later, open **Inbox → Agent work**.

You can also leave **First task** blank and choose **Connect SET agent**. Start an assignment whenever you’re ready. For example, **Find pages** lists up to five top-level pages without reading their contents.

To start on a saved page or in a notebook, choose **Ask an agent**. For several sources, use **Inbox → Workflows → Ask across sources**. Choose **Search text**, enter keywords and select **Connect and find**. For updates on those keywords, select **Watch matches → Connect and watch**. To follow all edits to the selection, use **Watch → Connect and watch**. The connection can read and reply in the workspace. **Connect only** leaves the first task blank.

For a specific topic, enter keywords and choose **Find passages**. SET searches current pages and ready notebook sources. It returns up to five results, one per page or source. Use **Read in context** for the surrounding text. **Next** and **Previous** move between matches. For notebooks, the text comes from the indexed passage, which an editor may have changed. Open the source title to read the original. For a workspace search, **Refine search** lets you change the keywords and check the latest version.

The keywords stay in the assignment. SET runs this search locally even when you’ve enabled a model. The search field reflects the agent’s access. It requires `search_workspace` and at least one of `read_page` or `search_knowledge`.

**Prioritize my tasks**, **Prepare my tasks**, **Check access** and **Next lesson** also run without a model. **Next lesson** needs Learning Paths. Opening the suggestion does not complete it. Check **My Tasks** for procedure updates.

For an existing MCP installation, select it under **Connections → Agents**. Open **Automatic pickup** and choose **Run in SET**. The connection needs Read and reply access, permission checks and the five assignment tools. SET handles new assignments within those permissions. It cannot launch a closed desktop app. Clear **Run in SET** on an assignment to leave it for your own app.

### Run a waiting task

Open the assignment in **Inbox → Agent work**. For an unchanged built-in task, **Enable and run** turns on background replies and runs the original assignment. Check the app name and installation ID first. The app can read its assignments and replies. Its permissions stay the same and custom AI stays off.

If a desktop listener is offline, this replaces it. Other queued tasks need manual pickup. Work in progress can finish. If the listener reconnects first, refresh the assignment to see who picked it up. For custom text or selected sources, review **Automatic pickup** or use the existing prompt.

### Watch for changes

From workspace search or the command palette (Ctrl+K or ⌘K), choose **Watch this search**. Check the agent and scope. The preview lists up to five matches from saved pages and ready notebook sources. Commands and databases are excluded. Previewing runs a local search without a model and leaves your Inbox unchanged.

Select **Connect and watch** to use a new SET agent or **Watch search** for an existing connection. An active watch on the same connection, scope and exact keywords shows **Open latest reply** instead. A watch limited to selected sources stays separate.

For a connected agent with **Run in SET**, open **Assign to agent → Watch for changes**. Enter keywords and choose **Watch search**, or select **Watch priorities**, **Watch task brief** or **Watch next lesson**. You can close the tab after sending. SET starts the watch when it delivers the first reply. **Run once** keeps future updates off.

To follow an earlier result, open the reply in **Inbox → Agent work** and choose the corresponding watch action. You can watch a search with no matches. A search limited to selected pages or notebooks keeps that selection.

SET checks each watch about once a minute while the server is running. A change to the top five matches, top three priorities or next learning step adds an unread reply. **Watch task brief** also follows each suggested source. Open the update to see which reference changed. Open **Previous reply** to compare results. A match marked **Updated** comes from a changed passage or page. A new deadline or the next lesson in the same course can change a priority. Items can drop out of the list when others move up. Always check **My Tasks** for procedure updates.

In **H5P Studio**, choose **Watch changes** on recall cards made from a page or notebook. SET watches the page or the entire notebook. On a source update, **Cards to review** checks each linked activity against its own page, file or indexed passage. Only the member who opens the update gets these links. The agent gets no Studio access. Watching leaves drafts, published versions and assignments unchanged.

Open **Inbox → Agent work → Watching** for the last check time and a summary of the latest update. **Check now** runs an extra check. If nothing changed, the previous summary stays in place. Open a title to read the reply, or choose **Stop watching** to end updates and keep earlier replies.

In a watch update, choose **Watch history**. Each entry shows when the reply arrived and what changed. Use **Older replies** for earlier deliveries. Browsing the list leaves replies unread. Select an entry to open it.

Select **Pin watch to Home** when you start the watch, in **Watching** or in the latest reply. The pin follows the latest reply. Home and Watching show changes such as new matches or updated references without marking the reply read. **Unpin from Home** keeps the watch active. Stopping the watch removes the pin. Use **Save for later** to keep a specific reply.

For one connection, open **Connections → Agents → Manage watches**. Each agent can watch five requests. The count includes queued requests, even when you narrow the list with a search. Select **Assign to agent** for a blank request to that installation or **All agents** to remove the filter.

Checks run locally without a model or desktop listener. You cannot watch a custom AI request.

Watches survive server restarts. Pausing the agent, changing pickup settings or disconnecting stops them. If the agent loses required access, SET stops the affected watch when it checks. Open **Inbox → Agent work → Stopped watches** for the last reply from each stopped watch. Pick a reply to restart its watch. If the watch button is missing, choose **Review pickup and access**. Restore **Run in SET**, then return to the reply. Disconnected agents disappear from this list.

### Agent alerts on this device

Open **Inbox → Agent work → Watching → Device alerts**, or **Settings → Notifications**. Use a browser that supports push over HTTPS.

1. Select **Enable push** and allow notifications. This turns on mentions, comments and assignments. If the browser already has a subscription, use **Sync device** to associate it with your current account.
2. Under **Agent alerts**, choose **Watch updates** for changes only or **All replies** for replies, interruptions and changes. Select **Save alerts**.

Agent alerts start off for each workspace and browser. They use the browser’s push service. The notification hides task and reply text. Open it to see unread agent work. Opening the list leaves replies unread. If push delivery fails, check Inbox.

To keep other notifications, choose **Off** and save. **Disable push** removes this browser’s subscription across workspaces. Syncing a different account or replacing the subscription clears the previous agent alert choices.

### Check watches from an MCP app

For a summary, use the `runInSet.watchUpdates` call from `get_agent_permissions`. Verify the workspace and installation first. The call uses `get_agent_inbox` with `view: "watch_updates"` and that `installationId`. Omit `offset`. Use it on request. The SET server already checks the watches.

- `items` contains the latest delivery for each active watch this connection can still read. Each entry gives the task type, `deliveredAt`, and `checkedAt` when checked. `changes` describes the last update, even if a later check found nothing. The first reply has no change counts.
- For recent changes, use `runInSet.watchHistory`. It adds `includeHistory: true` to the same call. Each watch’s `history.updates` lists up to four changes since the latest start, newest first. Each entry contains `deliveredAt` and `changes`. If `history.more` is true, open **Watch history** in SET for earlier replies. The latest change may also appear in the summary.
- `latestReplyUrl` opens one reply. `manageWatchesUrl` opens **Watching** for that installation. Keep links private. Relay omits workspace links.
- An empty list means no visible watches on this connection. If `enabled` is false, check **Run in SET**. The lookup leaves replies unread and doesn’t claim work.

Search terms, assignment titles, source text, pins and read status stay out of this summary.

### Custom replies and source questions

1. Choose **Set up custom replies** if the workspace has no chat provider. Enter a model approved for the data you plan to send. **Test and save** sets the first chat model as the workspace default. Your provider may charge for the test.
2. Select **Continue to agent** if prompted. When connecting, select **Use … for custom replies**. For an existing connection, open **Automatic pickup**, select the provider and save.
3. Write a request or choose **Ask about sources**. Select up to five pages or notebooks. Give notebooks a search topic. Check the selection and due time, then assign.

SET sends the instructions and selected page text or matching notebook passages to the confirmed provider. Charges may apply. Notebook search uses the local text index. SET never uses a personal Copilot sign-in for these jobs. A provider change or loss of AI access pauses custom replies until the destination is available and confirmed. Built-in tasks still work if permitted.

Open **Source quotes** under a custom reply to compare it with the text. SET looks for each quote in the selected page or notebook passage. It skips missing or ambiguous matches. An exact quote can still be taken out of context. Use **Read in context** before relying on the answer. If the source changes, SET keeps the reply and marks the old quote unavailable.

The background agent can read and reply. It cannot change pages, run shell commands, approve actions, publish content or take assessments. Other agents cannot add work to this queue.

### Find an assignment

**Home → Agent work** shows the two most recent assignments. Open **Inbox → Agent work** to search by title, agent or portrait name. Search skips instructions and answers.

- **Unread** includes new replies, declines and interrupted runs. Opening the update marks that version as read on your other devices. To clear older alerts from the same watch, choose **Mark earlier updates as read**. The original reply and newer updates keep their read status. Saved replies stay saved.
- **Needs attention** shows interrupted, declined and overdue assignments. Read the reason before retrying.
- **Active** shows work still on schedule. **Save for later** keeps an assignment under **Saved** without changing the agent’s queue.

### Keep a reply

To save a copy while you’re away, check **Save reply as a private draft** before sending a passage search or custom request with **Run in SET**. SET saves just that reply in **Pages → My drafts**. Copies stay private until you publish them. They can outlast the original source. Empty searches and later watch updates don’t create drafts.

Open a completed reply in **Inbox → Agent work**. If you didn’t request a copy or the save failed, choose **Create private draft**. You can save the reply without running the agent again. **Open private draft** resumes the same copy on another device. If saving times out, use the same action again.

**Original reply** opens the assignment. **Assignment sources** links to the current pages or notebooks. These links stay out of the published page. Check the text for private details and verify any changed sources before **Review & share**.

Only the sender can make this copy. You need access to agent work and private drafts. Disconnecting the agent removes the links. Your saved text stays in **My drafts**.

### Stop or recover server pickup

- **Cancel assignment** blocks a late reply. This cannot recall material already sent to a model.
- **Turn off pickup** or a change of mode stops pending work and discards unfinished background replies. Re-enabling pickup only applies to new requests. Select **Run in SET** on an eligible older assignment to queue it separately.
- SET resumes queued work after a restart. If a model request was interrupted, allow up to three minutes for **Needs attention**. Check the reason and any usage charges before you choose **Retry in SET**. SET does not automatically repeat an uncertain model call.
- If a page changed or a source disappeared, review the current sources and send a new question. Disconnect an unused installation in **My access**.

### Desktop listener

Use this option only when the reply should come from your desktop client and its model.

1. In **Connections → Agents**, select a Read and reply installation. Open **Automatic pickup → Use a desktop app instead → Use desktop listener**.
2. On the computer where Codex CLI connects to SET, select **Download listener**. Use Node 22 and a trusted SET site. You can [review the script](../web/public/set-pickup.mjs) before running it.
3. Open a terminal in the download folder. Run the command SET shows. Leave the terminal open. The listener uses the existing Codex profile and MCP sign-in. It reads local server names from the CLI configuration to disable unrelated connections. Never paste a token into the command.
4. Wait for **Listening**. Choose **Assign work** or **Inbox → Assign to agent**. Try **Can you edit pages?** and check the reply in **Inbox → Agent work**.

For a different MCP server name, append `--server NAME` from `codex mcp list`. Append `--once` to check for one assignment and exit. The bundled listener uses the Codex CLI app-server interface. The test version was 0.167.1. For other clients, use the [MCP pickup protocol](../web/public/SET-AGENT.md#automatic-pickup).

### What the listener runs

- Only new assignments with **Use automatic pickup** checked enter the queue. Clear the checkbox for a manual handoff. To queue one older pending request, open it in **Inbox → Agent work** and choose **Queue for pickup**. Approvals and work from other agents stay out.
- The three unchanged shortcuts use SET tools without calling a model. **Can you edit pages?** checks access. **Prioritize my tasks** links to **My Tasks**. **Find pages** opens pages by title. Choose **Original reply** to see the text and URLs.
- For other requests, the listener sends your instructions and selected evidence to the model configured in Codex. Usage limits and fees may apply. The answer runs in a separate read-only thread with shell, web search and MCP tools disabled. Select sources for workspace questions.
- The listener can read and reply. It cannot grant access, publish, decide an approval or complete a learner’s assessment. Ordinary manual use of the same installation still has its existing permissions.

### Stop or recover the listener

**Waiting for listener** means SET has no recent check from that installation. Check the terminal and run the start command again if needed. The listener checks about every 12 seconds when idle. A lost connection can take about a minute to appear in SET.

To cancel one request, open it in **Inbox → Agent work** and choose **Cancel assignment**. Check the title and confirm. Look for **Cancelled**. If the status changed, review it before trying again. Cancelling blocks a later reply. It cannot recall data already sent to a model.

**Ctrl+C** stops the listener. Pending assignments remain queued. **Turn off pickup** returns pending work to manual pickup. Active work can finish. Turning it on again starts a fresh queue.

If pickup stops after acceptance, check **Inbox → Agent work** and the latest reply before retrying. Use **Resume in your agent** for interrupted work. A restart skips accepted work. For a changed page, review the current source and assign a new question.

## Run a task

- Under **Quick task**, select **Copy task request** and paste it into your agent. Read the answer there. SET shows the latest matching tool call for that installation. Another call to the same tool can update the status.
- Choose **Ask about sources** to select up to five pages or notebooks. SET checks the selected agent first. If access changes, choose another agent or revise your selection.
- **Home → Assign to agent** opens a draft. Select **Can you edit pages?** for a first request if the agent can check its permissions. Review the agent, instructions and due time before sending. You can also start from **Inbox → Agent work** or **Quick guide**. For manual pickup, select **Copy agent prompt** and paste it into the agent. Existing Slack subscriptions can also deliver a card.

Open one of your two latest requests in **Home → Agent work**. Select **Copy reply** to copy the answer as plain text.

To preview one direct assignment, choose **Quick task → Find my next assignment**. The agent sees its own work in progress first, then the nearest deadline. The lookup never accepts work. The [agent guide](../web/public/SET-AGENT.md#run-the-requested-task) covers the MCP calls.

Open **Inbox → Agent work** to read the reply. If a save fails, retry with the same details. If cancellation fails, check the latest state before you retry. Cancellation cannot undo earlier changes.

### Change or revoke access

After a permission change, refresh `tools/list` in the client. Only an owner can resume a paused agent. Owners can review activity and retire installations under **Connections → Manage**.

To revoke your own connection, open **Connections → My access**, select the installation and confirm **Disconnect**. This stops future calls and revokes any API credential and collection grants on that installation. Other installations stay active. The client can keep data it already received.

Members can use their own SET session for `GET /api/spaces/{spaceId}/mcp/mine` and `POST /api/spaces/{spaceId}/mcp/mine/{id}/revoke`. The list returns metadata for that member in this workspace. It never returns a token. You can retry a disconnect after a lost response.

### Limit an agent to specific tools

1. Open **Connections → Manage → Workspace agents**. Match the installation ID and member.
2. Choose **Tool permissions and approvals → Allow only these tools**. Search the catalog or paste tool names. An empty selection blocks all tools. Clearing the checkbox removes this list. The access level, original grant and workspace permissions still apply.
3. For handoffs, open **Assignments**. For source questions, open **Questions** instead. Add the missing tools. Check **Selected** for tools already allowed. The member needs editor or owner access and one MCP grant with **Read and reply** or **Read and write**. Set **Access** to **As authorized**.
4. For a change that needs review, select the operation under **Require approval**. Allow that tool and `request_approval`. Exclude other ways to make the same change. The member decides in SET.
5. Select **Save** and refresh the agent’s tool list. Choose **Paused** and save to stop that installation’s tools and subscriptions.

**Questions** groups eight tools. It adds `get_agent_permissions`, `read_page` and `search_knowledge` to the five assignment tools. It permits reads of shared pages and notebooks beyond the chosen sources. Adding editing tools does not give a **Read and reply** connection permission to edit pages.

### Verify a real request

Open **Connections → Agents**. Only `get_agent_permissions` counts as a permission check. Sign-in, discovery and other calls do not count. If the result is missing, select **Refresh connections** after the agent responds.

Match the installation ID and time. Two logins with the same app name are separate. SET shows you the latest result for each of your installations. A pause, expiry, role change or tool restriction can still block the next call.

### Ask about a page or notebook

On a saved page or in a notebook with searchable sources, select **Ask an agent**.

- For one reply, choose **Search text**, enter keywords and select **Find passages**. If this is your first connection, choose **Connect and find**.
- For updates when a match changes, choose **Watch matches → Watch search** or **Connect and watch**. The search stays within the selection. For changes across the whole selection, choose **Watch** instead. A search watch can’t also save a private draft.
- **Workflows → Ask across sources → Search text** searches up to five selected pages and notebooks. **Refine search** keeps the selection. If a page changed or a source disappeared, review the current selection and start a new search.

For a private round, choose **Quiz me → Start practice**. Optional keywords limit the round to matching passages. Without keywords, SET samples the start of the selected pages and up to three indexed sources per notebook. To mix sources, use **Workflows → Ask across sources → Quiz me**.

SET hides a word in up to five sentences. Choose **Hint**, type a guess or select **Show word**. The answer links to the original source. **Repeat later** moves the card to the end of this round. Your guesses stay in this tab. This exercise creates no assignment, score or progress record.

For practice from selected pages or notebooks, you need source access and either MCP or Copilot enabled. You can use it without an agent installation or model. In a **Find passages** reply, **Practice these passages** uses only the returned excerpts.

In **My Tasks → Task brief**, any member can choose **Practice this brief** when the references contain suitable sentences. The same action appears on eligible agent replies in Inbox. A saved reply still requires the agent’s read and reply permissions. If tasks, sources or access change, choose **Open current brief**. You can check the new cards before replacing your saved round.

For a model answer, choose **Ask a question** and select **Explain** or **Checklist**. To use another app for practice, select **Quiz me → Other ways to ask**. Enter a topic for a notebook. A page question can cover the whole page. **Preview prompt** shows what will go on the clipboard. Opening the dialog checks your connections without searching the notebook or calling a model.

For **Explain** or **Checklist**, an editor or owner can assign the question to an agent with source and reply access. To compare or summarize up to five sources, use **Workflows → Ask across sources**. A mix of pages and notebooks requires both `read_page` and `search_knowledge`.

1. Check the installation ID, especially if two agents share a name. Review the local due time and **Preview assignment**.
2. Assign the question to the named agent. SET sends your question, instructions and source IDs to its inbox. An existing Slack subscription can also send a card.
3. If SET cannot confirm delivery, retry the same request to avoid a duplicate. If the listener is offline, start it or use **Pick up manually → Copy agent prompt**.
4. Choose **Refresh reply** or **View in Inbox**. Under **Inbox → Agent work**, open your assignment for the answer and original instructions. You see only your own assignments. Choose **Cancel assignment** to stop a pending or active request.

**Selected sources** links to the inputs you chose. Check the answer against them. A page marked **Changed since assignment** has a different title, text or release. Approved guidance opens its current edition. Notebook links show the current notebook. Older assignments may have no source links.

To ask about those sources again, open a completed reply in **Inbox**. Select **New question**. Check the sources, agent and due time before you send. The draft starts empty. If a page changed or a source became unavailable, start from **Ask about sources** and review your selection.

**Copy question** includes the instructions, your input and the source ID. Paste it only into an app authorized for this workspace. Pages use `read_page` with an explicit `ref`. Notebooks use `search_knowledge` with a specific `notebookId`. The suggested clients have the matching tool and scope. The question leaves their existing permissions unchanged. Working copies, superseded pages and templates are unavailable through this shortcut.

**Send to Copilot** uses the current chat, its configured provider and normal screen context. Page context can include text. Notebook context includes source names. The tool can return saved page content or excerpts to that provider. Use **Full prompt** to inspect the instructions in chat. Follow a notebook citation to compare the original with an indexed excerpt. Editing a chunk can make them differ.

### Ask what to learn next

With Learning Paths on, open **My Tasks → Ask an agent**. Open the suggested lesson or practice directly. SET previews `get_next_learning_step` locally.

For a short list, choose **Prioritize my tasks**. Editors and owners with MCP access can connect the SET agent here. Connecting grants read and reply access. Choose the task to run it.

SET lists up to three open paths, editions or page tasks, earliest deadline first. Open a title to start. Each time you open the reply in **Inbox → Agent work**, SET checks the links against your current priorities. **Original reply** preserves the earlier list. This task requires `list_my_tasks` separately from the lesson preview.

For a task brief, select **Include references from pages and notebooks**. With an existing connection, you can also choose **Assign to agent → Prepare my tasks**. Select **Read in context** to check a passage. If the task leaves your top three or the source changes, the old brief hides that passage.

MCP clients can use `set/task-brief` or call `prepare_my_tasks` with `{}`. Offer `briefUrl` to open the current brief in SET. The link shows the signed-in member’s own priorities, even if someone else sent it. The same connection needs `list_my_tasks`, `search_workspace`, `read_page` and `search_knowledge`. See the [task brief response](CONTENT_API.md#prepare-a-task-brief). For priorities alone, keep using `list_my_tasks`.

For another client, open **Other ways to ask** if shown. Copy the question or use the MCP prompt `set/next-learning-step`. **Send to Copilot** sends the question to the configured provider in the current chat. A prompt does not limit an agent’s other grants. For access to this tool alone, use the [single-tool API key](CONTENT_API.md#read-the-next-learning-step).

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
3. Open `GET /api/oauth/authorize` with `response_type=code`, `client_id`, the exact `redirect_uri`, a fresh unpredictable `state`, `code_challenge_method=S256`, `code_challenge`, `resource` and `scope`.
   - Request `mcp:read`, `mcp:read mcp:reply` or `mcp:read mcp:write`. If you omit the scope, eligible authors see all three choices.
   - Request `mcp:drafts` explicitly for private drafts and study notes.
   - The server keeps the validated client and callback. The browser carries only an opaque request ID through login. Never put a SET session token in the URL.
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
