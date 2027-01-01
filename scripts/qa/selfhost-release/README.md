# Self-hosted source release checklist

**31 December 2026 · Local source only. Release on hold.** `f55e85c` combines [mobile Home](../../../docs/SELFHOST_JOURNEY.md#keep-unfinished-work) with **My learning → Lesson sources** and the reader. Use the [full merge SHA](#identify-the-source) for all checks on this candidate.

- [x] Verify the clean inputs, merge base, paths, trees and [exact archive](#identify-the-source).
- [x] Run [one offline mobile journey](#web-and-mobile-integration-check) on the clean merge. Check the assigned lesson, Work row, return position and drafts.
- [ ] Run the [remaining offline checks](#other-offline-checks-before-release), including the private draft and browser journeys, on this SHA.
- [ ] Check the [reader with the running API](#reader-with-the-running-api) on a disposable installation.
- [ ] Qualify the [tag, builds and Community kit](#source-and-community-package) for this exact commit.
- [ ] Demonstrate the [upgrade and isolated restore](#upgrade-and-isolated-restore) with the real image locks and synthetic records.
- [ ] Verify [direct access and optional Relay](#direct-access-and-optional-relay) in their respective configurations.
- [ ] Validate the [distribution build on iPhone and iPad](#native-app).

## Identify the source

The merge has no local release tag. Its archive includes two earlier records. [Mobile Home](MOBILE_HOME.md) covers `7bf6308` and the reader checklist covers `7935e5d`. Each excludes the other branch's changes. This combined checklist follows the merge in a documentation-only commit with different archive bytes.

| Git 2.53.0 archive | Full commit | Bytes | SHA-256 of `git archive --format=tar` |
| --- | --- | ---: | --- |
| **Combined candidate** | `f55e85ccf07662d76c7a7c603c68aa88b34bf1dd` | 36,136,960 | `2a25961f85846b93065beeabdecf606f12199d094f5e11320ae79ad20368a518` |
| First parent, mobile Home | `14d83d71692b3b8802017403442fe40dd78d39dc` | 36,085,760 | `5da80f8e1e1e21afc33fad03343660dbcdcc4e28dfb38dad95a3bb3cf21786d2` |
| Second parent, learning and reader | `f900103d9cd2e10ccea1f27177760b8642be92df` | 36,116,480 | `a7121d1377ae79d8e6ab163a2200deb2ba686141ac20ae2937705eee198f0e96` |
| Sole merge base | `004f861bd6ef2387c5dba0804ea59f643df80f56` | 36,065,280 | `5603cc02db201c373fa529e587cde07ed17bcba283a61f24828f14ed914edfd0` |

Both source checkouts were clean, including untracked files. Neither tip contained the other. Each had four unique commits.

- Home (`71679f8`, `ccd55f3`, `7bf6308`, `14d83d7`) changed seven mobile files, the [member guide](../../../docs/SELFHOST_JOURNEY.md) and the Home record. Home prioritizes unsent edits and keeps private drafts separate by account and workspace.
- Learning (`d1a06bd`, `7935e5d`, `6a108e6`, `f900103`) changed three web files, the [browser check](learning-reader.mjs) and this checklist. The earlier merge `7935e5d` inherited the mobile files and member guide unchanged from its second parent, `004f861`.

None of Home's nine paths overlapped the five from learning. The review found no conflicting behavior. Git merged both histories without manual edits. The mobile tree matches Home and the web tree matches the learning parent. The shared calendar, agenda, decision drafts and workspace links stayed unchanged. Both sides kept the same server, SQL, authentication, permissions, lockfiles and deployment files.

Run from a clean checkout of the merge or this checklist commit. Compare the pins with an independent record. Stop on any mismatch.

```bash
set -euo pipefail
test -z "$(git status --porcelain --untracked-files=all)"
base=004f861bd6ef2387c5dba0804ea59f643df80f56
home=14d83d71692b3b8802017403442fe40dd78d39dc
reader=f900103d9cd2e10ccea1f27177760b8642be92df
candidate=f55e85ccf07662d76c7a7c603c68aa88b34bf1dd
guide=scripts/qa/selfhost-release/README.md
journey=scripts/qa/selfhost-release/learning-reader.mjs

test "$(git merge-base --all "$home" "$reader")" = "$base"
test "$(git rev-list --count "$home..$reader")" = 4
test "$(git rev-list --count "$reader..$home")" = 4
test "$(git show -s --format=%P "$candidate")" = "$home $reader"
test "$(git diff --no-renames --name-only "$base" "$home" | wc -l)" -eq 9
test "$(git diff --no-renames --name-only "$base" "$reader" | wc -l)" -eq 5
git diff --exit-code "$base" "$home" -- . ':!mobile/' ':!docs/SELFHOST_JOURNEY.md' ':!scripts/qa/selfhost-release/MOBILE_HOME.md'
git diff --exit-code "$base" "$reader" -- . ':!web/' ":!$guide" ":!$journey"
git diff --exit-code "$home" "$candidate" -- . ':!web/' ":!$guide" ":!$journey"
git diff --exit-code "$reader" "$candidate" -- web/ "$guide" "$journey"
test "$(git rev-parse "$candidate^{tree}")" = 6275fe862314594941903f9431cfbd24366d19b7
test "$(git rev-parse "$candidate:mobile")" = b944f23c8725e2ee1e6e15b3f6ec59522060c406
test "$(git rev-parse "$candidate:web")" = e2e61676c03b7766cd6eb6854a18fe4a4bad5875
test "$(git rev-parse "$candidate:server")" = 58f582c1c9ea9f4be01f14b3f32a6a362100b653
if test "$(git rev-parse HEAD)" != "$candidate"; then
  test "$(git show -s --format=%P HEAD)" = "$candidate"
  test "$(git diff --name-only "$candidate" HEAD)" = "$guide"
fi
git diff --check "$base" HEAD
python3 -B scripts/ops/check-credential-boundaries.py
test "$(git archive --format=tar "$candidate" | wc -c)" -eq 36136960
test "$(git archive --format=tar "$candidate" | sha256sum | cut -d' ' -f1)" = \
  2a25961f85846b93065beeabdecf606f12199d094f5e11320ae79ad20368a518
```

<details>
<summary>Earlier learning and reader merge at 7935e5d</summary>

This earlier merge excluded the later mobile Home changes. Its archive contains the previous reader checklist. The next commit added only the [browser check](learning-reader.mjs). The checklist at `f900103` followed in a separate documentation commit.

| Git 2.53.0 input | Full commit | SHA-256 of `git archive --format=tar` |
| --- | --- | --- |
| Earlier merge, 36,096,000 bytes | `7935e5d36ff1718a8b5014fead9674cb70860243` | `c4bb6795785833b833e1da4e4b3288874c43ef5440e57aa6948b03e63195ad0f` |
| First parent, assigned Lesson sources, 36,003,840 bytes | `d1a06bd69a91493a16074844b07a6c65dbc5c84f` | `17f34b98e2fbf6fed3d4f03fa2f172ba8c9a494125596d982762fac5ccaa68c7` |
| Second parent, integrated reader checklist, 36,065,280 bytes | `004f861bd6ef2387c5dba0804ea59f643df80f56` | `5603cc02db201c373fa529e587cde07ed17bcba283a61f24828f14ed914edfd0` |
| Browser check, 36,106,240 bytes | `6a108e635b080db27e0598f996f529bff3afde0c` | `f17e06d44011a8ded47ee817ac09ddbdc09207ca999132ac1871b02393a6e27e` |

Both input checkouts were clean. Their sole merge base was `4778e0c43d4b9e83c5e719d8d22ea723dc88ce20`. It is the parent of `d1a06bd` and the second parent of the earlier reader merge `8b9b23e`. Neither tip contained the other.

- The one commit unique to Lesson sources changed [My learning](../../../web/src/views/MyLearningView.tsx), added [Lesson sources](../../../web/src/components/LearningReview.tsx) and added its [offline check](../../../web/scripts/learning-review-offline.mjs).
- The seven commits unique to the reader were `afa24f4`, `2fde497`, `a0f6c1b`, `cd36027`, `3ef8f0d`, `8b9b23e` and `004f861`. Relative to the common base, they changed 12 files in `mobile/`, the member guide and this checklist. The final commit changed only the checklist.

The 17 paths did not overlap. Git merged both histories without conflicts or manual edits. In the merge, the entire web tree matches the first parent. Everything else matches the second. The server, SQL, authentication, permissions, deployment files, lockfiles and shared web modules that mobile imports stayed unchanged.

<details>
<summary>Earlier source history</summary>

The 15 commits after `75af4d3be2d75408a94aa63942389cd3495d7423` through `4725a25` form a single chain. The earlier SET Connect and mobile Work changes branched from `4725a25`.

| Source range, inclusive | Changes carried forward |
| --- | --- |
| `c73cf67` through `3c1344f` | Import link and preview fixes, offline release checks, phone pairing and recovery, searchable import history |
| `a8e1910` through `cd4f80c` | Home title search, page drafts, queued changes, page navigation and private note links |
| `9d6b650` through `32b9ef0` | Page citations, assigned procedure sources, history, course outlines, shared checkboxes and assigned issues |
| `4725a25` | Keep Home in place during review. Closing a lesson without a submission attempt no longer reloads assignments. A browser review returns to the selected record. |
| `d998bdc` | [SET Connect](../../../web/src/components/ConnectDevices.tsx) shows direct pairing options separately from Relay connector status. |
| `df42645` | [Check an offline selection after reconnecting](../../../docs/SELFHOST_JOURNEY.md#check-a-saved-work-item-after-reconnecting) without reloading Home. |
| `58894ba` | Merge the two commits unchanged, with web as the first parent. |
| `b0980ea` and `cd03862` | Earlier journey fixture and member guide, then the release record alone. |
| `afa24f4` | [Return to one saved item](../../../docs/SELFHOST_JOURNEY.md#review-and-return-on-the-phone), see its last check and verify a saved live lesson before opening the browser. |
| `2fde497` | [Review an assigned lesson and related Work](../../../docs/SELFHOST_JOURNEY.md#follow-a-shared-page-to-your-lesson-and-work) from the shared source. |
| `a0f6c1b` | Earlier merge of `2fde497` and `cd03862`. The member guide, mobile journey fixture and checklist needed reconciliation in that merge. |
| `cd36027` and `3ef8f0d` | Checks from saved mobile copies, then the mobile release record alone. For those archive digests and verification steps, run `git show 3ef8f0dee41b6b5e76d1b9de43f45194f2bec194:scripts/qa/selfhost-release/README.md`. |
| `c6b532a` and `4778e0c` | Web page reading, Work receipts and return to the exact approved lesson. |
| `8b9b23e` and `004f861` | Merge of `3ef8f0d` and `4778e0c`, then the reader checklist. Its earlier base was `cd03862846ecb04f5048e1bc51d4e218e2066696`. The 14 mobile and guide paths and 15 web paths were disjoint. The three original archive digests matched the record in `git show 004f861bd6ef2387c5dba0804ea59f643df80f56:scripts/qa/selfhost-release/README.md`. |

</details>

Run this historical check only in a clean checkout of `7935e5d`, `6a108e6` or `f900103`.

```bash
(
set -euo pipefail
test -z "$(git status --porcelain --untracked-files=all)"
base=4778e0c43d4b9e83c5e719d8d22ea723dc88ce20
learning=d1a06bd69a91493a16074844b07a6c65dbc5c84f
reader=004f861bd6ef2387c5dba0804ea59f643df80f56
mobile=3ef8f0dee41b6b5e76d1b9de43f45194f2bec194
previous=8b9b23ee63d0492d10880ac2fb86a76dfb1629f1
candidate=7935e5d36ff1718a8b5014fead9674cb70860243
fixture=6a108e635b080db27e0598f996f529bff3afde0c
guide=scripts/qa/selfhost-release/README.md
journey=scripts/qa/selfhost-release/learning-reader.mjs

test "$(git merge-base --all "$learning" "$reader")" = "$base"
test "$(git show -s --format=%P "$learning")" = "$base"
test "$(git merge-base --all "$mobile" "$base")" = cd03862846ecb04f5048e1bc51d4e218e2066696
test "$(git show -s --format=%P "$previous")" = "$mobile $base"
git diff --exit-code "$base" "$previous" -- web/
git diff --exit-code "$mobile" "$previous" -- . ':!web/'
test "$(git show -s --format=%P "$reader")" = "$previous"
test "$(git diff --name-only "$previous" "$reader")" = "$guide"
test "$(git rev-list --count "$reader..$learning")" = 1
test "$(git rev-list --count "$learning..$reader")" = 7
test "$(git diff --no-renames --name-only "$base" "$learning" | wc -l)" -eq 3
test "$(git diff --no-renames --name-only "$base" "$reader" | wc -l)" -eq 14
git diff --exit-code "$base" "$learning" -- . ':!web/src/views/MyLearningView.tsx' \
  ':!web/src/components/LearningReview.tsx' ':!web/scripts/learning-review-offline.mjs'
git diff --exit-code "$base" "$reader" -- . ':!mobile/' ':!docs/SELFHOST_JOURNEY.md' ':!scripts/qa/selfhost-release/README.md'

test "$(git show -s --format=%P "$candidate")" = "$learning $reader"
git diff --exit-code "$learning" "$candidate" -- web/
git diff --exit-code "$reader" "$candidate" -- . ':!web/'
test "$(git rev-parse "$candidate^{tree}")" = 87f2d7347f2ca98bde733d8edc2f836407c3e61c
test "$(git rev-parse "$candidate:mobile")" = 65bc2cd42f06db82c323a8f176549f641132488d
test "$(git rev-parse "$candidate:web")" = e2e61676c03b7766cd6eb6854a18fe4a4bad5875
test "$(git rev-parse "$candidate:server")" = 58f582c1c9ea9f4be01f14b3f32a6a362100b653
git diff --exit-code 75af4d3be2d75408a94aa63942389cd3495d7423 "$candidate" -- server/sql
git diff --check "$base" "$candidate"
test "$(git archive --format=tar "$candidate" | wc -c)" -eq 36096000
test "$(git archive --format=tar "$candidate" | sha256sum | cut -d' ' -f1)" = \
  c4bb6795785833b833e1da4e4b3288874c43ef5440e57aa6948b03e63195ad0f

if test "$(git rev-parse HEAD)" != "$candidate"; then
  test "$(git show -s --format=%P "$fixture")" = "$candidate"
  test "$(git diff --name-only "$candidate" "$fixture")" = "$journey"
  if test "$(git rev-parse HEAD)" != "$fixture"; then
    test "$(git show -s --format=%P HEAD)" = "$fixture"
    test "$(git diff --name-only "$fixture" HEAD)" = "$guide"
  fi
fi
)
```

</details>

<details>
<summary>Verify the earlier SET Connect merge and archive at b0980ea</summary>

The digest in this block covers only the earlier source archive. Its release record at `cd03862` changed one guide.

```bash
(
set -eo pipefail
base=4725a254480b048870538ff26500ff0c764fc295
web=d998bdcf96120fc4eb0a652a76ba7247a65c92fd
mobile=df42645cff1b5fcb6f58d7307af2dce2599cbffa
merge=58894ba8650850600cae6596d6fa75f8492c29c1
candidate=b0980ea1bb7b1503e09eca10227de7f9c52a58fe
release=cd03862846ecb04f5048e1bc51d4e218e2066696
sha256=124593ec83ef496ca9787da83f1427c8c078c8263e7090186571219df3c1bedc

test "$(git merge-base --all "$web" "$mobile")" = "$base"
test "$(git show -s --format=%P "$web")" = "$base"
test "$(git show -s --format=%P "$mobile")" = "$base"
test "$(git show -s --format=%P "$merge")" = "$web $mobile"
git diff --exit-code "$base" "$web" -- . ':!web/'
git diff --exit-code "$base" "$mobile" -- web/
git diff --exit-code "$web" "$merge" -- web/
git diff --exit-code "$mobile" "$merge" -- . ':!web/'

test "$(git show -s --format=%P "$candidate")" = "$merge"
git diff --exit-code "$merge" "$candidate" -- . ':!docs/SELFHOST_JOURNEY.md' ':!mobile/test/selfhost-journey.test.cjs'
git diff --exit-code 75af4d3be2d75408a94aa63942389cd3495d7423 "$candidate" -- server/sql
git diff --check "$base" "$candidate"
test "$(git archive --format=tar "$candidate" | sha256sum | cut -d' ' -f1)" = "$sha256"
test "$(git show -s --format=%P "$release")" = "$candidate"
git diff --exit-code "$candidate" "$release" -- . ':!scripts/qa/selfhost-release/README.md'
)
```

</details>

## Web and mobile integration check

### Home, assigned lesson and Work at `f55e85c`

One [mobile case](../../../mobile/test/selfhost-journey.test.cjs) passed on the clean merge. All 1,840 regular files matched the streamed archive. The archive commit ID, credential path and whitespace checks passed. The run used Node 22.22.1 with file writes disabled. The cached TypeScript 6.0.3, tweetnacl 1.0.3 and base64-js 1.5.1 files matched their archives. Each archive matched its SHA-512 digest in `mobile/package-lock.json`.

To repeat, use the exact merge checkout and Node 22 with those dependencies available. If the packages are outside the checkout, set `NODE_PATH` to their directory and grant it read access with another `--allow-fs-read` option.

```sh
test "$(git rev-parse HEAD)" = f55e85ccf07662d76c7a7c603c68aa88b34bf1dd || exit 1
TZ=UTC NODE_DISABLE_COMPILE_CACHE=1 node --permission --allow-fs-read="$PWD" \
  --experimental-test-isolation=none --test \
  --test-name-pattern='^self-host · source → assigned lesson → exact Work check and return$' \
  mobile/test/selfhost-journey.test.cjs
```

The case used a synthetic personal session, in-memory SQLite, simulated responses and inert native controls. It captured browser destinations in memory. It ran no browser, sync worker, authentication or live API.

1. An editor searched Home for **sheet**, opened **First sheet** and selected the second **ink** match. The same page appeared twice in **Proofing**. Only lesson 2 was unfinished.
2. SET rechecked the assignment and page. Checkboxes 1 and 3 had the same label. The link targeted checkbox 3 at the correct revision. Two issues shared a title. SET verified version 2 of the linked issue and used its ID. **Back to lesson** showed the last check on the selected row only.
3. Offline reads, a 403, stale sources and cancelled checks blocked the affected actions. After a successful retry from a saved page, a 401 cleared the row receipt and blocked handoff. Find stayed at 2 of 2. **Done** restored the Home query.
4. Progress stayed at 1 of 2. The private draft, unsent Create draft and queued page edit stayed separate and unchanged. The SQLite change count held steady through review and return.

#### What the source review confirmed

The [private notebook](../../../mobile/PrivateNotes.tsx) opens drafts from the Home count without a saved-note search. An unconfirmed save keeps its request ID and body for retry. The [Home test result](MOBILE_HOME.md#offline-result) covers the earlier Home source.

The web [lesson picker](../../../web/src/components/LearningReview.tsx) keeps the path, page and zero-based step together. Approved lessons also use the release and edition. [Work](../../../web/src/work/IssueDetail.tsx) checks the current reference before offering a return link. **View receipt** focuses the existing event for the matching issue and version. The mobile row check grants no credit and creates no web receipt.

[Return navigation](../../../web/src/lib/sourceReturn.ts) stays in the same user's workspace and tab. The [lesson bar](../../../web/src/components/PathLessonBar.tsx) checks the page at that step and leaves focus alone if the reader moved elsewhere. Keyboard focus and private note retries still need testing on the combined candidate. The browser results below apply only to their named commits.

### Earlier assigned live lesson at `7935e5d`

On 31 December 2026 the [browser check](learning-reader.mjs) passed on the extracted merge archive. It rendered the actual My learning, Page and Work views in one offline Chromium tab. It used a synthetic local viewer, an in-memory router and simulated API responses. The test started at 1280 × 900 and switched to 320 × 740 in Work with reduced motion.

1. Under **Lesson sources**, the viewer selected **Closing both branches · Live path**. All three lessons had the same title. Lessons 1 and 3 used the same page ID. Only lesson 3 was unfinished.
2. The viewer expanded lesson 3. SET checked the assigned path, page links and current Work reference. **Open lesson 3** opened **Returns desk handover** at `/app/space/10000000-0000-4000-8000-000000000001/page/10000000-0000-4000-8000-000000000004?path=10000000-0000-4000-8000-000000000003&step=2`.
3. The viewer followed **Open issue** on that page. **View receipt** focused the existing version 3 submission for **Check the cart location**. The event ID was `10000000-0000-4000-8000-000000000008` and the request ID was `10000000-0000-4000-8000-000000000009`. The issue remained **In review**.
4. **Back to lesson 3** read the page again. Keyboard focus returned to the learning path at the same URL. The step note and body matched. Progress stayed at 2 of 3.

Each check below started with a successful read. The next refresh failed offline. The first **Retry** returned HTTP 403. A second **Retry** restored the controls after a successful read.

| Read | Offline | HTTP 403 |
| --- | --- | --- |
| Page links in Lesson sources | Both shortcuts disappeared. | Both stayed hidden. |
| Work reference in Lesson sources | The issue shortcut disappeared. | SET reported the reference unavailable. |
| Open Work issue | A warning identified the last version. The title and history remained visible. **View receipt** and **Back to lesson 3** disappeared. | SET removed the issue title and history. Both shortcuts stayed hidden. |
| Lesson page after return | SET hid the body, Work link and completion button. | The page stayed unavailable. |

The fixture allowed only listed GETs and the read operations `list_issues` and `read_issue` over POST. It recorded one read each of My Tasks and the procedure schedule. It detected no edits, completions, acknowledgements, decisions or external requests. Neither local nor session storage received a write. The source, credential path and whitespace checks passed.

**Current limits**

- A Work submission gives no lesson credit or approval. The return link uses the tab’s [navigation state](../../../web/src/lib/sourceReturn.ts) to reopen the live step. Opening My learning again resets the assignment picker.
- This run covered one viewer and a live path. It did not cover approved or fixed editions, an editor, a mobile handoff or a running API. A mobile row check records the last verification in memory. The web receipt comes from issue history.
- The existing [procedure schedule read](../../../server/src/learning/decisions.ts) can [enroll members or create reminders](../../../server/src/learning/followups.ts) on a running server. The simulated responses cannot establish server permissions or database effects.

To repeat this earlier run, use the historical checks for `f900103` above. Use Node 22, the locked dependencies in `web/node_modules`, Playwright for Node and local Chromium. Set `SET_BROWSER_EXECUTABLE` if needed. The temporary directory holds the extracted source and the separate fixture.

```bash
(
set -euo pipefail
candidate=7935e5d36ff1718a8b5014fead9674cb70860243
fixture=6a108e635b080db27e0598f996f529bff3afde0c
journey=scripts/qa/selfhost-release/learning-reader.mjs
check_dir=$(mktemp -d)
mkdir "$check_dir/source"
git archive --format=tar "$candidate" | tar -xf - -C "$check_dir/source"
git show "$fixture:$journey" > "$check_dir/check.mjs"
ln -s "$PWD/web/node_modules" "$check_dir/source/web/node_modules"
(cd "$check_dir/source" && TZ=UTC node ../check.mjs)
)
```

The run used Node 22.22.1, Playwright Core 1.66.1 through a temporary `playwright` link on `NODE_PATH`, and Chromium headless shell revision 1260. All 1,184 cached web package entries matched the lockfile versions and integrity fields. The run skipped installs, full suites, typechecks, release builds, native runs, authentication, hosted services and external providers.

### Earlier web reader evidence at `8b9b23e`

On 31 December 2026 the [offline reader fixture](../../../web/scripts/knowledge-reader-offline.mjs) passed on the extracted merge archive. It rendered the web views in Chromium at 1320 × 820 and 320 × 740 with reduced motion. The fixture supplied synthetic responses in memory and blocked network requests.

1. A viewer filtered Pages by **West returns** and opened **Returns desk handover**. Find reached the second **blue cart** match.
2. **Open approved edition** opened **Closing both branches**, edition 4. Only lessons 1 and 3 used that page ID. Lesson 2 had the same title. The viewer chose **Lesson 3 of 3**. No Work shortcut appeared before selection.
3. **Open issue in Work** opened **Check the cart location**. **View receipt** focused the existing version 3 submission in history, event `10000000-0000-4000-8000-000000000008`. The issue stayed in review.
4. **Back to lesson 3** returned keyboard focus to the same approved heading. **Back to source** focused the original page heading at the original URL. A separate live lesson check returned to the filtered, sorted Pages list.

The [return link](../../../web/src/work/IssueDetail.tsx) checks the issue, current page reference, release and edition URL. The [reader](../../../web/src/components/PathEditions.tsx) checks the position against the edition snapshot. A wrong position, different member, superseded edition or replaced release blocked the corresponding shortcut. A history entry for another issue provided no receipt.

| Simulated condition | Observed result |
| --- | --- |
| Page links or edition offline | No Work shortcut. The edition showed no current status. **Retry** after reconnection focused the only matching lesson, number 3. |
| Work refresh offline after a mismatched history entry | SET warned that it was showing the last version opened. The invalid receipt stayed hidden. |
| Work retry returned 403 | SET reported that the issue was unavailable to this account and removed its title. |
| Page offline, then 403 after a successful retry | The reader hid the body offline. The retry restored it. Access loss hid the body and issue link. |

The fixture allowed only listed GETs and the read operations `list_issues`, `issue_assignees` and `read_issue` over POST. An editor opened the review dialog. A source change disabled acceptance before submission. The fixture detected no unexpected requests or writes to local or session storage. It sent no edits, decisions, acknowledgements or completions.

To repeat from the archive root, use Node 22, the locked web dependencies and Playwright for Node with local Chromium. Set `SET_BROWSER_EXECUTABLE` if needed.

```sh
TZ=UTC node web/scripts/knowledge-reader-offline.mjs
```

The run used Node 22.22.1 and Chromium headless shell revision 1260. A temporary `playwright` link on `NODE_PATH` pointed to Playwright Core 1.66.1. Cached web dependency versions and integrity entries matched `web/package-lock.json`. The run skipped installs, full suites, typechecks, release builds, native apps, authentication, providers and running services.

### Earlier mobile evidence at `cd36027`

The earlier merge at `7935e5d` preserved the mobile tree from `cd36027`. The browser fixture did not run mobile code, test a device handoff or revoke a pairing. A mobile Work check records the last verification of a row in memory. The web receipt comes from the issue's stored history.

On 31 December 2026 all four mobile cases passed on the staged source committed as `cd36027`. The run used Node 22.22.1 and cached TypeScript 6.0.3, tweetnacl 1.0.3 and base64-js 1.5.1 via `NODE_PATH`. Their archive SHA-512 digests matched `mobile/package-lock.json`. The earlier run on `a0f6c1b` predates the in-place checks from saved lessons.

No dependency install, full suite, typecheck, build, Docker stack, browser, device or live service ran. The package, upgrade and restore checks remain pending.

To repeat, use a clean checkout of `cd36027`, Node 22.13 or later in the 22 series and the locked mobile dependencies. Run from the repository root.

```sh
TZ=UTC node --experimental-test-isolation=none --test mobile/test/selfhost-journey.test.cjs
```

The [journey fixture](../../../mobile/test/selfhost-journey.test.cjs) uses a fixed clock, two fictional workspaces and in-memory SQLite. Each case has a five-second timeout. It runs the mobile session and readers, server checkbox parser, web pairing status and link validator. It simulates native controls, secure storage, HTTP responses and browser opening. It uses no live account, database service or network.

- A personal session follows a private note link and returns to the same page match. An earlier edition receipt leaves the live lesson unfinished. A 403 on recheck hides the receipt and blocks browser handoff. A changed issue requires a refresh and a new selection.
- From the second use of a page, the member checks checkbox 3 and the linked issue. Identical titles cannot select a different row. A missing reference, changed source, denied read or cancelled check blocks access. On a saved copy, **Check lesson and Work** keeps Find at match 2 of 2. A different history ID blocks review. A 401 after a successful issue check removes the row receipt on return. The private note, unsent page draft and queued edit stay separate.
- Offline Work recovers the second of two identical checkboxes. A moved lesson, new revision, completed box, changed issue or late reply after dismissal cannot open the browser. A saved lesson rejects a changed progress count before reading the page. A paired viewer without direct HTTPS can reconnect in the preview and check a shared box. No browser action or personal issue appears.
- The paired phone reads a shared source directly during a connector outage. It rechecks the assigned step and checkbox through encrypted Relay when direct access fails. The browser link still targets direct HTTPS. **Back to lesson** shows the check time on that row. The member returns to the same page match and title search with one of two lessons complete.

The same phone then loses connectivity while the dashboard shows **Connector online**. Checking a saved box through Relay and reopening it over direct HTTPS updates **Next** while the Home list stays cached. The review leaves the SQLite change count and drafts intact. A subsequent authenticated 401 blocks handoff without a Relay retry. The foreground device check removes the revoked pairing and its unsent page draft. The personal private draft survives.

### Mobile request boundaries

| Action | Existing contract |
| --- | --- |
| Restore | `GET /api/spaces` scopes the account. [SET Connect](../../../server/src/connect/routes.ts) carries delegated reads inside encrypted POSTs. A phone pairing binds one workspace. |
| Open a private note | [Search](../../../server/src/notes/routes.ts) uses a read-only `POST /api/spaces/:spaceId/notes/search`. Only the selected note needs a body read. Keep note text out of links and the shared page cache. |
| Review learning | Live links preserve page, path and zero-based step. [Source review](../../../mobile/sourceLearning.ts) distinguishes current release, assigned edition, indexed receipts and historical results. The phone reads personal references on demand. |
| Review Work | [My Tasks](../../../server/src/team/mytasks.ts) separates assigned issues from shared page tasks. [Work](../../../mobile/work.ts) rechecks the issue version or page revision and checkbox ordinal before handoff. Only a verified personal review can link to a private draft or suggestion. |

Home normally reads `/mytasks` and, with paths enabled, `/procedure-tasks` under `/api/spaces/:spaceId`. The latter can [enroll learners and create reminders](../../../server/src/learning/followups.ts). The fixture checks that returning from a review triggers no automatic Home reload, mutation request or queued save. Opening an issue from an online list and handing it to the browser each require a fresh `/mytasks` read.

[Lesson review](../../../mobile/lessonWork.ts) checks the session, workspace and exact next assigned position in `/mytasks`. It verifies page history, revision and unfinished position in `/pages/:id`. Selection and browser handoff repeat the checks. Personal issues also require a matching page reference from `/pages/:id/backlinks?references=1` with the same ID, title and version. Paired phones get shared checkboxes only. Lesson review offers no private draft or suggestion links. The last check stays in memory for one row. It grants no completion credit or future access.

Opening a cached Work row makes no request. **Check issue** and **Check page task** under **Next** start the check immediately. Each check and browser handoff reads `GET /api/spaces/:spaceId/mytasks` through the existing session. An issue must still match the assigned ID, version and displayed fields. A checkbox must match the page ID, ordinal, revision, label and page title. Only then does SET read [`GET /api/pages/:id`](../../../server/src/pages/routes.ts) to verify the workspace, revision and open line. A cached selection cannot open a private review.

On a saved page or lesson, the cached identity only selects what to check. Opening the review requires a tap and fresh reads. The assignment preview also compares its completed count. The review hides the assignment's browser and completion actions. A saved preview cannot earn credit. The Work receipt belongs to the selected row until another check, failure or dismissal.

For a saved live lesson, the separate browser action checks the exact next path position in `/mytasks`, then the page history ID and assigned, unfinished position in `/pages/:id`. A paired phone uses the same delegated reads. The check cannot enable completion. Home keeps the last result in memory for that row and list only. The result grants no access. Neither check refreshes the procedure list or sends an edit.

Ordinary Home loads, explicit refreshes, session checks, local cache updates and retries of previously submitted shared work still occur. SET Connect records request IDs and device contact on the server. The fixture leaves the sync worker off. Separate [reader tests](../../../mobile/test/reading.test.cjs) exercise an explicit progress attempt, a 409 and a successful retry.

## Other offline checks before release

These checks remain open on `f55e85c`. Use the pinned checkout with locked dependencies. Repeat the [private draft case](MOBILE_HOME.md#offline-result) as part of the mobile suite. Run the browser journeys with local Chromium and Playwright. Check keyboard focus on the exact Work event and on return to the same live step or approved lesson.

```sh
TZ=UTC node web/scripts/learning-review-offline.mjs
TZ=UTC node web/scripts/knowledge-reader-offline.mjs
TZ=UTC node scripts/qa/selfhost-release/learning-reader.mjs
```

The Python kit test also needs Linux, Git, Bash and coreutils.

```sh
TZ=UTC node --experimental-test-isolation=none --test mobile/test/*.test.cjs
node --experimental-test-isolation=none --test scripts/ops/relay.test.mjs
python3 -B -m unittest discover -s mobile/test
python3 -B scripts/qa/selfhost-release/test_release.py -v
python3 -B scripts/ops/check-credential-boundaries.py
git diff --check
```

### Earlier local results at `b0980ea` and `afa24f4`

The three journey cases at `b0980ea` passed, along with the source and whitespace checks. The mobile Home run covered only the offline Work case, including mixed saved and fresh lists and a paired viewer. Both runs used Node 22.22.1 and the same three lockfile-verified archives. Neither run qualified a package or device.

### Earlier local results at `df42645`

On Node 22.22.1, all four focused cases passed with the `self-host ·|Home Work` filter on the journey and reading tests. The run used cached TypeScript 6.0.3, tweetnacl 1.0.3 and base64-js 1.5.1 via `NODE_PATH`. Their SHA-512 digests matched `mobile/package-lock.json`. The credential boundary and whitespace checks passed. This run skipped full installs, typechecks, complete suites, Docker, live browser and native builds.

### Earlier local results at `4725a25`

On Node 22.22.1, 121 mobile tests (including both journeys) and 5 Relay tests passed. The run used cached TypeScript 6.0.3, tweetnacl 1.0.3 and base64-js 1.5.1 via `NODE_PATH`. Their archive digests matched the mobile lockfile. The 6 Python iOS checks and 10 Community kit checks passed on synthetic inputs. The credential boundary check passed. This run skipped full installs, project typechecks, server and web suites, Docker, browser and native builds.

The kit test runs the [Community packer](../../../deploy/community-vm/pack.sh) once in a temporary Git repository. A shell function records five synthetic image tags in place of Docker. The test uses in-memory downloads and an exact pair of fixture bytes for the detached verifier. The tag, 64 KiB limit and recovery records are test inputs. No signing keys, network, database or running services are involved.

## Requirements before release

**Hold Community packaging, promotion and iOS distribution.** All gates below remain open for [the combined candidate](#identify-the-source). Earlier results apply only to their recorded revisions. Use separately authorized test environments. Keep real workspaces, credentials, private configuration and logs out of the release.

### Reader with the running API

1. On a disposable installation, repeat the live lesson journey with synthetic viewer and editor accounts. Verify the page ID, path, repeated position and existing Work event against the server records. Check the release and edition separately for an approved procedure.
2. Check keyboard focus on return, network loss and explicit retry. Revoke access in the test workspace and confirm that the next read removes restricted content. Verify that navigation alone leaves issue history, drafts and learner records unchanged.
3. Check browser handoff from the phone separately. A direct edition link identifies the edition. The browser's [return state](../../../web/src/lib/sourceReturn.ts) belongs to the web session. Verify the selected position and focus on each device.
4. Check [private drafts](../../../docs/SELFHOST_JOURNEY.md#keep-unfinished-work) offline across accounts and workspaces. Verify role loss, paired restrictions and identical retries after a lost reply. Confirm that returning from a review sends no draft and makes no automatic procedure request.

### Source and Community package

1. Require locked installs, typechecks, full test suites, builds and [required CI checks](../../../CONTRIBUTING.md#before-opening-a-pr) at the [combined candidate SHA](#identify-the-source). Confirm the approved tag resolves to that SHA with `git rev-parse --verify "refs/tags/${tag}^{commit}"`. A source pin leaves base images independent.
2. Use a clean checkout with `git rev-parse HEAD` equal to the candidate. The [packer](../../../deploy/community-vm/pack.sh) archives its commit argument but copies the overlay from the checkout. Supply five qualified local `linux/amd64` image IDs in order. Record the web, server, intelligence, db and redis IDs independently. Use a new directory outside the checkout.

   ```bash
   test "$(git rev-parse HEAD)" = "$candidate" || exit 1
   bash deploy/community-vm/pack.sh "$new_directory" "$candidate" \
     "$web_id" "$server_id" "$intelligence_id" "$db_id" "$redis_id"
   ```

3. Retain the six files below. Save the packer's SHA-256 of `SHA256SUMS` separately. A rebuild requires new qualification.

   | File | Acceptance evidence |
   | --- | --- |
   | `REVISION` | Full candidate SHA and a newline |
   | `source.tar` | Candidate size and SHA-256 from [Identify the source](#identify-the-source) |
   | `vm.yml` | Committed `deploy/community-vm/compose.yml`, SHA-256 `f57934f04aa4091a767d84c14c8bb6c7709a6e9cd003e1d85187e9fc10c6542c` |
   | `images.env` | Five names with tags that match the recorded image IDs |
   | `images.tar` | After verification, load on a clean engine and compare all five image IDs |
   | `SHA256SUMS` | SHA-256 of the five files above, in that order |

4. Prepare fresh [Changes, Upgrade and Rollback notes](contract.py) with the approved tag, commit, checksum URL and digest. For a public GitHub Release draft, confirm asset size limits. For private source, use the existing product domain for downloads, the signed manifest and a public changelog. Keep existing update routes until the replacement passes.
5. Verify `manifest.sig` against the original downloaded `manifest.json` bytes with the approved trust source. Match `set-community-v1`, `linux/amd64`, version, tag, source, download base, notes and checksum digests with the independent record. The fixture uses a simulated verifier.
6. Before loading images, compare `sha256sum SHA256SUMS` with the trusted digest. Verify the five filenames and run `sha256sum -c SHA256SUMS`. Follow [kit receipt](../../../deploy/community-vm/README.md#receive-the-offline-kit) with this candidate's values. The example uses an older application. Stop on any mismatch.

### Upgrade and isolated restore

1. Use fictional records on a disposable prior installation. Retain its kit, all five image IDs, private configuration and inventory. Run `node scripts/ops/snapshot.mjs status "$project"`. Stop for nonstandard storage or nonzero `bucketFiles`. Protect secrets, certificates and unsent device drafts separately.
2. Pause traffic, jobs and all writers. Keep the database up. Follow the [encrypted snapshot procedure](../../../docs/RECOVERY.md#make-a-snapshot). Record the manifest fingerprint independently. Verify all three encrypted files on the recovery host.

   ```bash
   # Prior installation
   node scripts/ops/snapshot.mjs create "$project" "$backup" "$SET_BACKUP_RECIPIENT"
   # Recovery host, with the separately held identity and fingerprint
   node scripts/ops/snapshot.mjs verify "$backup" "$identity" "$fingerprint"
   ```

3. [Restore that snapshot](../../../docs/RECOVERY.md#rehearse-a-restore) with the **previous** kit and its original images. Block outbound traffic. Use an isolated origin, a different project and new volumes. Keep the original application keys and a fresh database password. Create the containers with the kit's Compose options. Start only the database. Require an empty public schema, empty data volume and a server that has never started.
4. Run `node scripts/ops/snapshot.mjs restore "$target" "$backup" "$identity" "$fingerprint"` for that new project. Compare table contents, sequences, file paths and digests before starting the application. Leave a failed target offline. Never run old images on upgraded volumes.
5. Rehearse the [upgrade](../connected/README.md#check-a-release-upgrade) on the original disposable project. Keep its configuration, `<project>_db_data` and `<project>_server_data`. Use the [candidate overlay and image lock](../../../deploy/community-vm/README.md#backup-update-and-rollback) with `--no-build --pull never`. Confirm all five IDs and migration `200_note_import_undo.sql`.
6. On **both** projects, require direct HTTPS `/api/ready` to return HTTP 200, `ok: true` and `state: ready` before and after restart. Confirm closed registration. Compare workspace ID, private note history and links, attachment bytes, issue decisions, assignments, approval receipts and lesson progress. Expect 401 for an anonymous file read and 403 for the learner's restricted report. Preserve original volumes and reconcile later writes before any rollback.

### Direct access and optional Relay

1. Verify private HTTPS and the [personal and paired journeys](../../../docs/SELFHOST_JOURNEY.md#reconnect) with Relay off. The [offline VM overlay](../../../deploy/community-vm/compose.yml) isolates the backend. Keep Relay off in that kit.
2. For a Relay claim, use a separate, authorized connected test installation. Verify operator and wildcard DNS, trusted TLS, original Host and cache bypass. Run `node scripts/ops/relay.mjs check "$operator"` for the trusted HTTPS origin. Confirm rejection of an unpaired route. Verify [outbound DNS and HTTPS from the server container](../../../docs/CLOUD_RELAY.md#check-the-server-connection). The operator's `/api/relay/status` cannot establish workspace or device access.
3. The owner pairs a synthetic workspace privately. Require **Online** under **Settings → Remote access** or `link.state` equal to `Online` from authenticated `GET /api/spaces/:spaceId/relay`. Enable Mobile and grant the member both Mobile and SET Connect. Use a fresh [dashboard QR](../../../docs/SET_CONNECT.md#pair-an-iphone). The eight-digit code requires direct HTTPS.
4. Confirm an allowed read and a denied member. Verify direct access during a connector outage and encrypted mobile reads when direct access fails. **Connector online** describes the connector. Verify the phone's last route separately. Browser handoff still needs direct HTTPS.
5. Disabling Mobile stops Relay transport and preserves private pairing. Revoke the phone in **Trusted devices**. Require rejection on the next online check, no handoff and no fallback after an authenticated 401. The owner disconnects the workspace and verifies rejection of the old route. Confirm direct access still works. Public site policy remains separate and pending.

### Native app

1. Repeat the [mobile checks](../../../mobile/README.md#ios-release-checks) on the pinned source. In `mobile/`, require `npm ci`, the Node and Python tests, `npm run typecheck`, `npm run check:ios` and `npm run export:ios`. The [mobile smoke test](../../../mobile/learning-smoke.cjs) creates accounts and writes data. Use only an authorized disposable stack.
2. Record Xcode and macOS versions. Require Release simulator results for iPhone and iPad, the separate Expo Go preview and the unsigned arm64 archive inspection.
3. Run `npm run check:ios -- --signed-app /path/to/Payload/SET.app` on the final export or use `--archive /path/to/SET.xcarchive` for the distribution-signed archive. Verify signatures, team, bundle IDs, versions, privacy manifests and App Group for the app and extension. Verify production APNs entitlement and embedded JavaScript. Repeat after re-signing. Require distribution validation.
4. Record the exact signed build, device, OS and results for [physical iPhone and iPad acceptance](../../../mobile/README.md#device-acceptance) and [MOBILE-02](../../../docs/ROADMAP_RESULTS.md#external-trials). Cover VoiceOver, large type, keyboard, Keychain, SQLCipher, offline restart, share recovery, permission loss, offline conflicts and authorized push delivery. Repeat the following with personal HTTPS, paired LAN and separately authorized Relay.

   - With personal editing access, start a private note on Home. Resume it offline after reviewing the shared page. Verify the draft count and contents, an interrupted save and the explicit retry. Check that a paired phone cannot see private notes.
   - Leave an unsent Create draft and a separate pending edit. Use a shared page twice in a path. Complete only the first occurrence in the fixture. Include two identical open checkboxes and an assigned issue linked to that page.
   - Open the saved page in airplane mode. Select the second Find match. Reconnect and use **Check lesson and Work**. Verify lesson 2, the correct checkbox number and its surrounding text. Repeat from **Preview lesson**. A paired phone must show only shared boxes. Without direct HTTPS, require an in-app receipt and no browser button.
   - Switch routes during review. Verify the exact direct HTTPS destination. Return to the selected row and its check time, then to the same page match and title search. **Hide review** must clear the lesson receipt. Confirm one of two lessons complete, no new credit and no draft submission.
   - Change the step, revision, issue or checkbox on another device. Repeat with a revoked pairing. Require no handoff on failure. Check **Next** and the separate local edit status. A Home reload or workspace switch must clear the Home receipt.
   - Verify draft recovery before sign-out or device removal. A disconnected phone cannot learn of revocation immediately. After the foreground check confirms revocation, verify removal of the pairing and its unsent writing. Confirm the separate personal draft survives.

## Earlier package evidence

**Release held · 31 December 2026.** The earlier application commit was `c73cf670ebb76c5700bd404bff9ac4e1b143665e`. The [draft patch notes](PATCH_NOTES.md) and hashes below cover that earlier review only. Prepare fresh notes and checksums for the full candidate.

All 10 focused tests passed. The earlier application run passed 622 server and 488 web tests. This check did not repeat those suites. The source hash below covers `git archive --format=tar` of the application commit with Git 2.53.0. None of these hashes authorizes a release.

| Local artifact | SHA-256 |
| --- | --- |
| Application `source.tar` (35,584,000 bytes) | `9457409cc735f7b99fedc2162742556dcf2a235eaab3596474b3bbaf28e7e932` |
| Application `deploy/community-vm/compose.yml` | `f57934f04aa4091a767d84c14c8bb6c7709a6e9cd003e1d85187e9fc10c6542c` |
| Draft `PATCH_NOTES.md` | `d4199cb8c4d85fd59176b44e6fed7db3372d6a7de9b5aa48c9034fe430dd141f` |
| Synthetic kit `SHA256SUMS` | `02f82dccc73bf012862029c7f7d5da8142822060f15082fa41fbbc22cd7b9489` |
| Synthetic public `manifest.json` | `51f3e39fe5cce524fd874c8f4b1881ae47f3c414b7c32e2dd8aa93d79a72fdcb` |
