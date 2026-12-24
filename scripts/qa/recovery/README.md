# Local recovery and tenant isolation rehearsal

An owner relying solely on the ordinary volume backup loses every off-host attachment when a bucket must also be rebuilt. This rehearsal exercises coordinated recovery on fictional data only. It runs from a pinned fresh SET checkout using Node 22, Docker Compose and Linux amd64 images.

```sh
bash scripts/init-env.sh
SET_DISPOSABLE_TEST=1 node scripts/qa/recovery/trial.mjs
```

## Budgets set before the trial

| Metric | Test workload and pass limit |
| --- | --- |
| Data loss | Zero missing or changed records and media bytes from the quiescent cut. No writes during the backup window. |
| Isolation | Zero unauthorized successes. All matching authorized controls must succeed. No active release may inherit a previous receipt. |
| Recovery | At most 180 seconds from opening the encrypted bundle to a verified destination, with the runtime and service images already available. |
| Replay | At most 90 seconds for the restored services to restart and pass the same inventory and access checks. |
| Concurrent reads | Four workspaces, 12 clients, 600 requests. Nearest-rank p95 at most 500 ms, zero unexpected statuses or wrong response bodies. Count intentional denials separately. |

These are local fixture budgets. This trial excludes public ingress, DNS, end-user network time, load growth, provider outages and human response time. It makes no service availability or production recovery claim.

## Boundaries and rollback

The test builds the older server from the local Git object `d6f93691d56f255cb800fd60cf0faef37bafb597` and applies its migrations through 146. Use a full clone with this commit available. The launcher replaces just the test API container with the current build for the upgrade. It checks rejection of old Content API credentials and creates new grants limited to the original course. Post-upgrade comparisons cover the new installation records, revision history, connector events, a closed approval, identity bindings, research evidence and checkpoints, and restricted demonstration frames. The launcher records both image IDs. The source commit alone does not fix upstream base image tags.

The probe includes private workspace bots in the database inventory. It saves a learner’s profile and reply style, resets a manager’s copy and leaves the owner’s default unchanged. It verifies all three accounts after restore, after restart and after concurrent reads. A retry with the earlier manager revision must return HTTP 409 without changing the reset.

The launcher generates fresh project names and keys. It does not accept a database URL, bucket, production backup or target path. The API probe uses production health, identity, authorization, course and media handlers on loopback. There is no scheduler, connector, mail, push, billing, telemetry or external service. Both projects use separate internal networks with no host ports.

Migrate a synthetic baseline, inventory the result, then stop fixture writes before taking the database dump, data directory, private object inventory and matching keys. Keep the authenticated backup and its wrapping key separately. The test key stays in memory only. After recovery compare the same rows and file bytes, exercise existing credentials, stop the original project and repeat after restarting the destination.

If any check fails, leave the destination isolated and stop it. Retain the original state, preserve only a redacted failure summary and repeat with a fresh project. Never redirect clients or replay external deliveries as part of a drill. Real recovery also requires operator-managed key escrow, an independent bucket inventory, retention planning and reconciliation of writes after the cut.
