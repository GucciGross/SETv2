# Contributing to SET

Thanks for helping build the open-source Knowledge + Learning OS.

## Setup

    docker compose up -d db redis
    cd server && npm install && npm run dev   # API on :4000
    cd web && npm install && npm run dev      # UI on :5173

## Before opening a PR

- Use Node 22 and the committed lockfiles.
- `(cd server && npm ci && npm run typecheck && npm test && npm run build)`
- `(cd web && npm ci && npm test && npm run build)`
- `python3 scripts/ops/check-credential-boundaries.py` and `git diff --check`
- New endpoints need coverage in `server/smoke.mjs` (run once against a fresh database).
- No emojis in product UI or docs (we use Lucide icons).
- Describe features in SET's own words; avoid comparisons to other products.

## Workspace browser tests

Run Vite on loopback from the web directory with `npm run dev -- --host 127.0.0.1 --strictPort`. In a separate shell with Python Playwright, Chromium and WebKit installed, run the relevant scripts from the repository root. The browser tests use synthetic HTTP responses and need no account, database or AI provider.

```sh
for feature in workspace-search learning-paths training path-lesson my-tasks notifications viewer-controls \
  page-sheets page-autosave editor-toolbar editor-suggestions optional-views
do
  python3 "web/scripts/$feature-smoke.py" || exit 1
done
```

The default URL is `http://127.0.0.1:5173`. For another local Vite port set `SET_WEB_TEST_BASE`. The web job in `.github/workflows/ci.yml` pins Playwright and also checks the Copilot controls and viewport.

## Training imports and practice

Import and draft routes require editor or owner access and Learning Paths enabled. Treat source text as data. Keep suggestions in the browser until the editor accepts them. `GET /api/paths/:id/revision-preview` reads current lessons and warnings without changing the source. A revision creates independent pages only when published. The clone API and MCP tool `clone_learning_path` share the original pages.

Use the following routes under `/api/spaces/:spaceId/training`. Generate one UUID `requestId` per draft. For a batch, call preview once per document in the chosen order. Apply the combined result only if every preview succeeds. Preserve the same ID and existing edits when appending to a draft. The 40-lesson and 200,000-character limits apply to the combined path.

| Request | Behavior |
|---|---|
| `POST /preview` | Send one multipart file. Review the extracted text and warnings before publishing. |
| `GET /drafts` and `GET /drafts/:requestId` | List the caller's private draft metadata or retrieve one draft, including its `version`. |
| `PUT /drafts/:requestId` | Send `title`, `description`, `lessons`, `warnings` and the boolean `revision`. Omit `version` for the first save. Send the last saved version for edits. Blank fields are allowed. |
| `DELETE /drafts/:requestId?version=N` | Discard the saved version. The request ID stays reserved so late saves cannot restore it. |
| `POST /import` | Send `requestId`, title, description and reviewed lessons. For a saved draft include its `version` as `draftVersion`. Publication removes the draft content and creates the pages and unassigned path in one transaction. |

After a lost response, retry the identical request under the same account and workspace. On HTTP 409, check the saved draft and Learning Paths. Preserve conflicting edits under a fresh UUID only if the author wants a separate copy. Never retry a stale delete with a newer version automatically.

Read the learner's queue with `GET /api/spaces/:spaceId/practice`. Append `?path=<uuid>` for one path. Its counts, next review and cards cover only that path. `otherDue` counts questions due elsewhere in the same workspace. The same rating version works in both lists. Send `index`, `pageId`, `version` and `rating` to `POST /api/paths/:id/practice`. Retry a lost response unchanged. On HTTP 409, refresh the queue. Keep typed answers local. Extra practice uses completed steps from the authorized path detail response. It has no rating endpoint or review token. Recheck the scheduled queue when this local session ends. Copilot and MCP expose personal practice counts and the next review time through `list_my_tasks`. Keep assignments (`paths`) separate from voluntary courses (`started`, omitted when empty). For a lesson link use both the path ID and the zero-based step index. One page can appear in multiple paths or multiple times in one path.

When Learning Paths is enabled, authenticated `GET /api/pages/:id` responses can include `page.lessons`. Each entry gives the path ID (`pathId`), title, zero-based `index`, step count (`total`) and the current member's `assigned` and `done` flags. Keep repeated positions separate. Opening a page does not mark any step complete.

Roster matching uses the existing workspace member list in the browser. Send only IDs and dates to `PATCH /api/paths/:id/assign`. Include the last read `expected: { assignees, dueDate }` along with the new values. Retry the same payload after a lost response. If a different edit won, reload the roster on HTTP 409. Omitting `expected` is supported for older clients.

The `web/scripts/training-smoke.py` check uses the synthetic Vite setup above. The separate `server/learning-path-smoke.mjs` covers imports, private drafts, revisions and practice. It writes fictional accounts, pages, assignments, progress, ratings and an activity. Follow the disposable instance instructions in `AGENTS.md` with local registration open, `SET_DISPOSABLE_TEST=1` and `SET_TEST_PORT` set to the isolated loopback port. Never run it against a shared server.

For a timing check, also set `SET_TEST_REAL_REVIEW=1` on that command and allow about ten minutes. Keep the local clock and database clock in sync. It checks that a real “Again” review stays hidden until due, appears once, survives a late retry and can be rescheduled for one day. This optional check runs outside the fast CI suite.

## Finding issues

Look for the `good first issue` label. The docs (`web/src/views/DocsView.tsx`) and the
smoke suite are great places to learn the surface area fast.

## License

By contributing you agree your work is released under AGPL-3.0.
