# Enterprise accounts

The SET Cloud operator provisions the company and invoices it separately. Its owners can add workspaces, invite their team, connect agents and use managed AI without checkout, prepaid credits or a subscription workspace limit. Workspace permissions, disabled features, provider availability and any usage caps the owner chooses still apply.

## Prepare the Cloud installation

Start with the [Cloud launch checks](CLOUD_LAUNCH.md). Use the canonical Cloud origin for operator access. Keep the settings in the private environment of the Cloud API server. Both are empty by default.

| Setting | Value |
| --- | --- |
| `SET_ENTERPRISE_DOMAIN` | Parent domain, such as `trainwithset.com`, without a scheme, wildcard or path. Keep the Relay wildcard on a separate domain. |
| `SET_ENTERPRISE_OPERATOR_IDS` | Comma-separated SET user UUIDs. For a single operator, put only that person’s UUID here. Check the ID on the signed-in account through `GET /api/auth/me`. |

1. Arrange DNS and trusted HTTPS for the intended company hosts. For example, `north-studio.trainwithset.com` must reach the Cloud web service. Preserve existing DNS records. Check the canonical origin and Relay routing separately.
2. At the edge, accept only the intended hosts, preserve the original `Host` through the web proxy and bypass shared caches for the API. Keep the canonical `APP_URL` and existing callback origins. Avoid wildcard CORS and parent-domain cookies.
3. Apply the Cloud configuration and additive database migrations in an authorized environment. Check `/api/ready`. Verify a known company origin, an unknown slug returning 404 from the API, and a signed-in member denied access to another company’s workspace.
4. Verify the configured mail service with a designated test recipient before sending setup emails. Registration can stay closed. Keep the managed AI gateway and API on compatible revisions.

Creating an account records a company address in SET. DNS, certificates and mail delivery are separate operations. Each company uses the same Cloud installation. Its host narrows the workspace list. Every request still requires the appropriate authorization. Use the canonical origin for SSO and agent connections.

## Provision a customer

1. With your own operator account, open **Enterprise accounts** at `/enterprise`. Select **Add company** if the form is closed.
2. Enter the company name, address label, primary owner’s email and an optional invoice reference. The address label must be unique, 3–40 lowercase letters, digits or hyphens, starting with a letter and ending with a letter or digit. SET reserves service names. The invoice reference defaults to the label.
3. To use an existing unbilled workspace, select **Use an existing workspace** and supply its ID. The email must match its primary owner. A checkout, subscription, customer record or other billing arrangement prevents conversion. Resolve it separately before retrying.
4. Select **Create account**. Check the address and owner. Creating the company gives the operator no membership. The account is already active. Send the setup email only when ready. An existing member can sign in with their current credentials.
5. Give the customer the company address. A new owner sets a password through the single-use email link. If delivery fails, correct the mail configuration and retry **Send setup email** on the existing account. Never paste the link into a ticket.

The owner can use **Create a new workspace** from a company workspace. The new workspace belongs to the same company. Existing personal spaces and unrelated subscriptions keep their original billing. In **Settings → Billing**, the owner can check managed AI usage and choose optional caps. Blank or zero leaves the cap off.

## Reconcile a month

Search by company or invoice reference. Select the month in UTC and use **Refresh usage** before exporting. Check the reference, company and dates on the CSV. **Export all workspaces (CSV)** includes every workspace for this company even if the screen is filtered to one. It includes only detail rows, with no company rollups to count twice. Use the stable account and workspace IDs when names change.

| Measurement | Interpretation |
| --- | --- |
| Workspaces and member seats | Unsuspended memberships per workspace. One person in two workspaces uses two seats. |
| Pages, notebooks, sources and learning paths | Inventory from the time enterprise coverage starts. Deleted items reduce the balance. Historical activity survives deletion. |
| Unrevoked installations | Registered connections that have not been revoked. A connection can be expired, paused or offline. |
| Stored bytes | Committed shared files, 3D files and source bytes. A notebook source uses its stored file size or, for a text source, its text bytes. This excludes database overhead, indexes, backups and temporary uploads. |
| Workspace and training activity | Successful setups, tag edits, imported memos, tasks and actions, training drafts, live lesson completions, edition assignments and receipts, SOP suggestions, proposals, decisions, releases, enrollments, lesson receipts, acknowledgements and responses. |
| Integrations | Successful and failed authorized Content API requests and recorded MCP calls have separate counters. Idle pickup polls without work are excluded. Transcription counts and audio bytes measure processing. |
| Managed AI | Confirmed requests, input and output tokens and recorded USD cost by model and operation. Recheck pending requests before closing the month. |

- **Opening**, **added**, **removed** and **closing** describe changes during the month. **Peak** is the highest concurrent balance. For a company peak use the company figure, since workspace peaks can occur at different times. `unit_hours` integrates the balance over time. Divide seat-hours by the hours in the billing interval for average seats.
- A successful retry can add an API call without a second import. A course draft created from a memo counts both as a memo outcome and as a training draft. These are different views of the same work. Apply the agreed billing rule once.
- Reconcile post-response logging failures (`Could not record company usage`) with private operational records. Estimates are excluded from confirmed cost. This export contains usage, not a price list. Apply contract rates, taxes and adjustments in the invoicing system. SET sends no invoice or charge.
- Restrict access to exports. They identify companies, workspaces and usage. They exclude notes, transcript text, task wording, lesson content and answers.

## Operator API

Use the operator’s personal Cloud session on the canonical origin. Workspace agents, delegated sessions and Content API grants cannot provision customers. Do not pass an operator token to an agent.

| Request | Result |
| --- | --- |
| `GET /api/enterprise/accounts` | Companies, domain and mail configuration status |
| `POST /api/enterprise/accounts` | `account` and `replayed`. Supply `requestId` (UUID), `name`, `slug`, `ownerEmail` and optionally `invoiceRef` and `spaceId`. Retry the same payload and UUID after a lost response. |
| `POST /api/enterprise/accounts/{id}/setup` | Sends a single-use link to the original workspace’s primary owner. This is a separate action. |
| `GET /api/enterprise/accounts/{id}/usage?month=YYYY-MM` | `resources`, `activity`, `models` and `spaces`. A null `spaceId` marks a company total. |
| `POST /api/spaces` | A company owner can create another workspace with `name`, `enterpriseSpaceId` (a workspace they own) and a new `requestId`. Reuse that ID and payload on retry. |

To remove an operator, remove their UUID from the private allowlist and apply the configuration. This leaves company access and recorded usage intact. Preserve the domain and customer routing while companies depend on them. Subscription conversion, offboarding, DNS changes and final invoicing require separate operator review.
