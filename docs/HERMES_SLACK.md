# SET agents and Hermes on Slack

On a self-host with the current [SET agent guide](../web/public/SET-AGENT.md#hermes-setup-for-relay-and-slack-approvals), tell Hermes **“Enable SET Cloud Relay and set up Slack approvals.”** Hermes should use the existing installation and bot, walk the owner through pairing and verify new cards in the owner's DM. Keep the self-host's local `APP_URL` when using Relay for links.

For a machine without a public address, see [SET Cloud Relay](CLOUD_RELAY.md). Enable Slack and Browser for HTTPS links on newly delivered cards. Hermes can stay local. A remote Hermes installation can use the paired HTTPS address as its `SET_ORIGIN` while keeping the same owner binding and signed actions.

Hermes uses the same workspace actions as other MCP clients. An optional gateway plugin posts SET cards through the Slack bot already connected to Hermes. SET never needs your Slack bot token. No inbound Internet endpoint or second Slack app is required. Hermes must be able to reach SET and Slack.

## Work inside a Slack DM

Use the bundled Hermes plugin version 1.1 or newer. For an existing connection, update the plugin files and restart the active gateway. Keep the existing binding and key. Each gateway profile handles one personal DM. Use a separate profile and credentials for each member.

1. Owners have access. To enable another member, grant **Role studio → Integrations → Use SET in Slack**. For a remote gateway also enable the Slack channel and grant **Use Slack through Relay**. Local gateways work without Relay.
2. In **Connections → Manage → Hermes on Slack**, link your own bot DM as described below. Choose **Send workspace card to my DM** and confirm. Only trust a private gateway. The signing key lets it act as you within the enabled controls. Slack can retain messages, answers and edits.
3. Use the controls in the message. Each click updates the same card. **Workspace** returns to the menu. **End session** removes its controls. Sessions expire after eight hours. Send the card again to reopen it. Disconnect the binding in SET to revoke the key.

| Control | What you can do in Slack |
| --- | --- |
| Learning paths | Read live lessons or assigned editions. Mark a lesson complete after reading it. Edition receipts and live progress stay separate. Enable Learning Paths in SET first. |
| Quizzes | Start or resume an attempt. Choose an option or enter text and press **Save answer**. Check the saved count before submitting. Time and attempt limits apply. Open responses wait for a grader. |
| Documents | Browse shared pages and read section by section. Editors and owners can change Markdown with **Edit document → Save changes**. A changed revision or restricted collection blocks the save. Use SET for rich content. |
| Review requests | Owners can inspect pending approvals. Confirm or reject the exact request. If the edit is too long to show in full, review it in SET before approving. |

An agent cannot start a workspace session. The gateway signs the team, member, DM, message timestamp, card ID, version and selected action. SET checks current membership and grants on each interaction. Check the result of a timed-out write before retrying.

## First connection

1. Deploy the matching web and API revision together after a backup. The API runs migrations 132 and 133. Only HTTPS origins produce Slack link buttons. For direct access without Relay, set `APP_URL` to the trusted HTTPS origin reachable by the people opening SET links. A private network or VPN can provide that origin.
2. In **Connections → Agents**, choose **Hermes** and authorize its own OAuth client at `/api/mcp`. Give Codex a separate client so actions are attributed independently. Use read access for exploration. Changes and delivery require write access. Private drafts require separate consent. Inspect `get_agent_permissions` and authenticated `tools/list` before acting.
3. In **Connections → Manage → Workspace agents → Tool permissions and approvals**, restrict each connection. A checked, empty allowlist denies every tool. For a document review pilot allow `get_agent_permissions`, `read_document`, `update_document`, `request_approval`, `get_agent_inbox`, `get_handoff_history`, `share_to_slack` and `list_slack_deliveries`. Require approval for `update_document`. The approved tool must remain in the allowlist. A review requirement applies to one named operation. Exclude alternative edit, restore and bulk operations when a document must always be reviewed.
4. As an owner or authorized member, open **Connections → Manage → Hermes on Slack**. Enter the Slack workspace ID, your Slack member ID and the conversation ID of your DM with the existing Hermes bot. Use the IDs from Slack, never display names. A binding covers one destination per member and SET workspace. Only owners can configure a shared channel for explicitly queued summaries. Everyone in that channel can read the summary. Use a DM for reports, decisions and subscriptions.
5. Select **Create connector key**. Save the six displayed values privately in the Hermes gateway environment. The connector key lets the gateway attest to clicks for your account. Keep it away from model prompts, agent shells, logs and version control. Isolate the gateway from untrusted tools. Check `SET_ORIGIN` from the gateway host. Loopback HTTP is allowed only on the same host. Disconnect or rotate the binding to invalidate the previous key and clear queued cards.
6. Install the [bundled plugin](../integrations/hermes-set) as `~/.hermes/plugins/hermes-set/` in the gateway profile. Use a Hermes release with [Slack action handlers and platform factories](https://hermes-agent.nousresearch.com/docs/developer-guide/plugins/). Run `hermes plugins enable hermes-set` and restart that gateway. Keep the bot's existing Slack interactivity and user allowlist. The plugin uses [chat.postMessage](https://docs.slack.dev/reference/methods/chat.postMessage/), [chat.update](https://docs.slack.dev/reference/methods/chat.update/) and [conversations.open](https://docs.slack.dev/reference/methods/conversations.open/) to check DM ownership. Ensure the bot can post to the destination and open its DM with you.
7. Try a synthetic document first. Ask Hermes “Read my test procedure, propose a one-sentence change with request_approval, and send the work card to my Slack DM. Wait for my decision.” Reject the first card. Confirm the text is unchanged. Approve a second proposal and inspect the resulting revision and actor.

Slack OIDC sign-in and the optional CopilotKit Channels service are separate. The latter now accepts only a linked human DM with a matching team, member, conversation and SET channel link. It can read shared pages. It cannot perform writes as the person who linked the channel. A former shared-channel setup must switch to the linked DM or use Hermes.

## Tool calls

Discover input schemas at `GET /api/mcp/docs.json` and `GET /api/v1/tools`. Use MCP `tools/call` or send the same arguments in a POST to `/api/v1/spaces/{spaceId}/tools/{toolName}`. REST clients should use a short-lived `tools:call` grant with explicit names. A request for approval under a REST grant also requires the target name. Check `isError` for MCP and the status code for REST. Keep OAuth and signing secrets outside messages.

### Approved procedure changes

A signed Slack decision for `update_document` changes authoring text. Only an owner in SET can activate a procedure or restore paused material. Verify current instructions with `read_page`, check `superseded`, and cite the approved `releaseId` and edition link when available. Use [procedure handoffs](WORKSPACE_ACTIONS.md#approved-procedures) to direct editors to Prepare update or Alignment overview and owners to pending reviews and repairs. Learners open My Tasks and submit their own decisions. Keep questions, keys and individual responses out of shared messages.

### Training report

Use this REST body for `get_training_report`. The response includes training rule results and a Slack preview. To compare procedure participation and first and day-seven decisions, open **Alignment overview → View report** in SET.

```json
{"arguments":{"department":"Estimating","format":"slack_blocks"}}
```

Use these MCP parameters for delivery after obtaining permission. Supply a fresh request UUID for each intentional delivery. Reuse it with identical input on retry.

```json
{
  "name":"share_to_slack",
  "arguments":{
    "requestId":"10000000-0000-4000-8000-000000000001",
    "card":{"kind":"training_report","department":"Estimating"}
  }
}
```

- `render_workspace_card` previews Slack blocks, structured data, Teams, Discord, iOS fields and printable HTML. Only the Slack transport is included. Resource cards support shared pages, notebook passages, rows, databases, notebooks, learning paths, files and indexed media by ID. A summary can carry an agent's text, source page ID and up to eight fields. Keep private material out of channel summaries.
- `share_to_slack` queues a card with an optional `threadTs`. `list_slack_deliveries` returns Slack timestamps and sent versus current versions. Queued means the gateway has work to do. Treat the card as delivered only after confirmation. `update_slack_block` needs the card ID and current version and preserves the original destination and thread. Work cards update automatically. Do not post a second copy.
- The plugin polls the signed `POST /api/hermes/relay` route. It acknowledges clicks promptly, then sends the original team, member, channel, timestamp, work ID, version and verb in a signed envelope. SET checks the clock, nonce, binding, message, decision state and current authority. `handle_slack_action` accepts the same signed click through MCP or REST. Plain conversational text cannot approve a request.
- The delivery lease lasts 90 seconds. A failed post is retried. If Slack accepted a post and confirmation was lost, check the original message before requeuing. Delivery across a network failure is not guaranteed exactly once. Decisions are claimed once at a known version. If a process crashes during execution, inspect the actual resource before creating another request.

### Approvals and handoffs

Read a document and supply its exact revision when requesting a change. For example, the following MCP arguments illustrate a test proposal with synthetic identifiers.

```json
{
  "requestId":"10000000-0000-4000-8000-000000000002",
  "summary":"Review the opening procedure",
  "action":{"tool":"update_document","arguments":{
    "documentId":"10000000-0000-4000-8000-000000000003",
    "body":{"revision":"0123456789abcdef0123456789abcdef","markdown":"Inspect the radio before use."}
  }}
}
```

Pass the resulting work ID to `share_to_slack` as `{"kind":"work","id":"…"}` unless subscribed to automatic approvals. The sponsor has 15 minutes. In SET, review the exact arguments in **Agent inbox**. Long changes require review in SET. Decisions require a personal session or verified gateway action. A failed or expired proposal needs a fresh review. The six supported approval targets are document replacement, revision restore, bulk document updates, edition publication, edition assignment and reminders.

Use `bulk_update_documents` with up to 25 distinct Markdown documents. Preview is the default. Apply using the same revisions and `preview:false`. A conflict aborts the group. Inspect `list_document_revisions`, `read_document_revision` and `get_agent_audit`. A restore creates another edit. Reversal covers Markdown content and does not retract sent messages, grades or immutable lesson receipts.

Use `list_workspace_agents` to find the destination agent and its sponsor. Call `create_handoff` with `recipientId`, optional `agentId`, `summary`, `instructions`, `dueAt` in UTC, a request UUID and optional document ID and revision pairs. A handoff grants no new access. Recipients use `accept_handoff`, `update_handoff`, `complete_handoff` or `decline_handoff`. Senders can use `cancel_handoff`. Supply the current version and a note. Check `get_agent_inbox` and `get_handoff_history` for status and deliverables.

## Training and proactive updates

Enable Learning Paths. Use `create_course`, `review_course_changes` and `publish_course_edition` with the reviewed digest. Assign a published edition to selected people with `assign_course_edition`. Use `create_training_exam` for multiple-choice and manually graded open questions. Employees take their own exams and acknowledge lessons in SET.

For ongoing enrollment, use `set_employee_department` to tag current members, then `create_training_rule` with a request UUID, immutable `editionId`, optional `quizId`, `audience` (all, viewer, editor or owner), optional `department`, `dueDays`, optional `remindDaysBefore`, `passingPercent` and optional `repeatDays`. Creation enrolls matching people immediately and generates SET notifications. The worker checks future matches every minute. A department rule matches new members once tagged. Recurring training requires a fresh graded exam for each cycle and retains the edition's original lesson receipts. Publish a new edition for changed material.

- Use `list_training_rules`, `set_training_rule_enabled`, `run_training_rule` and `send_training_reminders`. Reminders are limited to one per learner and cycle per 24 hours. Pausing stops future automation and preserves existing assignments.
- `get_training_report` reports managed cycles and best graded scores. Use `history:true` for prior cycles and `get_live_training_report` for live path progress. Learners use `get_my_training` and **My Tasks → Assigned exams**. Completion does not certify an employee.
- `watch_knowledge` checks the 25 most recently changed matching shared pages with a local text query. Conflict signals are heuristic. Review the sources with `search_intelligence`. Use `unwatch_knowledge` to stop.
- Subscribe to `set://operations` and `set://knowledge` with MCP resources and the event stream. On change, reread `get_agent_updates` and the relevant sources. REST clients can poll and acknowledge exact alert IDs with `acknowledge_agent_alerts`.
- To opt in to proactive Slack DMs, grant `share_to_slack` and `subscribe_handoffs`. Call the latter with `{"topics":["approval","handoff","training","knowledge","conflict"]}`. Each call replaces the topics for that identity. Send an empty list to stop. Recheck delivery settings after disconnecting or changing grants.

## Verification

Run `python -B integrations/hermes-set/test_plugin.py` with a simulated Slack client. Run `web/scripts/agent-operations-smoke.py` against local Vite with Playwright. The server integration test requires a fresh isolated migrated PostgreSQL 16 database with pgvector. In the built server directory use `SET_DISPOSABLE_TEST=1 DATABASE_URL=postgres://postgres@127.0.0.1:5432/setops_test node operations-smoke.mjs` only in that disposable environment. The smoke test writes synthetic accounts, courses and decisions and exercises the scheduler.
