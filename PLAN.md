# SET v2 product roadmap

Active · Updated December 29, 2026

## Connected knowledge

A field inspection changes the instructions for a sample. Follow the [worked example](docs/FIELD_SCHOOL_VERIFICATION.md) or [repeat it on disposable Community installations](scripts/qa/connected/README.md#run-the-employee-agent-example). The [standalone acceptance matrix](docs/STANDALONE_ACCEPTANCE.md) identifies the tested build and the checks that still need a device or deployment.

| Area | Status | What the check establishes |
| --- | --- | --- |
| Notes and capture | Verified locally | Start with a private note. Capture from any of the four surfaces. Review a nested Markdown or Markdown & CSV import, keep both copies or skip matches, undo eligible imports and export original attachments. |
| Evidence and learning | Verified locally | Share one exact passage. Trace the reviewed observation to a procedure suggestion, owner approval, assignment and separate learner submission. Check the resulting H5P source, canvas card and issue. A later change flags affected work and withholds stale recall. |
| Human and agent work | Verified locally | Check named grants, send a manual handoff, inspect the receiving agent’s evidence, decide as a person, and recover from lost replies, restarts or revocation. The [versioned client](docs/AGENT_WORKFLOW.md) uses HTTP and MCP. |
| Local operations | Verified locally | Start fresh, upgrade from `v2.2.0-rc.1` through migration 200, restore to separate empty storage, reject damaged backups and compare the original records after restart. |
| Native access and portability | Partial | Phone browsers, client tests, the generated iOS project and JavaScript bundle passed. Signed devices, operator-specific storage and live infrastructure need separate acceptance. Import preserves compatible text, tables and files. Some source formats have no equivalent. |
| Release and interoperability | Future | Validate signed builds on physical devices. Rehearse each deployment’s recovery and permissions. Test any independently built consumer in its own approved environment before enabling it. |

The [earlier workspace checks](docs/CONNECTED_WORKSPACE_VERIFICATION.md) cover the base surfaces, research and local provider outage. Keep the release gates below separate from local candidate results.

## Learning and authoring

| Milestone | Status | What users can do |
| --- | --- | --- |
| First workspace | Verified on a disposable server | Start with an empty workspace. Create a page from Home or preview a set before adding it. Recover the same page if the first reply is lost. |
| Guided writing | Verified on a disposable server and in browser role tests | Choose Write a page, then New page. See who can read a new page in a Vault or a team workspace, even with hints off. The guide closes when the editor opens. |
| Starter sets | Verified on a disposable server and in browser tests | Preview all pages, including database rows. Keep Simple or Studio selected. Add optional tasks and undo a completion. |
| Training setup | Verified on a disposable server | Turn on Learning Paths from Quick guide. Use the keyboard to open the path list. Try a question with the lesson hidden, then save and reopen a private draft. |
| Web workspace | Verified locally | Resume the same lesson from Home, My Tasks or Inbox. Check a shared task without losing page formatting. Find notebook sources by title and retry failed indexing when the source text is available. |
| H5P authoring | Checked at phone width | Save lesson metadata after a validation error. Publish becomes available once the draft is saved and stays disabled during unsaved edits. |
| Mobile preview | Expo Go passed on Android 13, Android 15 and the [iPhone simulator](docs/ROADMAP_RESULTS.md#ios-release-checks) | Finish both demo lessons. Create, edit and reopen a demo page. Preview a live lesson, open the same step in the browser and return to updated progress. Scheduled checks stay separate. |
| Live lessons on the phone | Verified on a disposable server and in a browser preview | With a personal sign-in, mark an assigned text lesson complete online. Home shows the next lesson by name. Activities, checks and paired-device decisions stay in the browser. |
| Native iOS acceptance (MOBILE-02) | [Simulator workflows and unsigned archive passed](docs/ROADMAP_RESULTS.md#ios-release-checks) | Verify [lesson completion and recovery](mobile/README.md#live-lesson-progress), sharing, offline drafts, access changes and notifications with a signed build on iPhone and iPad. |

**MOBILE-02 remains open.** Check [the final distribution signatures](mobile/README.md#ios-release-checks) and complete the [physical device checklist](mobile/README.md#device-acceptance). Record the build, device, OS and result for each workflow.

See the [first workspace checks](docs/ROADMAP_RESULTS.md#first-workspace), [workspace and mobile results](docs/ROADMAP_RESULTS.md#workspace-and-mobile-checkpoint) and [six outstanding external trials](docs/ROADMAP_RESULTS.md#external-trials).

## Company knowledge and enterprise accounts

| Workflow | Available now | Next check |
| --- | --- | --- |
| [Company knowledge](docs/COMPANY_KNOWLEDGE.md) | Tag pages and sources. Find the approved edition. Suggest a change with its source and let an owner review it. | Test a real team’s procedure change with separate reviewers and learners in the authorized trials. |
| [Agent setup and handoffs](web/public/SET-AGENT.md#set-up-a-workspace) | Preview pages, notebooks and a course in an existing workspace. Apply once and hand off work between separate connections. | Check the chosen clients against the published HTTP and MCP contracts before granting production access. |
| [Voice memos](docs/VOICE_MEMOS.md) | Import a recording or transcript. Create selected pages, notebooks, training drafts and SOP suggestions. Keep other requests on a checklist. | Verify the chosen Plaud account and transcription provider with an approved test recording. |
| [Enterprise accounts](docs/ENTERPRISE.md) | An operator provisions a company address. Owners can set up workspaces without checkout. Export monthly usage for separate invoicing. | Verify wildcard DNS, TLS, setup mail and invoice reconciliation on authorized Cloud infrastructure. |

See the [tests and remaining limits](docs/ROADMAP_RESULTS.md#company-knowledge-and-enterprise-accounts).

---

## Principles (non-negotiable)

1. **No detection evasion — ever.** We do not build fingerprint spoofing, captcha
   bypass, or stealth tooling. Web access goes through legitimate APIs
   (Firecrawl/Tavily/Brave), with polite rate limits, caching, and robots.txt
   respect. When a site walls us off, the research run says so in the report.
2. **Visible action only.** The teaching agent never acts headless or in the
   background. When it drives a browser, the user watches every action on
   their own screen, with a visible indicator — like a human teacher sitting
   next to them.
3. **Consent-shaped control.** Any browser/desktop control is installed
   deliberately by the user, paired to their own instance with a revocable
   token, and can be killed at any moment.
4. **Outputs are SET artifacts.** Research lands in notebooks/pages with real
   citations — searchable, chat-able, flashcard-able — not chat blobs.

---

## Phase 0 — Copilot chat SSE path — ✅ RESOLVED (not an app bug)

**What we chased:** chat replies that appeared with zero server-side runs,
`create_notebook` "successes" with notebook IDs that didn't exist in the DB,
transcripts that accumulated across fresh browser sessions.

**Root cause:** the QA harness itself. It orphaned headless Chromium processes
on every run (`terminate()` killed only the launcher parent; Chrome forks).
Screenshots and CDP connections from later runs were contaminated by long-lived
orphan pages that accumulated stale chat state — the "ghost" was our own
leftover browser. Verified by killing all orphans: the popup then behaved
honestly (no fabricated replies; pending spinner; no server run).

**Evidence the app path is healthy:**
- Real user chats produce `agent_runs` rows + real DB writes (e.g. the
  "Green Bay Packers" notebook, run row 5d90bce9).
- Direct engine E2E (POST /agent/run) creates notebooks for real.
- Server now logs `[copilotkit] <method> <path>` per runtime request plus
  `[set-agent]`/`[engine]` entry lines — permanent observability for this path.

**Known QA-harness limitation (not an app bug):** in headless Chromium, the
CopilotPopup's submit (Enter or send button) doesn't dispatch a run — works on
real devices. Full GUI chat-loop testing needs a headed browser or a fix in
synthetic-event delivery; tracked as a harness TODO, not product work.

---

## Phase 1 — Deep Research v1  · next

**Current behavior after migration 157.** New research is private by default.
Choose a workspace notebook at launch to publish sources, a page and the
optional study deck. In a private run choose **Save to collection** after
reviewing the evidence. The collection's grants then govern the report.
See [citation checks and access](docs/SHARED_KNOWLEDGE.md#checking-research-evidence).
The design below describes the workspace notebook option.

A long-running research job (not a chat turn) that produces a cited notebook.

**Architecture:**

```
User question (notebook or dashboard)
   │
   ▼
[Planner agent]  → research outline: sub-questions, source-quality bar
   │
   ▼
[Research loop]  (background job, 50+ steps allowed)
   │   search web (Firecrawl) → select → fetch as markdown
   │   → ingest each page as a notebook SOURCE (chunks + citations)
   │   → re-plan: what's still unanswered? → more searches
   ▼
[Synthesizer]  → report page with [[wiki links]], every claim cites a chunk
   │
   ▼
Notebook: sources indexed · report page · study deck auto-available
```

**Why this shape:** writing results into the existing `sources`/`chunks`
pipeline makes `search_knowledge`, citations, and study-material generation
work on research output for free.

**Recovering a run.** The run view polls for progress. Choose **Resume research**
after an interruption. A worker with an active claim keeps its place. A stopped
worker can resume from its outline, findings and captured pages within the
original deadline and page allowance. After synthesis, reopening the run
continues indexing even after the collection deadline. The server reuses
completed chunks when the embedding model matches.

Migration 151 separates private work in `research_jobs` and `research_captures`
from the visible timeline in `research_runs`. A confirmed cancellation clears
private work and rejects delayed writes. Publication commits sources, chunks,
report and requested study deck together. If publication wins the race, cancel
returns a conflict. Jobs from before migration can resume indexing when a
draft exists. Older interrupted collections have no reliable deadline.
See the [local restart test](scripts/qa/research/README.md).

**Server work:**
- `server/src/research/` — planner/worker/synthesizer + `research_runs` table
- Firecrawl client (`firecrawl_search`, `scrape` → markdown) + plain-fetch fallback
- Settings: BYOK providers UI (like AI providers), incl. self-hosted Firecrawl URL

**Web work:**
- "Deep research" action in NotebookView + dashboard
- ResearchRunView: live outline, sources streaming in, final report

**Self-hosted fetch stack (no cloud keys):** SearXNG (search) + real Chrome
over raw CDP (`chromedp/headless-shell`, the browser-harness pattern — no
Playwright in the primary path; optional Playwright/Firecrawl-compatible
fallbacks via env/settings). Extraction: trafilatura with a crude-text
last resort, including open shadow-root content.

**Report styles & visuals:** Simplified Technical English is the default style;
professional / executive / study-notes styles and per-workspace custom
templates (Settings → Deep Research) are selectable at launch. Reports include
charts (`set:chart` specs rendered server-side), markdown comparison tables,
and a sourced picture gallery. Finished runs generate flashcard/quiz decks in
one click from their ingested sources.

**Run limits:** time limit is user-set — 5 minute minimum, 25 minute default,
up to 72 hours for deep multi-day runs (rounds scale with budget). Reports are
written in Simplified Technical English (ASD-STE100 style: short active
sentences, plain words, concrete facts, citations preserved); existing reports
can be re-written on demand via the run view's "Plain-English rewrite" button.

**Model requirement:** the crew loops on tool calls — use a tool-calling-capable
chat model. Spaces can set a research-only model in Settings → Deep Research
(`chatModel` override) without changing the copilot's default. Vision-tuned or
weak-function-calling models produce malformed tool args and stall runs.

**Guardrails:** per-domain rate limit (default 1 req/2s), robots.txt respected,
max pages per run (default 40, configurable), full run log kept for transparency.

## Phase 2 — Show-me teaching companion (browser-harness + cua) · *v1 slice live*

Teach by demonstrating **in the user's own browser/desktop**, live. The
companion stack (user-installed, always-visible, revocable):

- **browser-harness** (github.com/browser-use/browser-harness) — attaches the
  SET copilot to the user's real browser over a single CDP websocket: real
  logins, real profile, self-healing helpers the agent writes itself
- **cua-driver** (github.com/trycua/cua) — native-app teaching beyond the
  browser via OS accessibility (macOS AX / Linux AT-SPI / Windows UIA);
  the same driver we already use for SET's own GUI QA
- Platform harnesses as they mature: windows-harness, macos-harness,
  browser-harness-tui (operator view), and video-use (agents that can watch
  and reason over video — lecture capture as a source)
- Pairing: deliberate install + revocable token against the user's own
  instance; foreground only, visible indicator, hard stop; never silent

**Shipped (v1):** pairing tokens (Settings → Companion, revocable), teach-task
queue, `demo_on_screen` copilot tool, and the local companion agent
(`companion/` — uv, attaches to the user's real Chrome over CDP; visible
navigate + highlight + caption only, no clicks/edits/background). Verified
E2E. **Next:** external-site demos, narration audio, cua-driver for native apps.

## Phase 3 — Desktop teaching companion · *v1 live (Linux)*

cua-driver native automation for teaching desktop apps — same companion, new
task kind: launch a native app, find the element in the OS accessibility tree,
glide the visible agent cursor onto it, caption via desktop notification.
Copilot tool: `demo_native_app`. Visible actions only — never clicks or edits.
**Verified E2E** on Nemo (GTK/AT-SPI); requires the user to run `cua-driver
serve` on their machine. Original scope notes:

- Per-OS installer, OS accessibility permissions (macOS AX, Linux AT-SPI, Windows UIA)
- Explicit per-session consent (like screen sharing), always-visible action,
  hard off switch; never installed silently, never acts unfocused
- Scope-limited: teach/demonstrate workflows the user asks for
- Big surface — only build with Phase-2 usage data justifying it

## Phase 4 — Agent computer use · *live (Linux)*

The copilot sees and (with explicit opt-in) drives native desktop apps through
the user's companion + cua-driver: `screen_capture` (annotated element index +
screenshot with vision routing), `screen_act` (click/type/key/scroll, each
followed by a fresh capture), layered consent (observe-only by default;
`SET_ALLOW_INPUT=1` per machine; revocable pairing; workspace-level approval
gate). Follow-ups shipped 2026-08-26: capture history gallery (every persisted
screenshot = reviewable activity log), companion doctor (`--doctor`) +
heartbeat surfaced in Settings → Companion. For desktop use, run the companion
in an interactive terminal. Confirm the window ID locally and focus it within
eight seconds. Missing, ambiguous or changed windows require selection again.
The driver must report the process ID and foreground window. On X11, install
`xprop` if the driver omits focus. No verified focus means no capture or input.
Input requires the same requester and a prior capture of that exact window.
Press Ctrl+C to quit. **Settings → Companion → Stop pending work** cancels
queued and running tasks across devices. Revoking a token also clears queued
tasks and stops its claims. A command already delivered to the OS cannot be
recalled. Upgrade the companion and server together.

## Phase 5 — Hosted cloud + LLM proxy billing · *step 1 live*

For separately invoiced companies, use the [operator workflow](docs/ENTERPRISE.md#provision-a-customer). An active enterprise account covers its workspaces without a Stripe subscription or prepaid AI credits. Owners can still set usage caps. The self-service plans below have separate billing.

The self-host core is stable; the money path is a hosted control plane where
users don't run Docker and don't bring keys. Same images, new surroundings:

```
Hosted SET (multi-tenant: spaces + memberships + JWT already isolate data)
   │
   ├── Signup/billing (Stripe) ── free tier → Pro (metered) → Team
   │
   ├── LLM gateway (the only cloud component users touch)
   │     · platform provider row "SET Cloud" in the existing BYOK settings UI
   │     · holds real upstream keys; per-space token metering + spend caps
   │     · rate limits + hard cutoff at cap; BYOK rows keep working unchanged
   │
   └── Usage metering: gateway logs (space, model, tokens) → usage table
         → Stripe metered billing; dashboard shows spend vs. cap
```

**Why this shape:** the server already routes all model calls through
`llm/router.ts` with per-space providers — a hosted default provider is one
row, not a rewrite. Spaces/memberships/`requireSpace` already give tenant
isolation in one Postgres. The companion pairs with any `SET_URL`, so hosted
users get computer use unchanged (still opt-in, still revocable).

**Principles carried over:** hosted ≠ snooping — computer use stays opt-in
per machine; capture history gets a retention setting (auto-delete after N
days, default short); BYOK always remains the escape hatch (a space can point
at its own endpoint and bypass billing entirely).

**Build order:** (1) ✅ gateway as a thin OpenAI-compatible proxy + usage table,
platform provider seeded per space — `gateway/` service (`docker-compose.cloud.yml`,
profile `cloud`), exact token metering incl. streamed calls (usage chunk
injection), per-space monthly token/USD caps enforced with a hard 429, naive
rate limiting, usage dashboard + caps in Settings → AI Providers; verified
live against the real upstream (stream + non-stream + cap cutoff). Also ✅ (4)
capture retention controls (settings.captures.retentionDays, pruned on save,
configurable in Settings → Companion). **Remaining:** (2) Stripe checkout +
portal over the metered usage; (3) hosted deploy (compose unchanged + TLS +
backups). Open questions: region choice, model passthrough pricing vs.
margin (GATEWAY_PRICES), team-tier seat math.

---

## Explicitly out of scope

- Bot-detection evasion of any kind
- Headless/background control of user machines
- Scraping that ignores robots.txt or provider ToS
- Server-initiated access to a user's computer without a user-installed companion
