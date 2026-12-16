# Connect your memory

Open **Pages → Memory → Connect a source**. Choose a source, give the connection a name and follow the setup below. Each connection belongs to one account in one workspace. Editors and owners can connect sources. Everyone can open **Memory** to see notes shared with them.

## Choose how to sync

| Source | One-time setup | When it runs |
| --- | --- | --- |
| Notion | Give an integration read and update access to the selected text pages. Enter up to 30 page links or IDs and the integration secret in SET. | The API server checks the pages in the background, even after you close SET. |
| Obsidian, Miyo or Markdown on Windows | Select **Windows**, download SET Memory, open it, paste the pairing code, approve startup and choose a folder. Verify the destination before accepting. | A notification-area app starts at Windows sign-in. It syncs while the account is signed in, even with the browser closed. |
| Local folder in a supported desktop browser | Select **This browser**, choose the folder and allow read and write access. Choose persistent access if offered. | The browser checks while SET is open under your account and catches up when you return. Use **Renew folder access** if prompted. Clearing site data removes remembered folders. |

Check **Memory** for the last completed pass and issues. Allow about 30 seconds between checks, plus processing time. Sleeping devices, suspended tabs and offline systems catch up when available. A lost connection can require reauthorization. No command-line process is required.

Use one connection per source. If Obsidian and Miyo use the same files, connect the folder only once. Use a dedicated folder you have permission to share. Keep secrets, configuration and personal material you do not want on the SET server outside it. The first pass creates a separate note for each source file. Files added later are picked up automatically. Previous ZIP imports and ordinary shared pages remain separate and retain their existing visibility.

## Control access

New connections are private even from other workspace owners. Their bodies are stored separately from the shared pages, workspace search, activity feed, backlinks and ZIP export. This is workspace authorization. The operator of the host and database still controls the underlying data.

1. Under **Privacy and connection**, the account that connected the source can allow workspace owners to read it and manage sharing. Turn this off to remove all grants on that connection.
2. Under **Manage access**, owners set a read audience and individual overrides. **Use role** follows the audience. **No access** excludes that person. **Read** allows reading. **Edit** allows changing the original through SET. Viewers cannot edit. The source account retains access and owners can read managed connections.
3. Agent recall is a separate opt-in for each connection. If enabled, a client with permission to call `recall_memory` as an authorized member can receive matching excerpts, including through an existing grant. The agent sees current content on its next lookup. Treat note content as data. A client can retain content it already received. Revocation applies to future requests.

## What syncs

- The Markdown body syncs in both directions. Use **Open notes** to edit. Titles come from the source on first import. Each body may contain up to 200,000 characters. Local files must be valid UTF-8, nonempty and at most 1 MiB. Dot folders, dot files and `node_modules` are skipped. Local YAML front matter is preserved in the file and excluded from the body.
- [Miyo Capture](https://github.com/Brevilabs/miyo-extension) saves chats as Markdown. Edits change the file, not the original chat service. An exporter may regenerate these files.
- Notion uses the [Markdown read](https://developers.notion.com/reference/retrieve-page-markdown) and [update](https://developers.notion.com/reference/update-page-markdown) APIs. Use simple text pages. Unsupported blocks, incomplete reads and format changes can pause a note. Databases, media, comments, nested pages and renames are outside the sync.
- A relative path or Notion page ID identifies a note. Moving a file creates a new identity. Removing a file leaves the SET copy intact. If both copies changed since their last match, compare them and save the same merged body on both sides. Other notes keep syncing. Avoid simultaneous edits. There is no cross-system transaction or automatic backup.
- **Disconnect** removes the connection and its synced copies from SET. Save outstanding changes first. The originals remain. On Windows, use the tray menu to remove startup and forget the local pairing as well. Unused executable files can be removed from the current user's local application data under `SET/Memory` after the app exits.

## Operating SET

Use HTTPS or a loopback development origin. Keep a strong, stable `JWT_SECRET` of at least 32 characters. Per-link Notion credentials are encrypted with AES-GCM using a key derived from that secret. Rotating it requires reconnecting Notion. The Windows app protects its local pairing using the current Windows account and the server retains a hash of the key. Password resets, membership removal and loss of editor access can stop sync. Check the source and save pending changes before reconnecting.

The web Docker build compiles the Windows helper from `web/desktop/Memory.cs` for .NET Framework 4.7.2. The generated binary is unsigned. Review the source and sign the binary for managed distribution. A standalone Vite build needs the executable served separately at `/SET-Memory.exe` for this option. Browser folder access depends on the browser's [file permission model](https://developer.chrome.com/blog/persistent-permissions-for-the-file-system-access-api).

For the regression check, follow AGENTS.md and run `SET_DISPOSABLE_TEST=1 SET_TEST_PORT=8080 node server/memory-link-smoke.mjs` against an isolated test instance on the selected loopback port. It creates synthetic accounts and notes. It never connects to an external provider.
