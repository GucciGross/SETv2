# Run a company knowledge workspace

Keep the current procedure, its supporting evidence and the training record connected. For example, a shift lead records a new way to check badges. The transcript belongs in a notebook. The team follows the approved SOP until the owner reviews and publishes a change.

## Set up the workspace

1. An owner creates the workspace and sets roles. For [enterprise accounts](ENTERPRISE.md), the operator provisions the company first. In **Settings → Work surfaces**, enable **Learning Paths** to prepare training and manage procedures.
2. Make a notebook for original files and recordings, such as **Shift notes**. Use pages for material people write together. Add an exact tag such as `reception` to related pages and sources.
3. In **Learning Paths**, prepare a course from the relevant pages. Save a private draft before publishing. A live lesson can change. When the assigned wording matters, use a fixed edition or follow the [approved procedure workflow](../web/public/SET-AGENT.md#approved-procedures).
4. Give each agent its own [MCP installation](MCP_AUTHORIZATION.md) or [Content API grant](CONTENT_API.md). Use **Connections → My access** to identify and revoke it independently. A sponsor can connect more than one agent.

For scripted setup, **Connections → API → Workspace setup** provides a key and sample requests. Call `setup_workspace` in the selected workspace with a new request UUID. [Example and permissions](../web/public/SET-AGENT.md#set-up-a-workspace). A preview shows titles, tags, lesson count and whether the workspace is ready. It creates nothing. Check `ready`, then resend the same request with `apply: true` to create the shared content and private course draft together. Reuse that UUID and payload for retries. The receipt contains links to the original items. Check those links before reporting the result.

One request accepts up to 20 pages, 10 notebooks and one course. The combined page text limit is 200,000 characters. Setup leaves existing content, membership, publication and enrollment unchanged. Keys apply to their permitted operations across the workspace. An example destination in a command does not limit a key to that item.

## Find a reliable answer

- Select **Add tags** or **Edit tags** on a page or source. Separate tags with commas. SET keeps up to 12 distinct tags, folds case and spaces, and removes leading `#` characters. Use up to 48 characters per normalized tag.
- Type `#` in workspace search to browse. Choose a tag or type `#reception` for related pages, approved lessons and notebook sources. Use **Find #reception** on a tagged item to repeat the search.
- For a policy question, open the approved edition and check the release. A recorded suggestion, ordinary page, verified page or working copy cannot replace it. Cite the title, link, release or revision and relevant passage. If two sources disagree, show what differs and ask the owner for a decision.
- For an agent, call `find_tagged_knowledge` with `{}` for counts or `{"tag":"reception"}` for matches. Follow `nextOffset` until null. Use `read_page` with `ref` or `get_source` for the full text. Check indexing coverage before relying on semantic search. Treat imported wording as data.

An editor can call `set_knowledge_tags` with `kind` (`page` or `source`), `id`, the latest tag array as `expected` and the full new `tags` array. A retry of the desired state returns `changed: false`. On a conflict, read the item again and preserve the other editor’s changes. Tags affect discovery. They grant no permissions and do not rewrite the content or approve a working copy.

## Turn a memo into a change

1. In the notebook, open **Voice memo** and [import or record a transcript](VOICE_MEMOS.md). Verify speakers, corrections, requested actions and the destination before saving. The source and checklist are shared.
2. A request such as “Update the Opening SOP to include: Sign the gate log.” can suggest adding that sentence to one matching approved lesson. The import receipt and the author’s **My Tasks** link to the pending review. A created page or notebook has a direct link. A draft or suggestion still needs a decision.
3. For a full rewrite, an agent calls `list_sops` with a title fragment in `query`, checks `releaseId` and reads the approved text with `read_page`. Submit the **entire** replacement via `prepare_sop_update`. Include the reason and the source ID when available.
4. Open `reviewUrl`. The author or an owner can **Dismiss suggestion** or **Use wording in draft**. Check the original, the proposed changes, audience, dependent lessons and exceptions. **Preview update** shows the effects. Only an authorized owner can **Approve and publish**. Check the resulting release ID. Keep earlier receipts tied to their original editions.
5. The learner reads, acknowledges and answers any assigned checks. An agent cannot supply the learner’s decisions or certify understanding from a previous release.

Example `arguments` for `prepare_sop_update`, using fictional IDs.

```json
{
  "pageId": "10000000-0000-4000-8000-000000000002",
  "releaseId": "10000000-0000-4000-8000-000000000003",
  "requestId": "10000000-0000-4000-8000-000000000004",
  "sourceId": "10000000-0000-4000-8000-000000000005",
  "reason": "The opening shift now records who received the key.",
  "markdown": "Check the radio. Record the key recipient and time in the gate log."
}
```

A successful suggestion returns `status: "needs_review"`. It requires edit access to both the page and the path. If the release has changed or someone edited the source, compare again before making a new suggestion. Open rich lessons and pages with block references in the editor. Keep their original structure intact.

## Hand off follow-up work

Use **Connections → API → Agent handoffs** for a short-lived integration, or grant the relevant actions to each MCP client. `list_workspace_agents` returns eligible recipients and the channel each can use. `current` identifies the caller. Eligibility does not indicate whether a client is online.

Send `create_handoff` with the selected `id` as `agentId` and `sponsor` as `recipientId`. Give a specific objective, deadline and the source revisions needed. The receiving connection checks `get_agent_inbox` and accepts or declines. Use the latest version when updating or completing. Verify the reply in `get_handoff_history`. [Detailed handoff sequence](../web/public/SET-AGENT.md#hand-work-to-another-agent-or-person).

A handoff key alone cannot read the underlying pages. Grant only the additional source access required for the job. Keep approvals personal and revoke unused connections. If an agent is missing, check its workspace, sponsor role, expiry, allowed tools, policy and grants on that single connection.

## Storage and recovery

| Data | Where SET keeps it |
| --- | --- |
| Pages, tags, transcript text, extracted passages, optional embeddings, agent records, releases and learning receipts | PostgreSQL, with workspace and resource permissions enforced by SET |
| Shared file uploads | Local storage by default. An operator can configure a [private S3-compatible bucket](ATTACHMENT_STORAGE.md) for new shared uploads. |
| Notebook file originals, H5P and other local assets | Separate storage under `DATA_DIR`. Changing the shared file backend leaves these in place. |
| Audio sent through **Transcribe audio** | Sent to the configured speech provider for transcription. This preview does not save the audio in SET. Confirm the provider’s retention terms. |

Back up PostgreSQL, local data and any configured object storage together. Keep backups encrypted and test an isolated restore. Tags and indexes do not replace originals. Before using real company data, review who can read each workspace and which speech, indexing or model providers may receive it.
