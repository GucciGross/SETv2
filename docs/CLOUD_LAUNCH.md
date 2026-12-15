# SET Cloud launch checklist

One codebase serves two editions. A normal Compose installation runs **SET Community** and requires no subscription, Stripe key or remote entitlement check. The public self-hosted overlay keeps that behavior. Only the Cloud overlay enables workspace subscriptions. Cloud is a deployment choice, never inferred from a domain or a user's email.

**Release status** · Local simulations cover the lifecycle. Hold public sales until the staging, recovery and operator checks below have real evidence. This guide does not identify a live service.

## Subscription rules

- Use one flat recurring price and one Stripe customer per workspace. The operator chooses the price, currency and billing period in Stripe. Owners share responsibility for billing, invoices and cancellation. Grant the owner role only to trusted billing administrators. Invited viewers and editors pay nothing separately.
- New Cloud accounts choose a password through a one-hour email link. Their initial team workspace starts locked. Existing accounts can use password recovery. SSO requires a verified email. A member who belongs to a paying team can use it without activating a separate workspace.
- Checkout and the portal open on Stripe's standard hosted domains. A success URL never grants access. A verified event triggers a fresh read of the dedicated customer's subscriptions. A single matching active subscription, paid positive invoice, quantity one and future paid period are required. The API checks the database on access, including links and delegated access. Scheduled cancellation keeps paid access until the earlier of cancellation and period end.
- Overdue, unpaid, incomplete, paused, expired or canceled workspaces lose access. Their records stay in place. Owners can still check status and open billing. Subscription charges never buy model credits. Disputes and refunds require operator review and, where appropriate, cancellation in Stripe. There is no automatic refund or deletion policy.
- Keep the [managed AI gateway](GATEWAY_OPERATIONS.md) off for the first launch. Cloud supports selected HTTPS provider presets. Local probes, arbitrary URL ingestion, external OCR, deep research, channel connections and personal Codex sign-in are unavailable in Cloud. Community retains self-hosted integrations.

## Exercise locally

Use an isolated checkout of a pinned revision, Docker Compose v2, Node 22, Bash, OpenSSL and Python with Playwright and Chromium. Leave ports 18311 and 19311 free. Start without an existing `.env`, credentials or volumes.

```sh
git rev-parse HEAD
SET_DISPOSABLE_TEST=1 bash scripts/ops/cloud-smoke.sh
```

The script runs `scripts/init-env.sh`, creates a unique loopback-only project, copies two fixtures into the stopped test container, starts the services, checks readiness and exercises both roles. The Stripe SDK verifies synthetic webhook signatures. The mail fixture captures password links inside that container. The browser blocks external requests. The script stops its own project and leaves the volumes intact. Do not use its preload, Compose override or synthetic session data elsewhere. Use [the contributor checks](../AGENTS.md) separately for Community.

## Prepare an isolated staging deployment

1. Pin a release tag and record its full SHA and image digests. Use the same revision for the API and web assets. Start with a separate database and storage namespace. Never point the Cloud overlay at a Community deployment. Migration `115_cloud_subscriptions.sql` adds two tables and a time-sensitive access view. It grants no subscriptions to existing data.
2. Provide a private database, Redis and durable private storage. Restrict the web bind to the trusted ingress, terminate TLS with a trusted certificate, enforce HTTPS, and specify only known proxy addresses in `SET_TRUST_PROXY`. Keep API, Redis, database and gateway ports private. Enforce outbound network controls, rate limits, upload limits, storage quotas and log redaction at ingress. Verify that account, invite and share tokens never appear in logs.
3. Use a secret manager. Set random independent `JWT_SECRET` and `POSTGRES_PASSWORD`, canonical `APP_URL`, matching `WEB_ORIGIN`, full `SET_BUILD_REVISION` and a tested mail transport with a verified sender. Keep `REGISTRATION_OPEN=0`, `SET_PRIVATE_PREVIEW=0` and `GATEWAY_ENABLED=0` initially. Do not enable optional Compose profiles. Keep a single API instance until pending OAuth consent has shared storage.
4. Create a dedicated Stripe sandbox product and a nonzero flat recurring Price. Use `SET_CLOUD_PRICE_ID`, `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` from the same environment. Prefer restricted keys. The application needs price reads, customer creation, subscription and invoice reads, Checkout creation and retrieval, and portal session creation. The optional preflight also reads endpoint and portal configuration. Managed credits additionally use product and price creation. Never put any key in frontend configuration.
5. Configure the default [billing portal](https://docs.stripe.com/customer-management/integrate-customer-portal) for invoice history, payment-method updates and cancellation at period end. Disable price, quantity and plan changes. Keep the default hosted Checkout and portal domains. Avoid trials, fully discounted invoices and manual subscription edits. Keep the same Price ID for renewals. Changing it requires a migration for existing subscribers.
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

- Confirm the public homepage shows the approved currency, amount and interval. Open registration only in controlled staging for the test. Verify actual password setup, delivery failure, recovery, verified SSO if enabled, invite acceptance and a second unrelated tenant. Check an owner and a viewer separately, including deep links, exports, shared URLs, sockets, MCP tokens and cross-tenant resource references.
- Exercise [hosted subscription Checkout](https://docs.stripe.com/billing/subscriptions/build-subscriptions) with sandbox payment methods. Test delayed settlement, failed renewal, retry, duplicate and reordered deliveries, cancellation, expiry and resubscription. Confirm a paid return alone cannot unlock a workspace. Check portal access and invoice visibility. Verify webhook signatures end to end. Do not test with real cards.
- Approve terms, privacy and retention disclosures, the support and refund process, abuse handling, tax treatment and invoicing for each selling region. [Stripe Tax](https://docs.stripe.com/billing/taxes/collect-taxes) is an option for tax calculation. This integration does not automatically enable it. Publish corresponding source for the deployed revision and verify the source link.
- Demonstrate restart and isolated restore from encrypted backups of the database, application data, object storage and keys. During rehearsal disable all deliveries, scheduled work and external writes. Reconcile post-backup changes with Stripe before reopening. Prove isolation and performance under concurrent tenant load. Document alerts for email delivery, webhook failures, paid-but-locked accounts, storage growth and gateway holds.
- After explicit launch approval, provision separate live values. Run `node dist/billing/preflight.js --live --stripe` inside the Cloud server. Confirm the live webhook target and secret, ingress and mail. Enable registration only after the checks above. Never mix live and test identifiers in one database.

## Recovery

Keep the public service in Cloud mode throughout an incident. Close registration and block **new Checkout creation** at ingress while preserving the portal and signed webhook endpoint. Reverting to Community would bypass subscription enforcement. If a payment succeeded but access is stale, check the customer's current invoice, subscription metadata, Price ID and endpoint delivery logs. Repair the underlying issue and resend a failed event from Stripe. An already processed event ID is ignored. Use a fresh Stripe event after correcting billing state. A prepaid grant cannot restore a subscription.

Retain the additive migration during application rollback. Only roll back to a version with compatible Cloud enforcement. If none exists, keep the service private until a compatible build is ready. Never use billing failures as a reason to delete learner records.
