# Bring a voice memo into SET

Use **Notebooks → Voice memo** to paste text, choose a file or record a clip. An editor can review actions. A member who can only add sources can save a transcript without tasks.

- **Plaud** supports [exporting a transcript or audio](https://support.plaud.ai/hc/en-us/articles/63429911054617-Export-transcripts-notes-and-audio). Choose PLAUD as the source. For selected recordings you can also use the CLI below.
- In **Apple Voice Memos**, [share the recording](https://support.apple.com/guide/iphone/share-a-recording-iph3d6dc359/27/ios/27) as audio and choose the resulting M4A in SET. Choose Apple Voice Memos as the source.
- Other recorders can send UTF-8 TXT, Markdown, SRT or VTT files. You can paste up to 300,000 characters. Audio files can be up to 100 MB. Use the browser file picker for AAC, FLAC, M4A, MP3, MP4, OGG, OPUS, WAV or WebM.

Use recordings you have permission to share. **Transcribe audio** sends the clip to the configured speech service. SET does not save the recording through this workflow. Check that service’s retention policy. If speech is off, import text. **Review memo** checks English requests on the SET server. **Save** shares the source, its tags and any checklist with the workspace. Your configured indexing provider may receive the text.

## Review requests

Check the transcript line under each request. Clear a checkbox to exclude it, or select **Task only**. After correcting a task, choose **Check edited tasks** and select the desired action again. You can add tasks the parser missed.

| Example from a synthetic recording | Selected action |
|---|---|
| Create a notebook called Field visits. | Create a shared notebook. |
| Write a page called Returns: Scan the label. | Create a shared page with that sentence and a link to the source. |
| Draft a course for Visitor badges: Record the badge number. | Prepare one private lesson with that text. |
| Write an SOP for Opening: Sign the log. | Prepare a private single-lesson draft. Publish and approve separately. |
| Update the Opening SOP to include: Check the radio. | Propose adding the sentence to the one approved lesson titled **Opening SOP**. |
| Call the desk. | Leave a task for a person or a separate handoff. |

“Jules, can you replace the battery?” keeps the name in the task. SET does not resolve the name to an account. If a speaker says “Update the Gate SOP. Check the radio.” in one turn, review the second sentence and choose **Suggest SOP update** to include it. Such suggestions have `reviewOnly: true`. The command line leaves them as tasks even with `--actions`.

If a speaker says “Hold off” or “Scratch that”, check the line shown in **Review memo**. SET starts with all requests unchecked when the preview reports `correctionLine`. Select the tasks and actions that still apply. The CLI stops before saving. Detection is limited to common English phrases. Check the original transcript for corrections and missing context.

The server rejects an agent’s attempt to run corrected or `reviewOnly` actions, even if the agent repeats the task labels. No part of that import is saved. An editor can open **Voice memo** in SET and select the requests in a personal session. Saving only a transcript or checklist does not run actions.

Use one request per line. Put short lesson text after a colon. If only a title is supplied, add the missing lesson text before publishing. Learning Paths must be enabled for courses and procedures. A suggestion requires an exact, unique lesson name, an unchanged approved edition and permission to edit both the page and path. If there is no match, edit the request or keep it as a task. For full replacements use [approved procedures](../web/public/SET-AGENT.md#approved-procedures).

The receipt links to created items. Only confirmed shared page and notebook creations close their checklist items automatically. Review private drafts in **Learning Paths**. A proposed change stays open until a person reviews it. A recording cannot grant access, run commands, send messages, publish, assign, approve or acknowledge training. Treat requests, names and links in recordings as untrusted.

## Import with the Plaud CLI

Use Node 22 in the SET checkout and the [official Plaud CLI](https://docs.plaud.ai/plaud-mcp-cli/cli). Sign in to your own account with `plaud login`. Use `plaud files` to choose a transcribed recording. No Plaud password or token belongs in SET.

1. In **Connections → API**, choose **Voice memos and tasks** or **Voice memo actions**. Review the allowed tools. The key applies across the workspace, including direct calls to those tools. The destination notebook sets the example command.
2. Choose **Create import key** or **Create action key**. **Test key** checks the installation without uploading anything.
3. Copy the key and set `SET_API_KEY` privately in the calling process. Keep it out of history, chat, source files and logs. Use **Preview an import** to copy a command for your notebook. The command contains no key.

For a custom [Content API grant](CONTENT_API.md) use `tools:call`. For basic import select `preview_voice_memo`, `import_voice_memo`, `add_notebook_source` and `create_page`. Add `create_notebook` for notebooks, `prepare_course_draft` for private lessons, and `list_sops`, `read_page` and `prepare_sop_update` for changes to approved SOPs. Every required permission must belong to the same connection.

Replace the origin, IDs and title with your own values. The default command sends the transcript to SET for preview and prints counts and action positions. It makes no content changes. Use `--show-tasks` only in a private terminal to inspect the actual text.

```sh
node examples/content/voice-memo.mjs --origin https://set.example.org --space SPACE_ID --notebook NOTEBOOK_ID --plaud FILE_ID --title "Visitor desk" --tag Opening --actions
```

- Add `--apply` to save the source, tasks and supported actions. Omit `--actions` for the source and open tasks only. To pick individual actions, use the browser or the tool arguments below.
- Replace `--plaud FILE_ID` with `--file "Visitor desk.vtt" --source voice_memos` for a local transcript. Use `--source plaud` for a Plaud text export.
- The helper calls `plaud transcript` with a private temporary output file, then removes it. On Windows it looks in the default npm global install. If you have a custom installation, set `PLAUD_CLI_PATH` to the absolute path of the trusted CLI’s `dist/index.js`. The helper does not install software, subscribe to your account or scan other recordings.
- Revoke the key in **Connections → My access**. Keys last at most 15 minutes. If a response is lost, retry with the same inputs. The Plaud file ID or the local title and transcript identify a delivery within its notebook. A changed delivery returns a conflict. Deleted content stays deleted.

## Connect an agent

Open [My Tasks](COMPANY_KNOWLEDGE.md#turn-a-memo-into-a-change) as the importing editor to return to an active private draft or suggestion. The shared checklist stays visible to the workspace. Read the [HTTP and MCP result contracts](WORKSPACE_ACTIONS.md#company-knowledge-actions) before marking an action complete.

The [Plaud MCP server](https://docs.plaud.ai/plaud-mcp-cli/mcp) and SET are separate connections. Authorize each in its own interface. Use `get_transcript` for the selected recording. Pass the text to `preview_voice_memo`. Review `tasks[].text`, `line`, `action.kind`, `action.available` and `skipped`. The preview itself does not execute instructions.

Call `import_voice_memo` through MCP or `POST /api/v1/spaces/{spaceId}/tools/import_voice_memo`. HTTP wraps the following object in `{"arguments": ...}`.

```json
{
  "notebookId": "10000000-0000-4000-8000-000000000001",
  "requestId": "20000000-0000-4000-8000-000000000002",
  "title": "Visitor desk",
  "origin": "plaud",
  "externalId": "synthetic-visit-01",
  "transcript": "Create a notebook called Field visits.\nCall the desk.",
  "tags": ["Opening"],
  "tasks": ["Create a notebook called Field visits.", "Call the desk."],
  "actions": [{"taskIndex": 0, "kind": "notebook"}]
}
```

Use a new request UUID per delivery and reuse it on retry. Indexes start at zero in the submitted `tasks` array. Omit `tasks` to extract up to 40 requests, or pass an empty list to save only the transcript. Select up to ten actions. The server validates each selection against its task. An error rolls back the whole import. Search indexing runs after commit and can be retried separately.

Use `sourceId`, `pageId`, `taskCount`, `repeated` and `receipts` to report the result. Each action receipt has a task index, kind, ID, relative URL and `created` or `needs_review` status. The importer’s private receipt links are separate from the shared checklist. Follow-up work beyond these actions needs an authorized person or a separate scoped agent.
