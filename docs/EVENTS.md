# Signed course events

An operator can opt one workspace into one exact outgoing webhook. SET never sends a webhook during an API request or at startup. Only the standalone `drain` command sends requests. This feature is independent of Redis workspace updates.

| Event | Trigger |
| --- | --- |
| `course.published` | A new immutable text edition was inserted. Publishing the same digest again does not produce a second event. |
| `lesson.completed` | A member acknowledged one lesson in a published edition. This is a receipt, not a score, approval or certification. Live path progress does not trigger it. |

Each JSON body contains `version` (1), `id` (stable event UUID), `type`, `occurredAt` (UTC timestamp), `spaceId`, `pathId`, `editionId` and `editionNumber`. Receipts carry no learner ID or lesson position. No title, lesson text, answers or credentials are sent. Event timing and volume may still be sensitive. Obtain permission before sharing them.

## Operator commands

Apply migration 113 after 110. The two insert triggers write to the same PostgreSQL transaction as the new edition or receipt. No existing workspace is enrolled. No events are backfilled.

Prepare a private JSON file outside the checkout with these four fields. Use a different file and signing key per workspace. Limit file access to the operator. The file is the destination allowlist. Never take its values from untrusted content or workspace requests.

| Field | Value |
| --- | --- |
| `spaceId` | Exact workspace UUID |
| `url` | Operator-approved HTTPS URL including path, without user information, query or fragment |
| `secret` | A fresh random 32-byte key encoded as 64 lowercase hexadecimal characters, used as text |
| `types` | JSON array containing either or both event names above |

Confirm the destination, protect its DNS and restrict network egress to approved receivers. Keep the signing key and destination out of command arguments and logs. Use the installed server image with an explicit operator database connection. The following commands use Compose and feed the file through standard input. Run each separately when intended.

```sh
docker compose exec -T server node dist/events/cli.js enroll < "$PRIVATE_TARGET_FILE"
docker compose exec -T server node dist/events/cli.js history < "$PRIVATE_TARGET_FILE"
docker compose exec -T server node dist/events/cli.js drain < "$PRIVATE_TARGET_FILE"
docker compose exec -T server node dist/events/cli.js replay "$EVENT_ID" < "$PRIVATE_TARGET_FILE"
```

- Enrollment starts with future inserts only. A second enrollment is refused. The server stores a binding to the workspace, exact URL, key and filters. Changing any of them prevents delivery of queued events to another target.
- Each drain attempts at most 20 due events. It holds one outbox row lock during each request, with a five-second timeout. It never follows redirects. Only HTTP 2xx counts as success. Check the returned per-event states even when the command exits successfully.
- Subsequent drains can retry after one, two and four minutes. Four failed attempts mark the event `dead`. One explicit replay schedules up to four more attempts with the same ID. History shows up to 100 recent events with attempt times and HTTP statuses. Status 0 means no response. A crash after acceptance may cause redelivery. No ordering guarantee applies.
- Stop any drains before restoring a backup or changing configuration. Review pending events before resuming. Event rows and history remain until their edition or subscription is deleted. Monitor table growth. There is no automatic retention policy.
- To cancel future deliveries and **discard the workspace queue and its delivery history**, use `docker compose exec -T server node dist/events/cli.js remove-and-discard < "$PRIVATE_TARGET_FILE"` with the original configuration. After that, a new enrollment starts from then onward. This cannot recall a request already sent.

## Receiver example for n8n

The signature is `v1=` followed by lowercase HMAC-SHA256 in hexadecimal, keyed by the secret's UTF-8 text. Sign the Unix timestamp in seconds, a period and the exact request bytes. Verify before parsing JSON. The `Idempotency-Key` matches the signed event ID. Store the ID under a unique constraint as part of accepting the event. Return 2xx on a duplicate without repeating the action.

For an isolated self-hosted n8n workflow, configure the [Webhook node](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.webhook/) for POST and raw body, with a response after validation and durable acceptance. The example uses the [binary buffer helper](https://docs.n8n.io/code/cookbook/code-node/get-binary-data-buffer/) with binary property `data` and the [crypto module](https://docs.n8n.io/hosting/configuration/configuration-examples/modules-in-code-node/). It assumes an operator-controlled runner already authorized to read these two private environment variables. On a shared runner, verify at a trusted gateway instead. Never give arbitrary workflows access to secrets.

```js
// Code node, JavaScript, run once for all items
const crypto = require('crypto');
const key = $env.SET_WEBHOOK_SECRET;
const space = $env.SET_WEBHOOK_SPACE;
const raw = await this.helpers.getBinaryDataBuffer(0, 'data');
const headers = $input.first().json.headers;
const at = headers['x-set-timestamp'];
const sig = headers['x-set-signature'];
if (!/^[0-9a-f]{64}$/.test(key) || !/^\d{10}$/.test(at) ||
    Math.abs(Date.now() / 1000 - Number(at)) > 300 ||
    !/^v1=[0-9a-f]{64}$/.test(sig)) throw Error('Invalid webhook');
const mac = crypto.createHmac('sha256', key).update(at + '.').update(raw).digest();
if (!crypto.timingSafeEqual(mac, Buffer.from(sig.slice(3), 'hex'))) throw Error('Invalid signature');
const event = JSON.parse(raw.toString('utf8'));
if (event.version !== 1 || !space || event.spaceId !== space || !event.id ||
    event.id !== headers['idempotency-key'] ||
    !['course.published', 'lesson.completed'].includes(event.type)) throw Error('Unexpected event');
return [{ json: event }];
```

## Local verification

The Node receiver in `server/events-smoke.mjs` uses a real loopback HTTP endpoint. Run it **only** in a fresh disposable Compose project with synthetic demo seeding enabled and no external integrations. After checking readiness, copy the smoke script into that project's server container and run it from `/app`. Replace the project name below with your own isolated test project.

```sh
docker compose -p set-training-test cp server/events-smoke.mjs server:/app/events-smoke.mjs
docker compose -p set-training-test exec -T -e SET_DISPOSABLE_TEST=1 server node events-smoke.mjs
```

This writes two fictional workspaces, editions, receipts and temporary enrollments. It tests filtering, retries, tenant boundaries, redirects, signatures, replay and delivery with the built CLI. Only disposable mode permits HTTP to literal `127.0.0.1` with a port. The test does not run n8n or contact external providers.
