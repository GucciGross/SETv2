# Existing hosted accounts and release checks

Run new workspaces on [your own installation](../README.md#quick-start). The customer controls the database, file storage and [backups](RECOVERY.md). [SET Cloud Relay](CLOUD_RELAY.md) is optional remote access. Pairing does not create a hosted workspace or require payment.

This guide covers maintenance of existing hosted installations. Keep each installation’s edition, access checks, data, domains, secrets and billing configuration intact. Never use the Cloud overlay on a self-host. Never switch a hosted database to Community to recover access.

## Closed enrollment

Hosted registration and new purchases are closed in the application, even with old configuration or a saved link. Keep `REGISTRATION_OPEN=0` on existing operator sites. The setting still controls ordinary self-host registration.

| Request to a hosted installation | Expected result |
| --- | --- |
| `GET /api/meta` and `GET /api/cloud/plan` | Registration is false. The catalog has no prices or plans. |
| `POST /api/auth/register`, first sign-in with a new SSO identity or an invitation to a new address | No new account or setup email. Direct registration returns 403. Existing linked sign-ins still work. |
| `POST /api/waitlist` or operator `POST /api/enterprise/accounts` | No waitlist entry, new company or conversion. |
| `POST /api/spaces/:spaceId/subscription/checkout` or `POST /api/spaces/:spaceId/billing/checkout` | An authorized owner gets 410, including on retry or with a pending session. Authentication, role or workspace checks can deny earlier. No new session or saved URL. Direct GET returns 404. |
| Old return link with `subscription=success` or `billing=success` | SET reads server state. A link grants no access or credit. |

## Existing accounts

- Sign in with an existing account. Use **Forgot password?** for recovery. A paused workspace still offers **Account security**, **Refresh access**, workspace switching where available and **SET Cloud Relay · Free**.
- Owners can review status, invoices and payment details in the existing billing portal. Keep payment history, event receipts, account and data rights, retention and deletion safeguards intact. A lapse pauses protected access. It does not erase records.
- Retain the configured recurring Price IDs, workspace limits and webhook secrets for reconciliation. A signed event triggers a fresh subscription check. SET verifies the customer, workspace, item, price, quantity, paid invoice and period. Duplicate events cannot credit an account twice. Prepaid balances remain separate.
- For existing [enterprise accounts](ENTERPRISE.md), preserve company routing, operator permissions, usage reports and separate invoicing. Existing authorized owners can use their company coverage. Invited members must already have accounts.
- The [managed AI gateway](GATEWAY_OPERATIONS.md) is separate from Relay. Preserve current usage caps, balances and receipts. Do not enable it to set up Relay.

### Cover more workspaces

1. Check existing Multi-workspace coverage and remaining capacity. The primary workspace counts toward the limit.
2. An owner can use an available place. Choose **Use plan from** on an eligible workspace or **Settings → Billing → Workspaces on this plan → Add workspace** on the paying workspace. The same member must own both. Prior subscriptions and open checkouts prevent linking.
3. Review access before removing a link. Removal pauses access and preserves content and members. Linking grants no membership, cross-workspace access, credit or portal rights.

An expired or unpaid plan pauses access to all linked workspaces. Changing to Team pauses the links. The server records the configured capacity on each Stripe reconciliation. If you lower it, the oldest links keep coverage first. Review links with customers before changing capacity. Keep the configured prices in place for existing subscribers.

### Review billing through MCP

An MCP client with `mcp:read` can help a member of an active Cloud workspace check coverage. The grant applies to the connected workspace only.

- `get_cloud_subscription` reports the current plan and coverage. An owner of the paying workspace also sees the paid period, cancellation setting and number of workspace places used and remaining. One place belongs to the paying workspace. AI credits have a separate balance.
- `list_cloud_plans` returns an empty list for compatibility.
- Owners can ask `review_cloud_billing` for a link to **Settings → Billing** with the action `subscription`, `portal`, `link` or `unlink`. Open the link while signed in to review the available steps. Select any other workspace in SET, where SET checks ownership of both.

These tools never contact Stripe, create billing sessions, change coverage or reveal another workspace's name or ID.

## Exercise locally

Use an isolated checkout of a pinned revision, Docker Compose v2, Node 22, Bash, OpenSSL and Python with Playwright and Chromium. Leave ports 18311 and 19311 free. Start without an existing `.env`, credentials or volumes.

```sh
git rev-parse HEAD
SET_DISPOSABLE_TEST=1 bash scripts/ops/cloud-smoke.sh
```

The script initializes a unique loopback project and copies fixtures into the stopped test container. It seeds fictional existing accounts and pending records. It checks old links, role boundaries, receipts, replay, access recovery and the portal with a simulated payment client. The browser blocks external requests. The script stops only its project and leaves its disposable volumes intact. Never use test preloads on a shared service.

## Future operator acceptance

**A local beta is not deployment approval.** These checks require separate authorization for the target installation. Record evidence privately.

1. Pin one reviewed commit for the API and web assets. Record the full SHA, image digests, project, overlays and previous known-good versions. Source pins do not pin base images. Stage first with separate storage, fresh local secrets and synthetic users. Disable external deliveries and provider writes.
2. Verify private TLS, ingress, exact origins, proxy trust, log redaction, registration closure, normal downloads, `/api/ready` and `/api/meta`. Check every replica. Drain old purchase handlers and invalidate stale HTML and pricing responses. Block old checkout and signup routes at hosted ingress during a transition or rollback.
3. **Check previously issued links separately.** SET cannot invalidate a URL already served by a payment provider. Confirm old Checkout Sessions have expired and external payment links or pricing tables cannot start sales. Verify the billing portal permits invoice history, payment-method updates and existing cancellation rights without plan, quantity or subscription changes. If unresolved, stop the rollout and refer it to the authorized operator. Do not cancel, charge or refund anyone as part of this test.
4. Repeat the closed-enrollment checks with old bookmarks and signed-in owner and member sessions. Check account recovery, workspace isolation, data access, export and deletion safeguards, coverage limits, delayed payments and expired access. Do not enable registration or run a purchase. Keep the original raw request bytes for signature checks on `/api/billing/webhook`. Preserve delivery of the existing events below.
5. On a separate self-host, verify local login and a direct or VPN connection with Relay off. Follow [Relay operator checks](CLOUD_RELAY.md#tunnel-routing-and-rollback). Verify outbound HTTPS, owner-only pairing, one permitted read, denial after revocation, offline behavior, local access after disconnect and [standalone recovery](CLOUD_RELAY.md#prepare-an-offline-recovery-kit). Use no real messages.
6. Demonstrate restart and an isolated restore from encrypted backups of the database, files, object storage and configuration. Reconcile receipts and access after restore before reopening traffic. Keep records and backups private.

### Existing webhook events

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

## Recovery

Keep the public service in Cloud mode throughout an incident. Keep registration closed and block **new Checkout creation** at ingress while preserving the portal and signed webhook endpoint. Reverting to Community would bypass subscription enforcement. If a payment succeeded but access is stale, check the customer's current invoice, subscription metadata, Price ID and endpoint delivery logs. Repair the underlying issue and resend a failed event from Stripe. An already processed event ID is ignored. Use a fresh Stripe event after correcting billing state. A prepaid grant cannot restore a subscription.

Retain the additive migration during application rollback. Only roll back to a version with compatible Cloud enforcement. If none exists, keep the service private until a compatible build is ready. Never use billing failures as a reason to delete learner records.
