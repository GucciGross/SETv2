# SET Cloud launch checklist

One codebase serves two editions. A normal Compose installation runs **SET Community** and requires no subscription, Stripe key or remote entitlement check. The public self-hosted overlay keeps that behavior. Only the Cloud overlay enables workspace subscriptions. Cloud is a deployment choice, never inferred from a domain or a user's email.

**Release status** · Local simulations cover the lifecycle. Hold public sales until the staging, recovery and operator checks below have real evidence. This guide does not identify a live service.

For separately invoiced customers, follow [Enterprise accounts](ENTERPRISE.md). Only an authorized operator can provision a company. A company workspace starts active and needs neither a Stripe price nor prepaid AI credits. The subscription rules below apply to self-service customers.

## Configure the plans

Create a separate [Stripe Product and flat recurring Price](https://docs.stripe.com/products-prices/how-products-and-prices-work) for each plan. Choose the amount, currency and interval in Stripe. Supply the recurring Price IDs (`price_…`) to the Cloud API server. SET does not create these Products or charge per member.

| Plan | Price setting | Coverage |
| --- | --- | --- |
| Team | `SET_CLOUD_PRICE_ID` | One workspace, including invited members. The existing Price ID remains valid. |
| Multi-workspace | `SET_CLOUD_MULTI_PRICE_ID` | One flat subscription. `SET_CLOUD_MULTI_WORKSPACE_LIMIT` defaults to 5 total, including the paying workspace. The minimum is 2. |

Leave the Multi-workspace Price ID empty for a Team-only deployment. Keep the two IDs distinct. Prices for signup and checkout come from Stripe. A pending checkout can be reopened for the same plan. **Change plan** expires that checkout before starting another. It cannot cancel a paid subscription. The billing portal handles payment details and end-of-period cancellation. To switch a paid plan under this configuration, wait for the canceled subscription to end and choose a new plan. Access pauses until SET verifies the next payment.

### Cover more workspaces

1. Choose **Multi-workspace** on the workspace that will pay. Its owners manage Stripe billing. Wait until the subscription is active.
2. Use the plus button by the workspace menu to create a workspace. Choose **Use plan from** on its subscription screen. For an existing eligible workspace, open the paying workspace's **Settings → Billing → Workspaces on this plan** and choose **Add workspace**. The same account must be an owner of both. Only workspaces without a prior subscription or open checkout can join. If you started checkout by mistake, choose **Change plan** and wait for SET to confirm that checkout has closed.
3. Invite members separately in each workspace. Billing links grant no membership, access to the other workspace's pages, shared AI credits or portal access. Owners see only linked workspace names they also own.
4. **Remove** detaches a workspace and frees a place on the plan. Its content and members stay in place. It needs a new link or subscription to reopen. Keep an owner in common so someone can manage the link.

An expired or unpaid plan pauses access to all linked workspaces. Changing to Team pauses the links. The server records the configured capacity on each Stripe reconciliation. If you lower it, the oldest links keep coverage first. Review links with customers before changing capacity. Keep the configured prices in place for existing subscribers.

### Review billing through MCP

An MCP client with `mcp:read` can help a member of an active Cloud workspace check coverage. The grant applies to the connected workspace only.

- `get_cloud_subscription` reports the current plan and coverage. An owner of the paying workspace also sees the paid period, cancellation setting and number of workspace places used and remaining. One place belongs to the paying workspace. AI credits have a separate balance.
- `list_cloud_plans` lists the configured options and total workspace limits. It includes a price only when SET has a fresh public price cached. A missing price means the client must check pricing in SET.
- Owners can ask `review_cloud_billing` for a link to **Settings → Billing** with the action `subscription`, `portal`, `link` or `unlink`. Open the link while signed in to review the available steps. Select any other workspace in SET, where SET checks ownership of both.

These tools never contact Stripe, create billing sessions, change coverage or reveal another workspace's name or ID. Sign in directly to SET for initial checkout or to restore access after a subscription lapses.

## Subscription rules

- Each paying workspace has a dedicated Stripe customer. Grant the owner role only to trusted billing administrators. Invited viewers and editors pay nothing separately.
- New Cloud accounts choose a password through a one-hour email link. Their initial team workspace starts locked. Existing accounts can use password recovery. SSO requires a verified email. A member who belongs to a paying team can use it without activating a separate workspace.
- Checkout and the portal open on Stripe's standard hosted domains. A success URL never grants access. A verified event triggers a fresh read of the dedicated customer's subscriptions. A single matching active subscription, paid invoice, quantity one and future paid period are required. The API checks the database on access, including links and delegated access. Scheduled cancellation keeps paid access until the earlier of cancellation and period end.
- Overdue, unpaid, incomplete, paused, expired or canceled workspaces lose access. Their records stay in place. Owners can still check status and open billing. Subscription charges never buy model credits. Disputes and refunds require operator review and, where appropriate, cancellation in Stripe. There is no automatic refund or deletion policy.
- Keep the [managed AI gateway](GATEWAY_OPERATIONS.md) off for the first launch. Cloud supports public HTTPS endpoints compatible with OpenAI Chat Completions. Presets are editable. Local probes, arbitrary URL ingestion, external OCR, deep research, channel connections and personal Codex sign-in are unavailable in Cloud. Community retains self-hosted integrations.

## Exercise locally

Use an isolated checkout of a pinned revision, Docker Compose v2, Node 22, Bash, OpenSSL and Python with Playwright and Chromium. Leave ports 18311 and 19311 free. Start without an existing `.env`, credentials or volumes.

```sh
git rev-parse HEAD
SET_DISPOSABLE_TEST=1 bash scripts/ops/cloud-smoke.sh
```

The script runs `scripts/init-env.sh`, creates a unique loopback-only project, copies two fixtures into the stopped test container, starts the services, checks readiness and exercises both roles. The Stripe SDK verifies synthetic webhook signatures. The mail fixture captures password links inside that container. The browser blocks external requests. The script stops its own project and leaves the volumes intact. Do not use its preload, Compose override or synthetic session data elsewhere. Use [the contributor checks](../AGENTS.md) separately for Community.

## Prepare an isolated staging deployment

1. Pin a release tag and record its full SHA and image digests. Use the same revision for the API and web assets. Start with a separate database and storage namespace. Never point the Cloud overlay at a Community deployment. Migration `116_cloud_workspace_plans.sql` preserves existing subscriptions and open checkouts as Team and extends the access view from migration 115. It grants no additional workspaces automatically.
2. Provide a private database, Redis and durable private storage. Restrict the web bind to the trusted ingress, terminate TLS with a trusted certificate, enforce HTTPS, and specify only known proxy addresses in `SET_TRUST_PROXY`. Keep API, Redis, database and gateway ports private. Enforce outbound network controls, rate limits, upload limits, storage quotas and log redaction at ingress. Verify that account, invite and share tokens never appear in logs.
3. Use a secret manager. Set random independent `JWT_SECRET` and `POSTGRES_PASSWORD`, canonical `APP_URL`, matching `WEB_ORIGIN`, full `SET_BUILD_REVISION` and a tested mail transport with a verified sender. Keep `REGISTRATION_OPEN=0`, `SET_PRIVATE_PREVIEW=0` and `GATEWAY_ENABLED=0` initially. Do not enable optional Compose profiles. Keep a single API instance until pending OAuth consent has shared storage.
4. Configure the plans above in a dedicated Stripe sandbox. Use nonzero flat recurring Prices, `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` from the same environment. Prefer restricted keys. The application needs price reads, customer creation, subscription and invoice reads, Checkout creation, retrieval and [expiration](https://docs.stripe.com/api/checkout/sessions/expire), and portal session creation. The optional preflight also reads endpoint and portal configuration. Managed credits additionally use product and price creation. Never put any key in frontend configuration.
5. Configure the default [billing portal](https://docs.stripe.com/customer-management/integrate-customer-portal) for invoice history, payment-method updates and cancellation at period end. Disable price, quantity and plan changes. Keep the default hosted Checkout and portal domains. Checkout accepts owner-issued promotion codes. A 100% discount grants access once Stripe marks the invoice paid. Avoid trials and manual subscription edits. Keep the same Price ID for renewals. Changing it requires a migration for existing subscribers.
6. Configure a [signed webhook](https://docs.stripe.com/webhooks) at `https://<cloud-host>/api/billing/webhook` with the original JSON bytes preserved. Subscribe to the following snapshot events.

```text
checkout.session.completed
checkout.session.expired
checkout.session.async_payment_succeeded
customer.subscription.created
customer.subscription.updated
customer.subscription.deleted
customer.subscription.paused
customer.subscription.resumed
invoice.paid
invoice.payment_failed
```

After provisioning staging, use these commands inside the approved environment. They start the application and apply migrations. The preflight reads Stripe only when explicitly given `--stripe`.

```sh
cloud() { docker compose -f docker-compose.yml -f docker-compose.cloud.yml "$@"; }
cloud up -d --build
curl -fsS "$APP_URL/api/ready"
cloud exec -T server node dist/billing/preflight.js
cloud exec -T server node dist/billing/preflight.js --stripe
```

## Evidence required before accepting payments

- Confirm the public homepage shows the approved currency, amount, interval and capacity for each plan. Exercise the final available place, over-limit rejection, removal, expiry and renewal across linked workspaces. Open registration only in controlled staging for the test. Verify actual password setup, delivery failure, recovery, verified SSO if enabled, invite acceptance and a second unrelated tenant. Check an owner and a viewer separately, including deep links, exports, shared URLs, sockets, MCP tokens and cross-tenant resource references.
- Exercise [hosted subscription Checkout](https://docs.stripe.com/billing/subscriptions/build-subscriptions) with sandbox payment methods. Test delayed settlement, failed renewal, retry, duplicate and reordered deliveries, cancellation, expiry and resubscription. Confirm a paid return alone cannot unlock a workspace. Check portal access and invoice visibility. Verify webhook signatures end to end. Do not test with real cards.
- Approve terms, privacy and retention disclosures, the support and refund process, abuse handling, tax treatment and invoicing for each selling region. [Stripe Tax](https://docs.stripe.com/billing/taxes/collect-taxes) is an option for tax calculation. This integration does not automatically enable it. Publish corresponding source for the deployed revision and verify the source link.
- Demonstrate restart and isolated restore from encrypted backups of the database, application data, object storage and keys. During rehearsal disable all deliveries, scheduled work and external writes. Reconcile post-backup changes with Stripe before reopening. Prove isolation and performance under concurrent tenant load. Document alerts for email delivery, webhook failures, paid-but-locked accounts, storage growth and gateway holds.
- After explicit launch approval, provision separate live values. Run `node dist/billing/preflight.js --live --stripe` inside the Cloud server. Confirm the live webhook target and secret, ingress and mail. Enable registration only after the checks above. Never mix live and test identifiers in one database.

## Recovery

Keep the public service in Cloud mode throughout an incident. Close registration and block **new Checkout creation** at ingress while preserving the portal and signed webhook endpoint. Reverting to Community would bypass subscription enforcement. If a payment succeeded but access is stale, check the customer's current invoice, subscription metadata, Price ID and endpoint delivery logs. Repair the underlying issue and resend a failed event from Stripe. An already processed event ID is ignored. Use a fresh Stripe event after correcting billing state. A prepaid grant cannot restore a subscription.

Retain the additive migration during application rollback. Only roll back to a version with compatible Cloud enforcement. If none exists, keep the service private until a compatible build is ready. Never use billing failures as a reason to delete learner records.
