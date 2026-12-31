# Optional managed AI in SET Cloud

This gateway serves existing accounts. Relay needs no gateway or credit. New credit purchases are closed. Running SET with
managed AI off requires no model credentials. Omit the `cloud` Compose profile,
leave `GATEWAY_ENABLED` unset or `0`, and leave the upstream settings empty.
Cloud ignores the Community `LLM_*` bootstrap provider. A separately started
disabled gateway returns `enabled: false` on `GET /health`, opens no database
pool and returns 503 on inference. Health is a process check only.

## Before enabling managed AI

1. Apply the server migrations for the pinned release, including the enterprise
   usage and receipt tables. Use the same
   private Postgres database for the server and gateway. Keep gateway port 4100
   private. Protect database access and backups as credential-bearing data.
   Review existing stored providers and rotate any previously shared credentials
   as part of authorized maintenance. Keep Community databases separate.
2. Set the following operator settings in the Cloud deployment. The
   `docker-compose.cloud.yml` overlay supplies the internal gateway URL and
   database connection. Add the `cloud` profile only when enabling the gateway.
   Keep the upstream credential in the gateway service alone.
3. Verify the provider's billing contract with a controlled test before opening
   access. Require flat token rates, bounded text generation and complete usage
   receipts. Compare actual provider usage with the SET ledger, including
   streaming, embeddings, rejections and timeouts. Configure independent
   upstream spending limits.
4. The owner of an active workspace can choose **Enable managed AI** in AI
   provider settings. [Enterprise accounts](ENTERPRISE.md) use separate invoicing.
   For subscriptions, the prepaid balance must cover the entire reservation.
   Manual grants require a workspace owner on the server's `SET_PLATFORM_ADMIN_IDS`
   allowlist. Enterprise accounts do not accept prepaid credit grants.

| Setting | Scope | Meaning |
| --- | --- | --- |
| `GATEWAY_ENABLED` | Server and gateway | Set to `1` to opt in. |
| `GATEWAY_URL` | Server | Private base URL including `/v1` supplied by the overlay. |
| `GATEWAY_CHAT_MODEL` | Server | Exact default chat model ID listed in the price table. |
| `GATEWAY_UPSTREAM_URL` | Gateway | HTTPS API base including the version path, without credentials, query or fragment. Redirects fail. |
| `GATEWAY_UPSTREAM_KEY` | Gateway | Upstream provider credential. No fallback to a workspace or bootstrap key. |
| `GATEWAY_PRICES` | Gateway | JSON map from exact case-sensitive model ID to input and output USD per million tokens. |
| `GATEWAY_RATE_LIMIT_PER_MIN` | Gateway | Positive integer per workspace per gateway process. Defaults to 120. |

A synthetic price table could be `{"example-chat":[0.6,2.2],"example-embed":[0.01,0]}`.
Prices support six decimal places. Input must be positive. A zero output rate
excludes the model from chat. Model discovery lists the configured IDs locally.
Unknown models fail before any upstream call. Use only providers whose accepted
model IDs and pricing match this table.

## Request and spending boundaries

Cloud BYOK connections accept custom public HTTPS endpoints. SET checks the
destination at connection time and refuses redirects. Self-hosted deployments
also support local HTTP endpoints, host discovery and environment bootstrap. Managed credentials
cannot be used in custom provider forms. Removing a managed provider revokes its
workspace key. Each managed request carries the server's workspace ID and a
workspace bearer key. The gateway checks both, the current provider binding and
the active subscription at authorization and again when reserving funds.

The gateway accepts SET text chat, streamed chat, local function definitions
and string embeddings. It excludes media, hosted tools, multiple completions
and arbitrary extra API fields. Requests are limited to 2 MiB. The single
completion budget defaults to 2,048 tokens and cannot exceed 8,192.
The input budget counts serialized UTF-8 bytes plus 64 tokens and 16 per
message, tool or embedding input. This conservative bound assumes compatible
tokenization, limited framing overhead and enforcement of the output limit
by the provider. It may deny a call whose final charge would have fit.

Before forwarding, the gateway serializes reservations per workspace in
Postgres. It checks monthly token and USD caps, including pending calls.
The gateway records an estimate and releases the lock before inference.
Charges round upward to the next millionth of a dollar. Embeddings use the input rate.

- For separate invoicing, the reservation identifies the enterprise account.
  Settlement saves a confirmed receipt for the month of the original request.
  The gateway leaves the credit ledger untouched.
- For prepaid use, the gateway checks the unrounded balance and writes a negative
  `reserve` entry. Settlement replaces the estimate and records a positive
  `release` and negative `usage` in one transaction. All three entries refer
  to the same usage event UUID.

Replaying settlement is safe. A new inference request, including a client
retry, creates a new reservation.

## Interrupted calls and reconciliation

An explicit upstream 4xx rejection releases the reservation and removes the
provisional usage event. The provider must treat these rejections as unbilled.
Transport failure, an ambiguous 5xx, interrupted stream, missing or out-of-bounds
usage, or failed settlement can leave a pending reservation. The reserved amount
counts against monthly caps and, for prepaid workspaces, available credit. No automatic timeout
refund runs. Disable the gateway and investigate if these recur.

Review outstanding holds on the private database. The query excludes historical
estimated events without reservations and omits credentials, prompts and output.

```sql
SELECT e.id, e.space_id, e.enterprise_id, e.created_at, e.kind, e.model, e.cost_usd AS held_usd
FROM usage_events e
WHERE e.estimated
  AND (e.enterprise_id IS NOT NULL OR EXISTS (
    SELECT 1 FROM credit_ledger c
    WHERE c.space_id = e.space_id AND c.ref = e.id::text AND c.kind = 'reserve'
  ))
  AND e.created_at < now() - interval '10 minutes'
ORDER BY e.created_at;
```

Check the upstream billing evidence and the original price table before
resolving any hold. An operator must review ambiguous matches. The internal
`PostgresMeter.settle` transaction accepts the original workspace and event
IDs and either verified bounded usage or a confirmed unbilled rejection.
There is no public settlement endpoint or automated reconciliation worker.
Do not issue blanket credits or delete ledger entries to clear holds.

## Offline verification

Use Node 22 and install the server and gateway lockfiles first. Run from
`gateway/` with the pinned pgvector image in the local Docker cache.

```sh
npm run typecheck
npm test
npm run build
SET_DISPOSABLE_TEST=1 node --import tsx gateway-smoke.mjs
```

The smoke uses a random isolated Compose project, fresh loopback Postgres on
tmpfs, real migrations, two synthetic workspaces and an in-process fake
provider. It stops its own service. It never uses a supplied database,
upstream, payment service or model credential. Live provider billing, Stripe,
ingress and operator recovery require separate deployment checks.
