# Contributing to SET

Thanks for helping build the open-source Knowledge + Learning OS.

## Setup

    docker compose up -d db redis
    cd server && npm install && npm run dev   # API on :4000
    cd web && npm install && npm run dev      # UI on :5173

## Before opening a PR

- Use Node 22.12 or later in the Node 22 series and the committed lockfiles. Run `npm run h5p:setup` in `server` when the pinned core or editor changes.
- `(cd server && npm ci && npm run typecheck && npm test && npm run build)`
- `(cd web && npm ci && npm test && npm run build)`
- `python3 scripts/ops/check-credential-boundaries.py` and `git diff --check`
- New endpoints need coverage in `server/smoke.mjs` (run once against a fresh database).
- No emojis in product UI or docs (we use Lucide icons).
- Describe features in SET's own words; avoid comparisons to other products.

## Workspace browser tests

Run Vite on loopback from the web directory with `npm run dev -- --host 127.0.0.1 --strictPort`. In a separate shell with Python Playwright, Chromium and WebKit installed, run the relevant scripts from the repository root. The browser tests use synthetic HTTP responses and need no account, database or AI provider.

```sh
for feature in workspace-design onboarding workspace-search reading-preferences notebook-citations \
  learning-paths training training-sheet training-game sop-changes h5p-player local-games daily-challenge study-notes practice-plan \
  path-lesson my-tasks procedure-update alignment procedure-work notifications viewer-controls phone-access \
  page-sheets page-autosave page-drafts editor-toolbar editor-suggestions optional-views
do
  python3 "web/scripts/$feature-smoke.py" || exit 1
done
```

The default URL is `http://127.0.0.1:5173`. For another local Vite port set `SET_WEB_TEST_BASE`. The web job in `.github/workflows/ci.yml` pins Playwright and also checks the Copilot controls and viewport.

### Workspace UI conventions

Start with the task a person or an agent needs to complete. Use the same terms in the app, the API and setup guides.

- Lead with one title and a specific action. Keep the existing layout when it works. Remove repeated headings, subtitles, promotional text and instructions that restate a label.
- Put common choices first. Show real previews and progress in place. Keep advanced options within reach. Show permissions, costs and irreversible effects **before** someone commits.
- In an empty view, offer the first available action for that role. During a wait, identify the pending operation. On failure, say what failed, what was saved and how to recover. Keep input intact on retry.
- Keep accessible labels and announce important changes. Check focus, zoom, long names and line wrapping on desktop and mobile. Verify both success and failure with the roles that use the feature.
- Use SET’s pixel art to show a place, a real change in status or a next step. Keep body text on a solid surface. Mark decorative art as hidden from assistive technology. Keep the same controls and status text when scenes or motion are off.
- Respect the member’s bot and celebration settings, reduced motion and forced colors. Let motion settle. Show progress after SET confirms a save. A downloaded stamp is a keepsake. Use saved records for completion checks.
- Keep agent previews separate from sends. A new question may reuse checked source IDs. Start with an empty draft, verify access again and require an explicit recipient if access changed. Keep replies as plain text.

#### Writing tools for Codex

Check installed skills first. Use Taste Copywriting (included in `design-taste-frontend`) and UX Interface Design for product work. Use STE80 for setup guides and UX Writing for complex errors, permissions and accessibility. Finish with Impeccable `clarify` and `distill` on the rendered screens.

The project includes [STE80 Humanizer](https://github.com/Dodaios/ste80-humanizer/tree/cec946b5cd81ebe39f90b7a308c5f8d0e9419791) and [UX Writing](https://github.com/content-designer/ux-writing-skill/tree/98cacde4ba2dd10ed28df43a8d53eef1e321c539) in `.agents/skills`. Each includes its MIT license. The checkout omits upstream build files and demos.

If UX Interface Design is missing, install the [pinned copy](https://github.com/stolinski/s-stack/tree/3cc9e7c22e7e1039297ac6aa98923dc1ac963351/skills/ux-interface-design) locally from the repository root. Keep it out of commits.

```sh
python3 "$HOME/.codex/skills/.system/skill-installer/scripts/install-skill-from-github.py" \
  --repo stolinski/s-stack --ref 3cc9e7c22e7e1039297ac6aa98923dc1ac963351 \
  --path skills/ux-interface-design --dest .agents/skills
```

#### Implementation and checks

- Reuse `.set-view` for scrolling views, `.set-display` for page titles and `.set-btn`, `.set-btn-primary`, `.set-btn-ghost` and `.set-input` for controls. Pair `bg-set-accent` with `text-set-on-accent`. Both palettes and the font stacks live in `web/src/index.css`.
- Keep route titles and active navigation in `web/src/lib/workspaceNavigation.ts`. Give icon buttons an accessible name. A parent can use `useControlHints` with `data-hint` on child controls to share hover timing, immediate keyboard hints and Escape dismissal.
- Keep reading preferences outside the editor document. Only text size and spacing belong in local storage. Check that changing them preserves the reading position and sends no page edits.
- In notebook chat, omit the session ID on the first request. Match numbered references to the final response's citations and the current notebook's sources. Render source text as plain text. Retrieval alone does not establish that the answer cites a passage.
- Run `python3 web/scripts/workspace-design-smoke.py` against loopback Vite. It checks role-specific actions, retry after a failed request, focus restoration, search dismissal, both themes and phone widths down to 320px. Set `SET_DESIGN_SCREENSHOTS` to an output directory outside the checkout to capture four synthetic views. No sign-in or service credentials are needed.
- Check scene selection, a lesson jump and a saved milestone with the `home-learning`, `path-lesson` and `daily-challenge` browser scripts. Run `workspace-bot` for portrait previews and downloads. Run `inbox` and `workflows` for assignments, source checks, replies and access changes.
- Run `python3 web/scripts/connections-smoke.py` for agent setup, task selection, assignment retries and key revocation. On a separate fresh, seeded disposable database, run the API and MCP suites in CI order. They verify target permissions and a full assignment with a real page lookup.
- Run `python3 web/scripts/workspace-links-smoke.py` and `python3 web/scripts/home-learning-smoke.py` on the same Vite server. These simulate sign-in, workspace choice, unavailable links, a one-step preview, deliberate sends, paused agents, permission checks, key testing and revocation. The second script uses Chromium and WebKit. Use the disposable API and MCP suites to verify the server enforces those boundaries.
- Run `python3 web/scripts/notebook-work-smoke.py` for the recent list, workspace changes, read-only and delegated controls, long source reading, retries and lost creation replies. Use `python3 web/scripts/notebook-citations-smoke.py` and `python3 web/scripts/reading-preferences-smoke.py` to check the shared reader controls.

## Account and role tests

On a fresh disposable Community stack with local registration open and no mail provider, run
`SET_DISPOSABLE_TEST=1 SET_TEST_PORT=8080 python3 web/scripts/access-smoke.py` using the isolated loopback port.
This writes three synthetic accounts, a workspace, memberships and a custom role, exercises suspension, restoration, removal and ownership transfer, then resets a test password.
The Cloud smoke suite uses the local mail fixture to verify owner-requested resets and role isolation.

For custom-domain signup and recovery, run `SET_DISPOSABLE_TEST=1 bash scripts/ops/signup-smoke.sh community` and repeat with `cloud` in a second fresh checkout without an environment file. Use free loopback ports 24687–24690. The fixture captures synthetic mail in the disposable container, fails one delivery and expires one synthetic link in that project's database. The Cloud run verifies that signup stays closed and seeds existing accounts only inside the test container.

## Standalone relay

To test the [independent operator](docs/CLOUD_RELAY.md#run-your-own-relay), use a disposable checkout with an unused project name, volume and loopback port. The smoke test uses synthetic requests with local Host headers. It needs no external DNS, certificates, accounts or mail. Use a private shell with tracing disabled.

```sh
export SET_RELAY_PROJECT=set-relay-test SET_RELAY_EDGE_PORT=18792
export SET_DISPOSABLE_TEST=1 SET_TEST_PORT="$SET_RELAY_EDGE_PORT"
node --test scripts/ops/relay.test.mjs
node scripts/ops/relay.mjs host up relay.example.test
node scripts/ops/relay.mjs host code | node scripts/ops/standalone-relay-smoke.mjs
node scripts/ops/relay.mjs host stop
```

For the [operator switch](docs/CLOUD_RELAY.md#connect-your-private-workspace-or-switch-during-an-outage), start in a fresh pinned checkout with `bash scripts/init-env.sh`. Run `SET_DISPOSABLE_TEST=1 python3 scripts/qa/relay/failover.py` with Docker Compose, Node 22, Python 3 and OpenSSL. It builds the images, creates a private network with two operator volumes, a temporary test CA, local DNS and two fictional workspaces, and stops its project on exit. It publishes no ports. Only the synthetic owner pairs each workspace. Times include connector recreation and client checks, and exclude initial builds and human response time.

For the offline variant, prepare and independently verify a [recovery kit](docs/CLOUD_RELAY.md#prepare-an-offline-recovery-kit) for Linux amd64. Use an amd64 Docker host with Compose support for `!reset` and at least 4 GiB of spare memory.

```sh
SET_DISPOSABLE_TEST=1 python3 scripts/qa/relay/failover.py --kit ../set-relay-kit
```

The rehearsal builds its test environment while online. After the outage it boots a separate Linux VM with an empty Docker engine. The VM has no default route, registry access, host mounts or host Docker socket. Only the kit goes into the recovery host. The measured recovery time includes software emulation, startup, both new pairings and client checks. The guest volume survives a relay container restart and goes away with the disposable VM.

Use `web/scripts/signup-smoke.py` and `web/scripts/cloud-recovery-smoke.py` on loopback Vite. They cover local password signup, blocked hosted signup with stale metadata, account recovery and Relay access. Set `SET_DESIGN_SCREENSHOTS` to a private folder outside the checkout for desktop and phone screenshots. The scripts intercept API requests. Use the [isolated server and browser checks](docs/CLOUD_LAUNCH.md#exercise-locally) for the end-to-end test.

## Desktop confirmation

Run `cd companion && uv run --frozen python -m unittest` with Python 3.11 or newer. All desktop operations use a fake driver. Do not point live companion tokens at synthetic tests. The disposable training smoke covers server claims, access, stopping tasks and revocation. See [desktop consent](PLAN.md#phase-4--agent-computer-use--live-linux) before upgrading.

## Training imports and practice

Import and draft routes require editor or owner access and Learning Paths enabled. Treat source text as data. Prepare recall for newly uploaded structured lessons in the browser. Show editable questions before saving. Preserve imported answers and never regenerate removed questions on resume. `GET /api/paths/:id/revision-preview` reads current lessons and warnings without changing the source. A revision creates independent pages only when published. The clone API and MCP tool `clone_learning_path` share the original pages.

Use the following routes under `/api/spaces/:spaceId/training`. Generate one UUID `requestId` per draft. For a batch, call preview once per document in the chosen order. Apply the combined result only if every preview succeeds. Preserve the same ID and existing edits when appending to a draft. Keep the document labels in the open editor as lessons move or split. Exclude this mapping from saves and publication. The 40-lesson and 200,000-character limits apply to the combined path.

| Request | Behavior |
|---|---|
| `POST /preview` | Send one multipart file. Review the extracted text and warnings before publishing. |
| `GET /paths/:pathId/editions/:editionId/package` | A workspace member can download the selected edition and its local media as a ZIP. |
| `GET /drafts` and `GET /drafts/:requestId` | List the caller's private draft metadata or retrieve one draft, including its `version`. |
| `PUT /drafts/:requestId` | Send `title`, `description`, `lessons`, `warnings` and the boolean `revision`. Omit `version` for the first save. Send the last saved version for edits. Blank fields are allowed. |
| `DELETE /drafts/:requestId?version=N` | Discard the saved version. The request ID stays reserved so late saves cannot restore it. |
| `POST /import` | Send `requestId`, title, description and reviewed lessons. For a saved draft include its `version` as `draftVersion`. Publication removes the draft content and creates the pages and unassigned path in one transaction. |

The browser requests `activity: "auto"` by default when creating a path. Omitting this key skips game generation. The choice applies to creation and is separate from a saved draft. A successful import returns `path` plus either `game` or `gameError` when requested. Keep the path in both cases. See [training games](docs/H5P_STUDIO.md#training-games) for supported formats, agent calls and retries.

Keep local game inference outside database transactions. The server checks the source again before review and before saving the game. Tests for `game-builder`, `game-ollama`, `game-coach` and `game-review` use synthetic inputs without pulling a model. Run `web/scripts/local-games-smoke.py` against Vite to exercise owner controls. Do not set `SET_LOCAL_GAME_SPACES` for general smoke tests.

For **Compare versions**, use the editor-only revision preview and compare the replacement locally. Pass only the selected lessons to a fresh import. Keep existing pages, assignments and learner records intact. Exercise the flow with `web/scripts/sop-changes-smoke.py`.

Scheduled practice cards can include a `mode`. Use `retry` for an optional hint, `guided` for help before recall and `apply` for a workplace example. Default to ordinary recall. The server derives this from consecutive self-ratings and clears it on undo. Cues, typed responses and private replays never count as additional scheduled ratings.

Training previews opt in to rich DOCX and PPTX extraction in the isolated reader. It uses presentation order and omits hidden slides and speaker notes. Page drafts retain the text extraction path. PDF extraction remains text-only. Review any skipped content before assigning a course.

Keep the optional `assets` array with a private draft. Each item has a SHA-256 `id`, `name`, `mime` and base64 `data`. A lesson may include a matching `content` tree. Never trust either projection supplied by a client. Publication needs file upload permission when media is present. Stage referenced files privately and activate them with the path transaction. Retry with the same request ID and body. See [course packaging](docs/CONTENT_API.md#portable-course-files) and the [disposable browser test](scripts/qa/procedure-change/portable.py).

Each nonblank CSV or TSV row after the header creates one lesson. Save as UTF-8. Use `Lesson title` and `Lesson text` plus optional `Lesson note`. Include both `Question` and `Answer` columns together and fill both or neither for each row. Quoted cells can contain separators, line breaks and doubled quotes. The filename supplies the initial path title. Preview as learner renders the draft locally without loading media, following links, publishing pages or saving answers.

After a lost response, retry the identical request under the same account and workspace. On HTTP 409, check the saved draft and Learning Paths. Preserve conflicting edits under a fresh UUID only if the author wants a separate copy. Never retry a stale delete with a newer version automatically.

Read the learner's queue with `GET /api/spaces/:spaceId/practice`. Append `?path=<uuid>` for one path. Its counts, next review and cards cover only that path. `otherDue` counts questions due elsewhere in the same workspace. The same rating version works in both lists. Send `index`, `pageId`, `version` and `rating` to `POST /api/paths/:id/practice`. Retry a lost response unchanged. On HTTP 409, refresh the queue. Keep typed answers local. Show review times from the confirmed `dueAt` response. In the session recap, replace a previous rating for the same path and step when a question returns. Extra practice uses completed steps from the authorized path detail response. It has no rating endpoint or review token. Recheck the scheduled queue when this local session ends. Copilot and MCP expose personal practice counts and the next review time through `list_my_tasks`. Keep assignments (`paths`) separate from voluntary courses (`started`, omitted when empty). For a lesson link use both the path ID and the zero-based step index. One page can appear in multiple paths or multiple times in one path.

The daily challenge at `/practice?view=challenge` takes up to five questions from the current batch of twenty due cards, favoring Again and shorter intervals. It accepts the same optional path filter. Only scheduled answers write ratings. Replays and reordering a 3–6 step answer are local practice. Completion alone stays Learning in the personal graph. Current review needs take priority over past results. See `server/src/study/mastery.ts` for the evidence rules.

Use `GET /api/spaces/:spaceId/practice/plan` to read the learner's schedule. Add `path=<uuid>` to scope the plan, `filter=again` for the latest Again ratings and `page=N` for 20 items per page, starting at 1. The counts cover the full scope before filtering. Rehearsal on this screen has no write step. Keep answers, ratings and notes out of task previews and tool results.

Use `GET /api/spaces/:spaceId/study-notes` for the signed-in member's 100 most recent notes. Add all three parameters `path=<uuid>&index=<zero-based step>&page=<uuid>` for one note. To save, `PUT` to the same route without query parameters. Send `pathId`, `index`, `pageId`, `text` (up to 4,000 characters) and `version` from `note?.version ?? emptyVersion ?? null`. Empty text deletes the contents. Retain the returned version even after deletion. Retry unchanged after a lost response. On HTTP 409, keep the local text and fetch the latest note for the user to compare before replacing either version.

When Learning Paths is enabled, authenticated `GET /api/pages/:id` responses can include `page.lessons`. Each entry gives the path ID (`pathId`), title, zero-based `index`, step count (`total`) and the current member's `assigned` and `done` flags. Keep repeated positions separate. Opening a page does not mark any step complete.

Roster matching uses the existing workspace member list in the browser. Send only IDs and dates to `PATCH /api/paths/:id/assign`. Include the last read `expected: { assignees, dueDate }` along with the new values. Retry the same payload after a lost response. If a different edit won, reload the roster on HTTP 409. Omitting `expected` is supported for older clients.

For an owner or editor, `GET /api/paths/:id/progress/all` returns `members`, the step count `total`, and `lessonCompletions`. Each number is the completed count for that step among current members on the saved roster. Use `members.length` as the denominator. Do not apply a pending selection or the learner list filter.

### Approved lessons

Use [the operator workflow](docs/PROCEDURE_CHANGES.md#operator-workflow) with synthetic data only. The editor's personal `GET /api/paths/:id/procedure` gives the current ordered sources. A proposal sends either `markdown` for a single lesson, `lessons` in path order with `pageId`, `markdown` and optional `recall`, or a previously approved `restoreEditionId`. To append to an existing release, pass the full list with `append: true`. Optional `formats` accepts `studyguide`, `audio`, `flashcards` and `quiz`. Only the server constructs formatted snapshots. Any change to a source, proposed wording, selected study materials, assignments or decision forms needs a new preview.

For a learner's own `PUT /api/spaces/:spaceId/procedure-tasks/:releaseId`, send `{"stage":"ack","index":0}` for the first lesson. Acknowledge subsequent positions in order. The index is optional for a single lesson. After a lost response, repeat the same request. Preserve each release's lesson receipts separately from edition history and never send an acknowledgement on a learner's behalf.

Run `SET_DISPOSABLE_TEST=1 SET_TEST_PORT=8080 python3 scripts/qa/procedure-change/lessons.py` only on an isolated local stack. It writes synthetic data. See [the benchmark guide](scripts/qa/procedure-change/README.md) for setup and coverage.

### Additional regression checks

On the same disposable stack, `SET_DISPOSABLE_TEST=1 SET_TEST_PORT=8080 node server/training-game-smoke.mjs` creates synthetic users and OAuth grants, tests read and write permissions, imports a procedure, retries draft generation and explicitly publishes one game. Adjust the port to your isolated loopback binding. It needs local registration and MCP, with no external provider.

The browser checks for imports, previews, personal notes and the review plan use the synthetic Vite setup above. The separate `server/learning-path-smoke.mjs` covers imports, private drafts, revisions, study notes and practice. It writes fictional accounts, pages, assignments, progress, personal notes, ratings and an activity. Follow the disposable instance instructions in `AGENTS.md` with local registration open, `SET_DISPOSABLE_TEST=1` and `SET_TEST_PORT` set to the isolated loopback port. Never run it against a shared server.

For a timing check, also set `SET_TEST_REAL_REVIEW=1` on that command and allow about ten minutes. Keep the local clock and database clock in sync. It checks that a real “Again” review stays hidden until due, appears once, survives a late retry and can be rescheduled for one day. This optional check runs outside the fast CI suite.

## Finding issues

Look for the `good first issue` label. The docs (`web/src/views/DocsView.tsx`) and the
smoke suite are great places to learn the surface area fast.

## License

By contributing you agree your work is released under AGPL-3.0.
