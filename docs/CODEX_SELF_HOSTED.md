# Personal Codex for SET Copilot

SET uses the official Codex app server's managed ChatGPT device-code sign-in
for personal Copilot sessions. Account eligibility, workspace policy and subscription
usage limits apply. Keep passwords and session tokens out of SET provider fields.

[OpenAI's app-server guidance](https://learn.chatgpt.com/docs/app-server#auth-endpoints)
allows existing local or open-source integrations and excludes commercial or hosted
services from this authentication method. OpenAI recommends migrating to
[Sign in with ChatGPT for open-source apps](https://developers.openai.com/siwc/token-sharing-open-source).
That separate flow requires its own client registration, consent and Responses API permissions.
SET currently uses the Codex-managed flow.

## Self-hosted setup

The base `docker-compose.yml` builds the `codex-self-hosted` target with
`@openai/codex@0.154.0` and enables personal sign-in by default. A local
installation needs only the [standard setup](../README.md#quick-start) and
one API replica. Rebuild an older installation with its existing Compose project
and volumes. The base configuration uses the following command.

```sh
docker compose up -d --build
```

To disable sign-in in base Compose, set `SET_CODEX_OAUTH_ENABLED=0` in the
private `.env` and recreate the server. Both `docker-compose.codex.yml` and
`docker-compose.hosted.yml` set this flag to `1` explicitly. For a hosted
service, [override it in the last Compose file](DEPLOYMENT_MODES.md#personal-sign-in-on-hosted-services).
The managed cloud overlay disables sign-in and uses the runtime image without the CLI.

Building the server Dockerfile directly without a target also omits the CLI.
For native Node, install the same official CLI on the API host and set both
server environment variables.

```dotenv
SET_DEPLOYMENT_MODE=self-hosted
SET_CODEX_OAUTH_ENABLED=1
```

`SET_CODEX_BIN` can specify its executable. Do not mount an operator's existing Codex home.
SET creates dedicated per-user homes in `DATA_DIR/codex-users` and private temporary working directories.
Missing flags, unknown modes and `cloud` deny access.

## Connect your account

To use SET from Codex CLI, open **Connections → Agents** and follow [MCP setup](../README.md#connect-agents-with-mcp).

For Codex in SET Copilot, use the steps below.

1. Open **Settings → AI Providers → Codex in SET Copilot**. If sign-in is off, see **Server setup**. After the operator enables it, select **Recheck Codex**.
2. Select **Sign in with ChatGPT**, then **Continue with ChatGPT**. Enter the code only on the official sign-in page. You may need to enable device codes in ChatGPT security settings or ask your workspace administrator.
3. Return to SET. When the status reads **Connected**, select **Use Codex for my Copilot**. This changes only your account.

**Disconnect Codex** stops the active connection, clears the selection and deletes your local Codex credentials.

## What it powers

Voice and text use the same `set_guide` conversation, screen context and SET tool engine.
Interactive Copilot requests can use the signed-in user's Codex account even without a workspace chat provider.
Background jobs, API/channel callers, embeddings, speech transcription and independent AI-generation tools
continue using their separately configured providers. A failed selected Codex connection does not silently
fall back to a metered API. Switch the preference off explicitly to use the workspace provider again.

The Codex turn exposes SET dynamic tools. SET still checks roles, requests configured human approvals,
executes and audits tool calls, and stops after rejected, expired or cancelled approvals. Codex receives
the verified tool result, not a fabricated success. Frontend tools continue through CopilotKit's existing
client handoff and next-run conversation history. Native Codex shell, filesystem, app/MCP, multi-agent and
web tools are not an alternate route around SET permissions.

## Operator/security boundaries

Codex keeps credentials in private server files. Connect only to a trusted operator.
Protect the data volume and backups as credentials. User homes are mode 0700 and preferences
0600. Child processes receive an allowlisted environment, never SET's database/JWT/provider secrets.
Tool execution uses a read-only sandbox restricted to an empty private working directory. This is not a
claim of independent OS-user/container isolation against a malicious server operator.

The pool supports **one server replica**, at most eight active personal processes and one run per user.
Keep each user's home on one server because leases and approval gates live in memory.
Idle processes close after five minutes. Login and agent work have ten-minute bounds. RPC requests,
output, tools and argument sizes are bounded. No arbitrary RPC endpoint is exposed to the browser.

## Voice and interface

The large microphone/keyboard rocker sits above the compact existing mobile navigation. Desktop keeps
its full sidebar. The open chat has the same two controls, including an accessible Stop/Cancel mic action.
Text mode, closing chat, hiding the tab, changing workspace/user, and unmounting cancel recording/upload.
Microphone permission is requested only after a user action. HTTPS (or localhost) is required.

Server voice uses the existing `TRANSCRIBE_*` service with a 60-second, 8 MB upload limit. Without that
service, supported browsers can use speech recognition. Browser recognition may use a remote service.
Spoken replies use browser speech synthesis and can be muted. Codex sign-in does not supply an audio API key.

## Validation and remaining manual checks

CI covers the real CLI's unauthenticated initialize/account protocol, deterministic managed-login and
per-user lifecycle tests, native dynamic-tool handoff, shared-engine approvals and failure handling,
cloud route denial, bounded audio uploads, and actual-shell browser interactions with synthetic external
services. Browser artifacts include screenshots of the real controls, not a mock implementation.

No live ChatGPT account or paid inference request is used in CI. Before deployment, validate a real
account's device-code authorization, refresh, usage-limit handling and a tool-producing turn. Physical
iOS/Android microphone/keyboard behavior and speech quality require device checks.

See the [Codex app-server protocol reference](https://learn.chatgpt.com/docs/app-server).
