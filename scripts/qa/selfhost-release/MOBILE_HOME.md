# Mobile Home source record

**31 December 2026. Local beta only. Release on hold.** One offline case passed on the extracted source archive. The source has no local release tag. Packaging, distribution and production use remain unqualified.

## Exact source

Use the application commit below. This record and its link in the member guide follow in a separate documentation commit. The [reader checklist](README.md) inside the archive identifies an earlier build.

| Git 2.53.0 archive | Full commit | Bytes | SHA-256 |
| --- | --- | ---: | --- |
| Mobile Home | `7bf63086b95ac768ae3de16954ff9805fb7529a8` | 36,075,520 | `64794fcd48babbfebe4f1d380d7ea642022b59cd20228f8ad200e7cc4031967f` |
| Parent | `ccd55f36e002aeac987c94b67f0fbba1718b26fb` | 36,065,280 | `8102aa247e325e92d17664eef4edcee620fb51fabf71b4f086eff36d6da56b3a` |

The parent includes shared page search, unsent edit priority and browsing beyond six rows. The application commit changes [Home](../../../mobile/screens.tsx), the [private notebook](../../../mobile/PrivateNotes.tsx), a [local count query](../../../mobile/offline.ts), two test helpers, one journey case and the [member guide](../../../docs/SELFHOST_JOURNEY.md#keep-unfinished-work). It reuses `private_writing`. The schema, permissions, server, web, lockfiles and deployment files are unchanged.

The separate learning reader merge `7935e5d36ff1718a8b5014fead9674cb70860243` and its record `f900103d9cd2e10ccea1f27177760b8642be92df` share the base `004f861bd6ef2387c5dba0804ea59f643df80f56` with this work. This archive excludes those changes. A combined build needs a new pin and its own results.

### Verify the archive

The parent and candidate checkouts were clean, including untracked files. The credential path and whitespace checks passed. Run from a clean checkout of the application commit or its documentation commit. Compare against an independent copy of the pins.

```bash
set -euo pipefail
candidate=7bf63086b95ac768ae3de16954ff9805fb7529a8
parent=ccd55f36e002aeac987c94b67f0fbba1718b26fb
test -z "$(git status --porcelain --untracked-files=all)"
if test "$(git rev-parse HEAD)" != "$candidate"; then
  test "$(git show -s --format=%P HEAD)" = "$candidate"
  git diff --exit-code "$candidate" HEAD -- . ':!docs/SELFHOST_JOURNEY.md' ':!scripts/qa/selfhost-release/MOBILE_HOME.md'
fi
test "$(git show -s --format=%P "$candidate")" = "$parent"
test "$(git rev-parse "$candidate^{tree}")" = 302201f444e331164c09a877ccb9aa772f1da7e9
test "$(git rev-parse "$candidate:mobile")" = b944f23c8725e2ee1e6e15b3f6ec59522060c406
test "$(git rev-parse "$candidate:web")" = 962b0eae1cf9cb78c3a354944cf57904ce2c3f9d
test "$(git rev-parse "$candidate:server")" = 58f582c1c9ea9f4be01f14b3f32a6a362100b653
git diff --check "$parent" "$candidate"
git diff --exit-code "$parent" "$candidate" -- . ':!docs/SELFHOST_JOURNEY.md' \
  ':!mobile/screens.tsx' ':!mobile/PrivateNotes.tsx' ':!mobile/offline.ts' \
  ':!mobile/test/private-notebook.cjs' ':!mobile/test/reader-screen.cjs' ':!mobile/test/selfhost-journey.test.cjs'
out=$(mktemp -d)
git archive --format=tar "$candidate" > "$out/source.tar"
test "$(git get-tar-commit-id < "$out/source.tar")" = "$candidate"
test "$(wc -c < "$out/source.tar")" -eq 36075520
test "$(sha256sum "$out/source.tar" | cut -d' ' -f1)" = 64794fcd48babbfebe4f1d380d7ea642022b59cd20228f8ad200e7cc4031967f
tar -xf "$out/source.tar" -C "$out"
```

## Offline result

Run the [single case](../../../mobile/test/selfhost-journey.test.cjs) from the extracted root with the locked mobile dependencies available. The run used Node 22.22.1 and cached TypeScript 6.0.3, tweetnacl 1.0.3 and base64-js 1.5.1 on `NODE_PATH`. Each package archive matched its SHA-512 entry in `mobile/package-lock.json`.

```sh
TZ=UTC node --experimental-test-isolation=none --test \
  --test-name-pattern='^self-host · Home resumes a private draft offline after reading a shared page$' \
  mobile/test/selfhost-journey.test.cjs
```

The case used [the default tab](../../../mobile/app/index.tsx), inert native controls, in-memory SQLite and synthetic responses. An editor kept a private draft, searched Home and opened a cached shared page. The private count excluded another account and workspace. The member retried a failed local read and resumed the draft without a private search or SQLite write. An interrupted save stayed locked. **Retry save** repeated the same request ID and body. The Create draft, shared queue, title query and assigned issue remained available. Viewer access removed the draft controls. Pairing hid private notes.

The fixture did not run native code, a sync worker, authentication or network traffic. It checked the entry to **Procedures and lessons**. The [exact lesson and Work return](../../../docs/SELFHOST_JOURNEY.md#follow-a-shared-page-to-your-lesson-and-work) still needs verification on the release build.

## Open release gates

Use the procedures below with the exact candidate selected for distribution. Earlier archives and test results apply only to their recorded commits.

- [ ] Verify the approved tag, locked installs, typechecks, builds, full test suites and [required CI checks](../../../CONTRIBUTING.md#before-opening-a-pr) at that SHA.
- [ ] Run the [API and reader checks](README.md#reader-with-the-running-api) on a disposable installation. Verify personal and paired access, role loss, draft isolation, lost replies, exact page, lesson and Work links, and unchanged progress on return.
- [ ] Verify [direct HTTPS with Relay off](README.md#direct-access-and-optional-relay). Any Relay claim also requires separate authorized pairing, denial, failover and revocation checks.
- [ ] Qualify the [Community kit](README.md#source-and-community-package) with five locked image IDs, fresh release notes, checksums and a verified signed manifest. A source hash leaves the base images unpinned.
- [ ] Rehearse the [upgrade, restart and isolated encrypted restore](README.md#upgrade-and-isolated-restore). Compare records and attachments and verify rollback with the previous kit.
- [ ] Complete [native release checks](README.md#native-app) and [MOBILE-02](../../../docs/ROADMAP_RESULTS.md#external-trials). Require export, iPhone and iPad simulators, Expo Go, archive inspection, final signatures and distribution validation. On physical iPhone and iPad, check VoiceOver, large type, keyboard, Keychain, SQLCipher, offline restart, retries, sharing, revocation and authorized push delivery.
