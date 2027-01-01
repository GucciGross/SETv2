# SET

SET is an open-source workspace for knowledge and learning. Write a private note, draw a process with your team, track the work it needs and turn the approved steps into lessons.

Follow the [company knowledge guide](docs/COMPANY_KNOWLEDGE.md) to tag sources, [bring in Plaud and voice memos](docs/VOICE_MEMOS.md), review SOP changes and hand work to connected agents. See the [shared knowledge setup notes](docs/SHARED_KNOWLEDGE.md) for team administration, Slack sign-in and optional self-hosted Firecrawl with SearXNG.

**SET is free to self-host.** Run it on your computer, private network or public server. You control the workspace database, files, accounts and [backups](#backups-and-upgrades). Use local access, a VPN or direct HTTPS. No billing account is required.

[SET Cloud Relay](docs/CLOUD_RELAY.md) provides optional remote access to your running installation. It does not host or back up your workspace. You can [run your own relay](docs/CLOUD_RELAY.md#run-your-own-relay) without a Cloud account. New hosted accounts and purchases are closed. [Existing account and subscription recovery](docs/CLOUD_LAUNCH.md) remains available.

**You can import documents, build interactive games and schedule practice without an AI provider.** Connect a model when you want help writing scenarios, researching sources or working with Copilot.

[Quick start](#quick-start) · [First learning path](#create-your-first-learning-path) · [Connect an agent](#connect-agents-with-mcp) · [Try the API](#try-the-content-api) · [AI and subscriptions](#ai-and-subscriptions) · [Self-hosting](#operating-set) · [Contributing](#development)

![A learner chooses what to tell a teammate who is taking over the library returns desk.](docs/assets/learning-handover.png)

## Quick start

For a dedicated private Linux VM, use the [Community VM handoff](deploy/community-vm/README.md). It covers the offline images, HTTPS-only Compose configuration, owner checks and recovery drill.

For a fresh local installation, use Git, Bash and Docker with Compose v2. On Windows, run these commands in Git Bash or WSL with Docker available.

```bash
git clone https://github.com/GucciGross/SETv2.git set
cd set
git rev-parse HEAD
bash scripts/init-env.sh
docker compose up -d --build
```

The initializer creates a private `.env` with random secrets, loopback bindings and telemetry disabled. It preserves an existing file. Compose starts the web app, API, PostgreSQL with pgvector, Redis and local search. The first build downloads local search models and prepares the H5P editor and player.

Check readiness after startup. If the check fails, inspect the service status and try again once the API has finished migrating.

```bash
docker compose ps
curl -fsS http://127.0.0.1:8080/api/ready
```

Open [localhost:8080](http://localhost:8080) and select **Create account**. Check the server address before you enter a password. Bookmark this installation for your next sign-in. You can start with **Write a private note** or [import an Obsidian vault or Notion export](docs/WORK_SURFACES.md#move-notes-in-and-out). Relay starts off.

Once the intended local accounts exist, set `REGISTRATION_OPEN=0` in `.env` and run `docker compose up -d` again. Check readiness, then open the installation in a private browser window. **Sign in** should still work and **Create account** should be gone. Standard invitations require an existing account when registration is closed.

This setup is for a trusted local machine. Read [Operating SET](#operating-set) before giving a team access. For a reproducible deployment, pin a reviewed revision and save its full SHA. The training features below were added after `v2.2.0-rc.1`.

To start writing, open **Notes** and choose **New note**. From SET, Canvas or Work, choose **Quick capture** to save a private note without leaving the current view. [Explore the workspace](docs/WORK_SURFACES.md), [check the first run and upgrade results](docs/SELFHOST_JOURNEY.md#earlier-first-run-and-upgrade) or [review the recovery tests](docs/STANDALONE_ACCEPTANCE.md).

Already have a workspace? [Reconnect and review your work](docs/SELFHOST_JOURNEY.md) from the installed iPhone or iPad app. Use a personal HTTPS sign-in for private notes and assigned issues. A saved phone pairing supports shared page tasks and lesson previews. See the [source candidate and release checks](scripts/qa/selfhost-release/README.md).

## Create your first learning path

1. **Enable Learning Paths.** An owner turns this on under **Settings → Work surfaces**. New workspaces have it disabled by default.
2. **Try the example.** As an editor or owner, open **Learning Paths → Import training → Try an example → Preview lessons**. The sample uses a library handover, so you can try the workflow without uploading company material.
3. **Review the lessons.** Check the order, headings, and proposed recall questions. Edit the answer key and use **Preview as learner**. **Save draft** keeps the import private.
4. **Choose a practice game.** Leave **Choose from the lessons** selected, choose a specific format, or skip the game. **Create path** makes the lesson pages visible to the workspace. The game stays in draft.
5. **Play before publishing.** Select **Review game**, try a wrong answer, check the correction and use the phone preview. Choose **Publish saved draft** when ready. If game creation fails, the path is still saved. Retry from **Activities → Make a game**.
6. **Assign the path.** Pick members and an optional due date. They find the assignment in **My Tasks**. Use **Team progress** to see completion by learner or by lesson.

### Get oriented

Choose where to write based on who should see the text.

- **Just me** — Select **Write a private note** when you start, or open **Notes**. Type a title and press Enter. You can choose a folder later. Giving a connection access to a note is a separate step.
- **My workspace** — Select **Home → New page** in **SET**. All workspace members can read the page as you write. This includes anyone you add to your Vault.

Select **Capture** in any workspace view to save a thought without leaving your work. It starts private. Choose **Shared Inbox** only for text everyone in this workspace can read.

Use **Canvas** for a shared diagram and **Work** for issues. The [workspace guide](docs/WORK_SURFACES.md) covers importing a Markdown vault or a Notion export, linking sources, saving evidence to memory and returning to interrupted work. Follow the [employee agent example](docs/AGENT_WORKFLOW.md) to take one cited passage through a procedure update, a lesson and a reviewed issue.

Open **Quick guide** from Home or the sidebar. Pick a workspace and a goal. You can collapse the hints, stop at any time or turn off **Show steps as I go**. Return to **Quick guide** to repeat a goal or choose **Replay tour**.

If training is off, an owner or a member with **Manage learning tools** can choose **Set up training**. Turn on **Learning Paths** and select **Open Learning Paths**.

Owners, editors and members with **Develop training** can use **Import training** to preview lessons. **Save draft** keeps them private. **Create path** shares the lesson pages with the workspace. Assignment is a separate action.

Open **Quick guide → Starter pages** to preview three linked pages and a notebook or database. Each database row also appears in Pages. **Add set and open this page** adds the entire set to the workspace. Everyone there can see it. Members with permission to set up learning content can add one set per workspace.

To try a task brief, choose **Include 2 sample tasks** before adding the set. This also requires permission to update tasks. The checkboxes appear on the first page and in everyone’s **My Tasks**. If your page task list is empty, **Preview starter tasks** opens the same examples directly. No agent connects or runs when you add a set.

Select your bot to customize its look, celebrations and reply style. Changes apply across your account by default. To keep a separate bot for one workspace, check **Only in** followed by the workspace name, then **Save bot**. You get a private copy of your saved looks and settings that follows you across devices. Choose **Use my default → Use account bot** to remove that copy and return to your account settings.

Give each connected agent a [private portrait](docs/MCP_AUTHORIZATION.md#tell-connections-apart) under **Connections → My access**. Pick a character and name to recognize its replies in your Inbox.

**Home → Scene** changes the landscape on Home and the lesson map. Choose Lookout, Bay, Orbit or Off. SET remembers that choice for this workspace in this browser. The bot editor has its own **Scene** tab for portraits.

**Inbox** shows updates, lesson deadlines, agent replies and pending Copilot decisions. Open the original chat to make a decision.

Open **Inbox → Workflows → My plan**. Choose sources and select **Run plan**. **Save choices** remembers the sources in this browser. **Pin to Home** adds a shortcut on your devices. Opening the pinned plan refreshes the selected sources without completing tasks or marking replies read.

Checkboxes in the results control which items you copy, download or ask about. A pin keeps the source list only. To change it, select **Edit sources**, run the plan and choose **Update pinned sources**. **Unpin** removes the shortcut on all your devices.

### Find the next lesson

Open **Home** in your team workspace. Your bot greets you beside the next assignment, practice review or lesson in progress. The main button returns you to the lesson. **My Tasks** has the full schedule, including procedure checks. If you land in a personal workspace, select the team on Home or use **Quick guide**. SET remembers your choice in this browser. You can also follow a shared lesson link through sign-in.

Select the step number on a multi-step lesson page to open the map. Choose another step to revisit it. Your progress stays the same until you complete or undo a step. When a milestone appears, select the stamp to download a PNG.

With Learning Paths on, **My Tasks → My learning** shows your next step, topic progress and seven days of recorded lessons, quiz submissions and procedure checks in your local time zone. Select a day for details. The optional goal stays on this device. Undoing a live completion can change the chart. A submission counts as activity even if it needs grading. Open a topic to see the source or assignment behind its current status.

**Ask an agent** previews one learning suggestion in SET. Open it directly, copy the question for an authorized client or choose **Send to Copilot** to ask in your current chat. Previewing alone makes no model request. The question requests a single tool call and leaves the agent’s existing permissions unchanged.

### Keep a procedure current

Choose **Learning Paths → Prepare update** on a path with 1–40 lessons. Review each lesson in order, including tables, checklists, pictures, audio and video. Use **Add lesson** to extend an approved procedure. Compare the changes with other approved instructions and check the affected materials and learners. Editors send the full proposal to an owner. Approval puts every lesson into effect together and pauses outdated linked paths, quizzes, flashcards, study guides, audio and games.

Use **Publish study materials** to include a study guide, narrated overview, flashcards or a practice quiz with the release. Add at least two reviewed questions with different answers for a quiz. These materials are optional. Add separate decision checks to assess understanding. **Home** resumes the first unfinished lesson. An owner can reissue an earlier edition while preserving page drafts and previous achievements.

**Home** puts required work in deadline order and shows when the next check opens. **My Tasks** keeps the full schedule and earlier assignments. In the mastery map, a score of at least 80% on the current release’s day-seven check demonstrates retention. Earlier achievements stay separate, even when an owner restores the same wording.

Open **Learning Paths → Alignment overview → Follow up** to see who has acknowledged the release, which checks are open and who missed a window. Owners can assign more people without resetting anyone’s work. The overview also shows corrections, conflicting rules and which edition the shared agent reader returns. This opt-in workflow runs without an AI provider. Review the [scope, limits and test results](docs/PROCEDURE_CHANGES.md) before using it.

### Bring your own material

| Source | How to prepare it |
| --- | --- |
| Word or PowerPoint | Upload DOCX or PPTX. Check headings, emphasis, lists, tables, links and embedded images. Slides can also include audio and video. |
| PDF | Use a PDF with selectable text. Run OCR on scans first. The PDF reader extracts text only. |
| SET course | Open **Text editions**, select the edition and choose **Export course**. In the destination workspace, open **Import training** and select the ZIP. |
| Pasted text, Markdown or TXT | Use `#` for the path title, `##` for each lesson and numbered steps for procedures. Add a `Q:` line followed by an `A:` line for a specific recall question. |
| CSV or TSV | Export as UTF-8 with `Lesson title` and `Lesson text` columns. Optionally include `Lesson note` and a paired `Question` and `Answer`. The importer includes a sample CSV. |

You can combine files. Use up to 10 MiB per document or 36 MiB per SET course ZIP. A path can contain 40 lessons, 200,000 characters of lesson text and up to 100 media files totaling 32 MiB. Compare the preview with your source. Complex layouts can change, and speaker notes, hidden slides and animations are skipped.

The course ZIP includes formatted lessons, notes, recall questions and copies of local media. External media becomes a link. Keep the download private. Importing creates an independent, unassigned path with new pages and files. Approvals, assignments, learner records and games stay in the source workspace.

### Choose an activity

| Learning goal | H5P formats | Source material |
| --- | --- | --- |
| Remember a procedure in order | Rebuild the steps | A numbered list of 3–8 short, distinct steps |
| Decide what comes next | Decision trail, Quick quiz | A numbered procedure or distinct questions and answers |
| Coach a teammate or correct a bad handover | Role-play a handover, Find the mistake | A numbered procedure or at least two recall questions with different short answers |
| Recall key details | Missing words, Recall cards | Short sentences, excerpts or question and answer pairs |

These are the seven formats SET can build from a path. [H5P Studio](docs/H5P_STUDIO.md) also supports manual authoring, package import and export, and publishing revisions. Editors and authorized agents can build games from existing paths.

Choose [Make recall cards](docs/H5P_STUDIO.md#recall-cards-from-a-page-or-notebook) on a saved page, in a notebook or in a **Find passages** reply. Pick one source, check both sides and edit the cards. Play the saved draft, then choose **Publish saved draft → Add to learning path**. Assign learners separately from the path. [Connected agents](docs/H5P_STUDIO.md#make-recall-cards-with-an-agent) can also create the draft and return a Studio preview.

### Practice over time

Completing a lesson with a recall question puts it in the learner's practice queue. **Daily challenge** draws up to five due questions. Ratings schedule the next review. Typed practice answers stay in the browser.

- **Again** schedules a review in ten minutes and offers a cue on the next attempt. Repeated difficulty starts guided recall when a word can be hidden, then removes the cue for a fresh attempt.
- Two consecutive **Good** or **Easy** ratings prompt the learner to apply the lesson to a workplace example.
- **Review plan → Rehearse** and extra practice leave the schedule alone. Learners can keep private study notes alongside the lesson.

Difficulty follows the learner’s own ratings. H5P results are practice feedback and do not affect assessed grades or mark lessons complete.

### Update a learning path

Open **Compare versions** on the current path and supply the replacement. SET highlights changes side by side. Select the new or changed lessons, choose **Review refresher**, then **Create refresher**. The new path starts unassigned. The original pages, assignments and progress stay intact.

![The editor compares a changed cart location and selects one lesson for a refresher.](docs/assets/learning-sop-comparison.png)

Comparison runs when you supply a replacement. Check removals and order manually. If both a heading and its text change, the lesson can appear as a removal and an addition. Use **New revision** for a complete replacement. **Clone with shared pages** keeps links to the original editable pages. A completion record alone cannot certify which wording someone read.

To assign fixed wording, open **Text editions**, review the lessons and choose **Publish text to workspace**. Select the numbered edition, choose **Assign edition**, pick members and save. Their **My Tasks** links keep opening that text after you edit the source. Each edition has its own acknowledgements. The original **Assign** button still assigns live pages. On a lesson page, **Check training impact** lists related paths and activities. See [text editions, retention and export](docs/CONTENT_API.md).

## Return to a page or notebook

**Home → Continue your work** shows up to five pages and notebooks you opened in this workspace. The browser remembers item IDs for this account on this device. Titles come from the current workspace. Select **On this device** to remove a shortcut, clear the list or turn it off. These controls leave the documents and your learning progress alone. Shared lesson links resume through your learning plan.

In a notebook, choose **Read** beside a source to open its extracted text. Select **Aa** to adjust the text size and line spacing. **Show plain text** reveals the original formatting marks. The **Chunks** tab shows the excerpts used in search. Correcting an excerpt leaves the imported text intact.

## Draft and review documents

Open **Pages → Draft & review** for a blank document or choose **Draft & review** on a saved page. Combine up to 12 sources from SET pages, Google Docs, Sheets, Slides, Gmail, Calendar, uploads and pasted notes. Work manually or ask the workspace AI to merge sources, summarize or rewrite a selection. Check the quoted evidence, decide what to keep and resolve conflicting details in the side panel.

Save a private draft and resume it from **My drafts**. **Review & share** creates a new SET page, Doc, spreadsheet, presentation, unsent Gmail draft or private Calendar event without guests. The originals stay untouched. See [Google Workspace and private drafts](docs/engineering/GOOGLE_WORKSPACE.md) for operator setup, permissions, limits and retention in Cloud and self-hosted SET.

## AI and subscriptions

Open **Quick guide → AI setup**. Available options depend on your role and server.

- **Use the SET agent** opens the built-in task picker. SET can find passages or check your priorities without a model.
- **Connect an MCP app** opens [MCP setup](#connect-agents-with-mcp) for Codex CLI, Claude Code and other clients. Sign in to SET from your client.
- **Sign in with ChatGPT** connects your own Copilot on an eligible self-hosted installation. Sign in on OpenAI’s page, then select **Use Codex for my Copilot**.
- **Use a local model** lets owners enable local search and configure the game builder where available. Owners and editors can select **Find local models** to connect Ollama or LM Studio for workspace chat. A game model does not change the chat settings.
- **Continue without AI** skips new connections, model downloads and discovery. You can still import documents, make games and schedule practice. Existing connections stay as they are.

Select **Review setup** on the dashboard to revisit the choices. Use **Connections → My access** to review agent permissions. Use **Settings → AI Providers** to change Copilot or workspace models. Each feature has separate permissions and usage limits.

| What you want | Where to configure it | Who uses it |
| --- | --- | --- |
| Personal ChatGPT access for interactive Copilot | **Settings → AI Providers → Sign in with ChatGPT** | The connected SET user on an eligible installation |
| Local help drafting training games | **Settings → AI Providers → Local game builder** | Editors and authorized agents in an approved workspace |
| Chat, notebook generation or embeddings | **Settings → AI Providers → Workspace providers** | Workspace members, using the configured provider |
| Access to SET tools from an external client | **Connections → Agents** | The client, within the user's granted workspace and permissions |

### ChatGPT for personal Copilot

The default self-hosted Compose build includes the official Codex CLI. On a trusted local installation, select **Sign in with ChatGPT**, complete the device-code flow on OpenAI's verification page, then enable **Use Codex for my Copilot**. Account eligibility, administrator policy and usage limits apply.

This selection only affects your interactive Copilot sessions. The automatic game builder, background jobs, embeddings and transcription use separate settings. Codex stores each user's credentials on the SET server. Only connect to an operator you trust. **Disconnect Codex** removes the local credentials.

OpenAI permits existing local or open-source integrations to continue using [Codex app-server authentication](https://learn.chatgpt.com/docs/app-server#auth-endpoints) and recommends migrating to [Sign in with ChatGPT for open-source apps](https://developers.openai.com/siwc/token-sharing-open-source). SET currently uses Codex-managed sign-in. For setup and account limits, see [Personal Codex](docs/CODEX_SELF_HOSTED.md).

**Hosted and commercial services** must keep this app-server login disabled. The public self-hosted overlay explicitly turns it on. Apply the [documented override](docs/DEPLOYMENT_MODES.md#personal-sign-in-on-hosted-services) before launch. The managed cloud overlay already disables it.

### Claude subscriptions

Anthropic offers a [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview). Its [authentication rules](https://code.claude.com/docs/en/legal-and-compliance#authentication-and-credential-use) require prior approval to offer Claude.ai sign-in inside a third-party app. SET leaves Claude out of onboarding. Never paste a Claude session token into SET.

### Optional remote access

A workspace owner can pair [SET Cloud Relay](docs/CLOUD_RELAY.md) in **Settings → Remote access**. The local server connects over outbound HTTPS. It must stay online and needs no inbound ports. Enable Browser, Mobile, Slack or MCP separately and grant access in **Role studio**. Revoke devices or disconnect the workspace in **Remote access**.

The relay operator terminates TLS and can read browser, MCP and Slack traffic. SET Connect encrypts mobile payloads end to end. Relay stores route metadata, credential digests and timestamps. It has no offline content cache. Use an operator you trust.

**You can [run your own relay](docs/CLOUD_RELAY.md#run-your-own-relay) without trainwithset.com.** Run `node scripts/ops/relay.mjs host up relay.example.org` on a public Docker host, replacing the example domain with yours. Configure HTTPS for the domain and its wildcard. No Cloud account, mail service or billing setup is required. Local owners can find setup and outage recovery steps under **Settings → Remote access → Run your own relay or switch operators**.

### Connect agents with MCP

Press Ctrl+K (⌘K on Mac) and search for **Task brief**, or open **My Tasks → Task brief**. Anyone in the workspace can see their own priorities and suggested passages without connecting an agent. Editors and owners with MCP access can choose **Connect and watch** or **Watch task brief** for updates in Inbox. **Open latest reply** returns to an existing watch. Check **My Tasks** separately for procedure updates and recurring training.

Editors and owners with MCP access can open **Assign to agent**, choose a first task and select **Preview results** when available. Choose **Connect and run** for one reply. For updates, check the Inbox option, optionally pin the watch to Home, then select **Connect and watch**. To connect without sending a task, choose **Connect SET agent**. You can close your browser. Keep the machine hosting SET online. Built-in tasks need no download, terminal or API key.

Already searching? In **Search workspace** or the command palette (Ctrl+K or ⌘K), choose **Watch this search**. Check the matching pages and notebook sources. Choose **Connect and watch** or **Watch search**. If the same agent already watches those terms, choose **Open latest reply**.

Enter keywords and choose **Find passages** for up to five excerpts with links to pages and notebook sources. You can also start **Find pages**, **Prioritize my tasks**, **Check access** or, with Learning Paths on, **Next lesson**. These tasks run in SET without a model. For custom requests and source questions, [review the workspace model](docs/MCP_AUTHORIZATION.md#automatic-pickup) first. Your personal ChatGPT sign-in stays separate.

With **Run in SET**, choose [Watch for changes](docs/MCP_AUTHORIZATION.md#watch-for-changes) before sending a search, task priorities or next lesson request. You can also start watching from a reply. SET checks locally while the server is online and adds an Inbox update when the result changes.

For [agent alerts on this device](docs/MCP_AUTHORIZATION.md#agent-alerts-on-this-device), open **Settings → Notifications**. Enable push and choose **Watch updates** or **All replies**. Agent alerts start off in each workspace.

To use a different app, choose **Connections → Agents → Connect an MCP app**. A local client can use MCP without Relay or an API key. With **Run in SET**, it can [check its active watches](docs/MCP_AUTHORIZATION.md#check-watches-from-an-mcp-app) without marking replies read.

| Goal | First task | Access at sign-in |
| --- | --- | --- |
| Test without opening content | **Check access only** | **Read only** |
| See up to three open tasks | **Prioritize my tasks** | **Read only** |
| Get answers in SET | **Set up replies in SET** | **Read and reply** |

Both levels let the agent read other permitted shared content. Neither allows page edits. Replies require a direct connection and an editor or owner account.

1. Choose a task, select **Copy setup request** and paste it into your agent. For manual setup, pick your app under **Setup method**.
2. Sign in yourself. Check the app, return address and workspace. Choose the access above. With **Read and reply**, select **Run in SET** if you want server pickup. Leave private drafts off.
3. Match the installation ID from `get_agent_permissions` to **My access**. Older installations stay active until you disconnect them.

For server pickup, open the assignment link from the app or **Inbox → Assign to agent**. Check for **Runs in SET**, enter keywords and choose **Find passages**. The app can read its assignments. Custom AI replies stay off until you select a provider.

To work in the app itself, select **Quick task → Copy task request**. Paste the request into the agent and read the answer there.

If the agent can check its permissions, select **Can you edit pages?** to fill in an editable first assignment. For a question about a page or notebook, choose **Ask about sources**. Check the recipient, sources and due time before sending. [Set up replies](docs/MCP_AUTHORIZATION.md#receive-answers-in-set) if the connection is read-only.

To reuse an app in **Task brief** or **Watch this search**, choose it under **Run with**. Select **Run in SET**, then start the watch. The app can read its assignments and replies. Choose **New SET agent** for a separate connection.

You can also open the **Background replies** link from your app if available. Check the workspace and installation, then select **Run in SET**. The same setting is under **Connections → Agents → Automatic pickup**. For a [waiting built-in task](docs/MCP_AUTHORIZATION.md#run-a-waiting-task), open **Inbox → Agent work** and choose **Enable and run** if available. SET uses that connection’s permissions and handles the reply on the server. It cannot wake a closed desktop app. To run work inside your own client, use the [optional desktop listener](docs/MCP_AUTHORIZATION.md#desktop-listener) or [MCP pickup protocol](web/public/SET-AGENT.md#automatic-pickup).

For a search or custom request that runs in SET, check **Save reply as a private draft** before sending. SET keeps one editable copy with a link to the assignment. Watch updates stay in Inbox.

Open a reply from Home or **Inbox → Agent work**. Choose **Open private draft** to edit your copy or **Create private draft** to save it now. **New question** reuses the selected sources. For manual pickup, use **Copy agent prompt** on the assignment. To preview work without accepting it, choose **Quick task → Find my next assignment**.

[Agent guide](web/public/SET-AGENT.md) · [Tool index](web/public/SET-AGENT.md#tool-index) · [Connection checks](docs/MCP_AUTHORIZATION.md) · [Hermes on Slack](docs/HERMES_SLACK.md)

<details>
<summary>More tasks and server setup</summary>

- For ungraded practice, choose **Ask an agent → Quiz me → Start practice** on a saved page or notebook. No provider or installation is required. Use **Practice this brief** in a task brief or **Practice these passages** in a search reply to review the excerpts. Notebook answers link to the exact passage.
- Choose **Save and exit** to pause a round. Sign in to the same workspace and open **My Tasks → Quick practice → Resume**. Each person can save one round per workspace. SET keeps the remaining card order and source references. Guesses stay in the browser.
- In **Inbox → Workflows → Ask across sources**, select up to five pages or notebooks. **Save list** stores a name and links in your account. Open **Saved lists** on another device to use them again. SET checks access each time. Saving or removing a list leaves active watches unchanged.
- Choose **Search text** to find excerpts without a model. On a saved page or notebook, use **Ask an agent → Search text** to look only there. Enter keywords and select **Watch matches** for Inbox updates when results change. To compare pages with notebooks, one agent needs `read_page`, `search_knowledge` and reply access.
- For training games, grant write access only to an editor or owner. Review the draft before you publish it. People make [procedure decisions](docs/WORKSPACE_ACTIONS.md#approved-procedures) in SET.

Your server provides `/SET-AGENT.md` and `/api/mcp/docs.json`. Set `APP_URL` to the exact SET origin and port. Keep `/.well-known/`, `/api/`, `/login` and `/oauth/consent` on that origin. Run the [disposable browser test](docs/MCP_AUTHORIZATION.md#disposable-verification) to check sign-in.

[Claude's remote connector](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) requires a reachable HTTPS endpoint on port 443. It cannot reach a loopback installation.

</details>

### Try the Content API

1. Open **Connections → API**. Keep **Check permissions only** selected.
2. Choose **Create read-only key**, then **Test key**. Check the workspace name.
3. Open **Example request** for PowerShell, curl, JavaScript or Python. Keep the key private.
4. Choose **Revoke key** when done. You can run the test without copying the key.

For a working example with your own data, [preview a task brief](docs/CONTENT_API.md#prepare-a-task-brief). This key also grants task, page and search access. See the [Content API quickstart](docs/CONTENT_API.md#try-a-read-only-request) for narrower scopes.

### Save a web clip

Open **Settings → Clipper** in the destination workspace. Check the workspace name and choose **Create clip token**. Drag **Clip to SET** to your bookmarks bar. The bookmark contains a private token. Use it only on trusted sites.

The bookmark sends the title, URL and selected text to that workspace’s **Clips** notebook. Without a selection it sends up to 200,000 characters of page text. Older bookmarks can use your first eligible workspace. Create a replacement in the intended workspace, then revoke the old token.

### Keep existing notes in sync

Open **Notes → Synced notes**, **Connections → Sources** or **Pages → Tools → Synced notes**. On a configured server, select **Connect Miyo** or **Connect Dropbox**. Approve access and choose one folder or Obsidian vault. SET syncs Markdown notes even when your browser is closed. Keep Miyo online if you use it.

For files stored only on your computer, **Choose local folder** syncs while SET is open in a compatible browser. **Connect a source** offers Notion and optional desktop add-ons. New sources are private. Enable **Agent recall** on each source you want agents to use. Owner access is separate. See [setup, permissions and conflict recovery](docs/MEMORY_LINKS.md).

### Turn a recording into follow-up work

Open **Notebooks → Voice memo**. Import a transcript, upload audio or record a clip. Check the requested actions before saving. SET can create pages and notebooks, prepare private lessons and suggest changes to approved procedures. See [Plaud, Voice Memos and agent setup](docs/VOICE_MEMOS.md).

### Use SET as agent memory

Connect an MCP client with read-only access and open **Connections → Agents → Use SET as agent memory**. Try asking “When is the project due? Check the latest meeting notes and link to the page.”

Choose **Use a local model → Enable SET Local** during setup for bundled CPU embeddings and reranking. The image build downloads two pinned model files. Choose separate providers in **Settings → Intelligence**. See the [answer and status API](docs/SET_INTELLIGENCE.md#versioned-api).

Open **Home → SET Intelligence** for ranked evidence, conflict warnings and a page review queue. Copilot and MCP clients can call `search_intelligence` and MCP clients can call `review_knowledge`. See [SET Intelligence](docs/SET_INTELLIGENCE.md) for model setup, source access and evaluation.

Copilot and connected agents can use [`recall_memory`](docs/WORKSPACE_ACTIONS.md#recall-workspace-memory) to find saved pages and related lessons. When someone edits a page, the next lookup reads the change directly from SET. No embedding service, export or sync job is required. An external client receives what it reads and may retain earlier answers. Ask it to check again before acting.

### Local game builder

The built-in builder uses the source text directly. To add model-written scenarios and hints, enable Ollama once per workspace.

1. The owner opens **Local game builder → Set up local models** and copies the workspace ID.
2. The operator adds that ID to `SET_LOCAL_GAME_SPACES` in the server's private `.env`. Use commas for multiple approved workspaces. For the included service, leave `SET_GAME_OLLAMA=compose` and run `docker compose --profile ollama up -d`. Keep port 11434 private.
3. The owner chooses **Install & use** for Gemma 4 E2B, Inkling 2 Mini or Qwen 4. Ollama downloads the selected model to the server. SET tests it before switching. **Use model** reuses an installed model. Learners install nothing.

Game drafts use selected lesson excerpts. SET derives the answer key from the source and asks the same local model to review proposed wording in a separate pass. If the output fails checks or the model is unavailable, SET can use the built-in builder. An editor still reviews and publishes the result. See [model sizes, privacy and fallback behavior](docs/H5P_STUDIO.md#local-game-builder).

### Workspace providers

Under **Settings → AI Providers → Workspace providers**, choose **OpenAI** or **Custom** for any OpenAI-compatible Chat Completions service. Cloud accepts public HTTPS endpoints. Self-hosted SET also supports local HTTP servers. Enter the provider’s API base URL, exact chat model ID and API key if required. Paths such as `/api/coding/paas/v4` work as entered. Leave the embedding model blank for chat only.

**Test and save** sends a short sample request for each model you enter. These tests may incur a charge. If both model fields are blank, SET checks the model list instead. A failed test leaves your saved providers and default unchanged. The first chat provider becomes the default. Choose **Test** to check it again later.

For Ollama in the same Compose project use `http://ollama:11434/v1`. Inside the API container, `localhost` refers to that container. Other options include LM Studio, vLLM or a remote API. Check what content your provider receives before enabling it for private material. Selecting a game model does not change workspace chat.

## The rest of the workspace

Switch from **Simple** to **Studio** to see more of the workspace. Open the magnifying glass or press **Ctrl+K** or **Cmd+K** to search and run commands. Try **onboarding**, **my bot**, **connections** or **API keys**. Shortcuts follow your workspace permissions.

With Learning Paths on, search for a course by title. A live assignment or a course in progress opens at your next lesson. A completed assignment opens its path. For an assigned edition, choose the numbered result to read that version. Searching and opening a result leave progress unchanged.

- **[Canvas](docs/CANVAS.md)** lets you arrange page cards, images, shapes and text, then guide a class through frames and launch a published H5P activity. Saving shares the board and notes with workspace members.
- **Pages and databases** support linked handbooks, backlinks, version history, comments, Markdown import and export, and table, board, calendar and gallery views.
- **Notebooks** collect sources for research. Open citations to inspect a passage. With suitable providers, create flashcards, quizzes, study guides and audio overviews.
- **Workspace settings** control roles and optional tools such as the canvas, dataset library and 3D viewer. Review [privileged actions](docs/PRIVILEGED_ACTIONS.md) before enabling code execution.
- **Copilot** can work with workspace tools subject to role checks and [configured approvals](docs/COPILOT_APPROVALS.md). The optional [desktop companion](companion/) supports demonstrations and screen capture. Desktop input requires a separate machine opt-in. [Realtime voice](docs/CODEX_VOICE.md) is experimental.

## Build with SET

The [workspace action catalog](docs/WORKSPACE_ACTIONS.md) lists API and MCP coverage by feature. Discover names and argument schemas at `/api/v1/tools` and `/api/mcp/docs.json`. Private drafts and study notes require separate MCP consent. The Google account stays with the person choosing documents.

The [Content API](docs/CONTENT_API.md) supports scoped access to Markdown pages, text courses, personal lesson receipts and the shared canvas. Discover its OpenAPI contract at `/api/v1/openapi.json`. The [standalone example](examples/content/) embeds a Markdown editor and lesson reader in a Python-hosted app. Operators can also opt a workspace into [signed publication and receipt events](docs/EVENTS.md).

## Operating SET

Workspace owners can open **Settings → System health** for a read-only report and a summary they can review before sharing. Configuration checks cannot establish that a backup can be restored or a remote service is reachable. Page editors can use **Pages → Knowledge health** to review missing links, duplicate titles, older pages and failed sources. A review leaves the originals unchanged.

New attachments use local storage by default. Operators can configure [private S3-compatible storage](docs/ATTACHMENT_STORAGE.md) for one workspace or as the managed default. Back up remote objects separately. Existing files stay in their original store.

### Team access

Use a trusted TLS reverse proxy or private network. Set `APP_URL` and `WEB_ORIGIN` to the actual origin. Restrict published ports and protect the database, data volume and backups. The default private mode assumes trusted users. Review [deployment modes](docs/DEPLOYMENT_MODES.md), [security guidance](SECURITY.md) and the [configuration reference](.env.example) before exposing the service.

For organization sign-in, configure `OIDC_ISSUER`, `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET`. Register `<SET origin>/api/auth/oidc/callback` with the identity provider and restrict who can join there. Read [linked sign-in methods](docs/SHARED_KNOWLEDGE.md#linked-sign-in-methods) before upgrading SSO or enabling a second issuer. Existing members must confirm links from their SET account. Personal Codex sign-in is a separate choice.

### Account security and recovery

In SET Cloud and Community, open **Settings → Account security** to change your SET password, create or revoke a recovery code, or sign out everywhere. Enter your current password to confirm. A paused Cloud workspace also has **Account security** under **Workspace access**. Manage your single sign-on password with your identity provider.

- **By email** — Choose **Forgot password?** on the sign-in page. The one-time link lasts one hour. Self-hosted operators must configure `APP_URL` and SMTP or ForwardEmail for delivery. The public form gives the same response for registered and unknown addresses.
- **Without email** — While signed in, choose **Create recovery code** and store the code privately offline. It appears once, works once and expires after one year. A new code replaces the old one. Choose **Forgot password? → Use a recovery code** to redeem it. If you have neither a code nor email delivery, ask the operator to configure mail.
- **Helping a teammate** — In **Settings → Members**, owners and members with reset permission can send a link to a non-owner’s registered address. Only the recipient can use the link. Owners recover their own accounts from sign-in.

Changing or resetting a password ends SET sign-ins across workspaces and invalidates outstanding links and codes. Review connected apps and their grants separately.

### Workspace roles

Open **Settings → Role studio** as an owner. For example, give a reviewer the **Viewer** base role, create a **Reviewer** role, allow **Post comments** and **View team progress**, select the reviewer under **Assign members** and save. This lets them check live training progress without editing pages or changing assignments.

1. **Everyone** sets workspace defaults for current and future members.
2. Assign one or more roles. Move a role up for higher priority. For each permission the first explicit **Allow** or **Deny** wins. **Inherit** skips that role.
3. **Member access** previews the result, shows where each decision comes from and lets owners set personal overrides. Choose **Save changes** to apply the edits together. Other members can review their own access.
4. **Restricted collections** has separate grants for users and agents. A workspace grant cannot bypass collection edit restrictions or disabled work surfaces.

Use **Feature group** or **Search permissions** to find individual actions for notebooks, sources, databases, views, rows, files, media, code, training, AI providers, MCP clients, integrations and workspace settings. The studio shows which features are on by default. For example, turn off **Connect MCP clients** to block new authorizations and requests with existing tokens. Turning off AI chat leaves separately authorized generation and model management actions available. Agent and API write scopes remain separate. The Viewer base role can read shared workspace content. Owners retain administrative rights. Editors retain their built-in capabilities. For more limited access start with Viewer. Changing a base role under **Members** clears that member’s custom assignments and overrides. Private preview retains its site admin invitation requirement.

In **Settings → Members**, open **Actions** beside a teammate. Suspend to block workspace access while retaining private work and role assignments. Restore to apply the current rules. Removal deletes private drafts, study notes, memory connections and device pairings in this workspace. Shared content and the user account remain. An owner can add them again with a fresh role. Change other owners to Editor or Viewer before suspension or removal.

Only the super admin can transfer primary ownership to an active member. The recipient becomes super admin and the sender becomes Editor. Both lose custom assignments. In Cloud this changes who can manage workspace billing. The subscription and payment details stay in place. Review these actions in **Activity**.

### Backups and upgrades

1. Record your commit, image IDs, Compose project, profiles and overrides. Keep `.env`, operator keys, TLS certificates and model files in protected storage.
2. For a standard local installation, run `node scripts/ops/snapshot.mjs status PROJECT` from the installation root. Follow [Encrypted backup and recovery](docs/RECOVERY.md) to stop writers, capture PostgreSQL and the data volume, and restore into a separate empty project. If you use a bucket, [include the remote objects](docs/ATTACHMENT_STORAGE.md).
3. Check a restored account, attachment, revision and learning record. The older `backup.sh` scripts create unencrypted local exports. The legacy `restore.sh` overwrites data.
4. Check out the reviewed revision, keep the same project and volumes, and rebuild the API and web app together with your existing Compose options. For the base installation, run `docker compose up -d --build`. The API applies migrations on startup.
5. Verify `/api/ready` and sign in with an existing account. Follow a link in an imported note and open its attachment. Check an existing path and an H5P activity. If you use Relay, verify direct access first, then check **Settings → Remote access**. Avoid `docker compose down -v` during upgrades because it removes volumes.

With `SET_TLS=1`, generated certificates persist in the `web_certs` volume. If a previous installation used `./web/certs-not-mounted`, set `SET_TLS_CERT_DIR` to that directory before upgrading to retain the existing pair.

## Development

The [product roadmap](PLAN.md) lists current milestones. The [verification record](docs/ROADMAP_RESULTS.md) tracks tested revisions and open release checks.

See the [engineering ledger](docs/engineering/PROJECT_INFINITY.md) for migration coverage, disposable integration tests and remaining limitations.

Use Node.js 22.12 or newer in the 22.x series. Install from the committed lockfiles. The following checks run from the repository root.

```bash
(cd server && npm ci && npm run h5p:setup && npm run typecheck && npm test && npm run build)
(cd web && npm ci && npm test && npm run build)
python3 scripts/ops/check-credential-boundaries.py
git diff --check
```

For native development, provide a disposable PostgreSQL database with pgvector, set `DATABASE_URL` and a private `JWT_SECRET` for the API, and optionally set `REDIS_URL`. The base Compose database and Redis ports are private to Docker. Run these commands in separate terminals.

```bash
(cd server && HOST=127.0.0.1 npm run dev)
(cd web && npm run dev -- --host 127.0.0.1)
```

| Directory | Contents |
| --- | --- |
| [web/src](web/src/) | React views, shared controls, learning paths and H5P Studio |
| [server/src/learning](server/src/learning/) | Document extraction, import drafts, revisions, practice and notes |
| [server/src/h5p](server/src/h5p/) | Game generation, review, native libraries and publication |
| [server/src/llm](server/src/llm/) and [server/src/codex](server/src/codex/) | Workspace providers, local game models and personal Codex sessions |
| [server/src/agents](server/src/agents/) and [server/src/mcp](server/src/mcp/) | Copilot tools, approvals and external client access |
| [server/sql](server/sql/) | Ordered PostgreSQL migrations |

Read [CONTRIBUTING.md](CONTRIBUTING.md) for browser checks and [AGENTS.md](AGENTS.md) for the disposable training test. Use synthetic fixtures. Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md).

## License and credits

Copyright (C) 2026 SET contributors. SET is distributed under the [GNU Affero General Public License v3](LICENSE).

Computer-use concepts were adapted from [hermes-agent](https://github.com/NousResearch/hermes-agent) by Nous Research under the MIT license. Desktop automation uses [Cua Driver](https://github.com/trycua/cua#cua-driver). The mascot concept was inspired by the Apache-2.0 OpenMausBot project.
