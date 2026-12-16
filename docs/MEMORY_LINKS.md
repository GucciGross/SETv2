# Connect your memory

Open **Pages → Memory**. Each connection belongs to one account in one workspace. Editors and owners can connect sources. Everyone can open **Memory** to see notes shared with them.

## Connect without installing a SET add-on

On Mac or Windows, start in **Pages → Memory**. Select the service that already has access to the folder. You approve access on its site and return to SET in the same tab. Select **Sync** beside one folder to begin. SET uses the folder name, and the server checks for changes after you close the browser.

- **Connect Miyo** works with folders shared through [Miyo Relay](https://www.miyo.md/). Enable Miyo Connect, keep the Miyo host online and grant SET read and write access to the folder. Relay access may require a subscription after the trial. If you see **Read only**, enable writes in Miyo before reconnecting. Only Markdown files available to the connector can sync.
- **Connect Dropbox** works with a folder already synced to Dropbox. Check the account and access scope on the consent page. Depending on the registered app, Dropbox can grant access to its app folder or the entire drive. SET reads listing metadata to offer folders, then syncs note bodies only in the folder you select. The server can work with the cloud copy while your computer is off. Local changes must reach Dropbox first.
- **Obsidian** stores notes in a [local vault](https://help.obsidian.md/sync-notes). Choose the vault or a subfolder through one of these services if it is already available there. Connecting a local folder to Miyo does not require moving the vault. Avoid using two file replication services for the same vault. These buttons do not sign you into Obsidian Sync or iCloud.

To switch an existing connection, use **Privacy and connection → Switch to Miyo** or **Switch to Dropbox** and select the same folder. SET keeps note IDs, edits, agent recall settings and sharing permissions. The previous device credential stops working. Choosing a different folder could expose those files to existing readers and editors. Use a new connection for unrelated notes.

If your files are only on disk, **Choose local folder** uses the browser’s permission prompt. It catches up when you reopen SET. A closed browser cannot keep reading a local folder on its own. For a vault with no remote provider, the optional add-ons below can run while their host application is open.

## Other sync methods

Under **Connect a source**, choose a source, give it a name and select a sync method.

| Source | One-time setup | When it runs |
| --- | --- | --- |
| Obsidian on Mac or Windows | Choose **Obsidian plugin**. Enable SET Memory in the vault, choose the folder and paste your pairing code. | While the vault is open. You can quit the browser. |
| Miyo, Obsidian or a Markdown folder on Mac or Windows | Choose **Chrome or Edge extension**. Load the add-on once, paste your code and choose a folder. | While the browser runs. Close all SET tabs and the extension settings. |
| Notion | Give an integration read and update access to the selected text pages. Enter up to 30 page links or IDs and the integration secret in SET. | The API server checks the pages in the background, even after you close SET. |
| Obsidian, Miyo or Markdown on Windows | Select **Windows**, download SET Memory, open it, paste the pairing code, approve startup and choose a folder. Verify the destination before accepting. | A notification-area app starts at Windows sign-in. It syncs while the account is signed in, even with the browser closed. |
| Local folder in a supported desktop browser | Select **This browser**, choose the folder and allow read and write access. Choose persistent access if offered. | The browser checks while SET is open under your account and catches up when you return. Use **Renew folder access** if prompted. Clearing site data removes remembered folders. |

Check **Memory** for the last completed pass and issues. Allow about a minute between Relay, Dropbox or browser extension checks, or 30 seconds for other methods, plus processing time. After a failed server check, allow three minutes for a retry. Sleeping devices, suspended tabs and offline systems catch up when available. A lost connection can require reauthorization. No command-line process is required.

Use one connection per source. If Obsidian and Miyo use the same files, connect the folder only once. Use a dedicated folder you have permission to share. Keep secrets, configuration and personal material you do not want on the SET server outside it. The first pass creates a separate note for each source file. Files added later are picked up automatically. Previous ZIP imports and ordinary shared pages remain separate and retain their existing visibility.

## Optional add-ons for local folders

Both add-ons work with Markdown files on your computer. Choose **one** method per folder. For Miyo, use the folder where Miyo already saves chats. If that folder is inside a vault, the Obsidian plugin can handle both. New chats appear once Miyo writes them to disk. SET never needs your ChatGPT or Claude credentials.

### Obsidian desktop

1. In SET choose **Set up Obsidian plugin** and **Download plugin**. Unzip it. Put the **set-memory** folder containing `main.js` and `manifest.json` under your vault’s `.obsidian/plugins/` directory. Create the plugins directory if needed. Press **Command + Shift + .** in Finder to show hidden folders.
2. Restart Obsidian 1.8.7 or later. In **Settings → Community plugins**, enable community plugins and **SET Memory**. Review the plugin before enabling it. Only use a trusted vault and SET server.
3. Under **Settings → SET Memory**, choose a folder and paste the private code from SET. Select **Connect and sync**. Choosing **Entire vault** includes every supported note in that vault.
4. Check the status under **SET Memory**. It resumes when you reopen that vault. The plugin stores the pairing in Obsidian’s local storage on this device, outside the vault files.

### Chrome or Edge desktop

1. Choose **Set up Chrome or Edge extension** and **Download extension**. Unzip the package into a permanent folder outside your notes. Use a current desktop browser with folder access.
2. In `chrome://extensions` or `edge://extensions`, enable **Developer mode** and select **Load unpacked**. Choose the folder containing `manifest.json`. This is a manually loaded extension. Managed browsers may restrict this option.
3. Open **SET Memory** from the extensions menu. Paste the code, choose your notes folder and confirm the SET address. Select **Allow on every visit** if offered. Chrome may ask again on a subsequent visit. If the extension shows **!**, open it to check for conflicts or renew permission.
4. Leave the browser running. Checks resume when you restart the browser. The extension stores its pairing and folder handle in the local browser profile. It runs without access to your browsing history or SET sign-in session.

### Change devices or switch sync methods

Open the existing connection’s **Privacy and connection** section. Choose **Use Obsidian plugin**, **Use Chrome or Edge extension** or **Pair again**. Confirm **Replace pairing** and select the **same folder** in the add-on. The old pairing stops working. Existing notes, pending edits and access settings remain. To connect unrelated files, create a new connection instead. Use **Forget folder** to clear obsolete local pairings.

The download is specific to your SET address and contains no credentials. Treat the separate pairing code like a password. It can read and edit that connection even after you sign out of SET. Use a private device profile. **Forget folder** stops local sync. **Disconnect** in SET revokes the key and deletes the server copies. To update a manually installed add-on, download it from the same SET server, replace its files in place and reload the extension or restart Obsidian.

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

### Server connections

Use a stable private `JWT_SECRET` of at least 32 characters. Set `APP_URL` to the exact SET origin and open SET at that address. OAuth uses PKCE, short-lived single-use authorization state and per-connection encrypted provider tokens. SET checks workspace membership and editor status during sync. Access tokens stay on the server. Disconnecting deletes the stored credential and synced copies. To remove the provider grant, also revoke SET in the provider account. A request already sent can still finish.

- **Miyo Relay** requires a publicly reachable HTTPS origin. SET serves its public OAuth client metadata at `/api/memory/miyo/client.json` with the return address `/memory/return/relay`. Allow that metadata endpoint through any upstream sign-in proxy. See the [hosted connector](https://github.com/Brevilabs/miyo-agent-plugin) and [authorization metadata](https://relay.miyo.md/.well-known/oauth-authorization-server). No user API key is needed.
- **Dropbox** requires a one-time [Dropbox app registration](https://developers.dropbox.com/oauth-guide) by the SET operator. Prefer App Folder when the files are there. Full Dropbox is needed for arbitrary pre-existing folders. Enable `files.metadata.read`, `files.content.read` and `files.content.write`. Register the exact redirect URI `<APP_URL>/memory/return/dropbox`, then set `SET_DROPBOX_APP_KEY` to the public app key in the server environment and recreate the API container. The PKCE flow uses no app secret. Leave the key unset to disable this option.
- Use a dedicated folder. Miyo listings must be complete and are capped at 1,000 matching files. Dropbox discovery and scans accept up to 50 listing pages. Interrupted or incomplete listings pause that check. A server pass has a ten-minute budget. Test a smaller folder if the connection repeatedly fails. SET preserves both copies on conflicting edits. Dropbox uploads require the listed revision. Miyo uses exact text replacement and a subsequent read to verify edits.

### Local and Notion connections

Use HTTPS or a loopback development origin. Keep a strong, stable `JWT_SECRET` of at least 32 characters. Per-link Notion credentials are encrypted with AES-GCM using a key derived from that secret. Rotating it requires reconnecting Notion. The Windows app protects its local pairing using the current Windows account and the server retains a hash of the key. Password resets, membership removal and loss of editor access can stop sync. Check the source and save pending changes before reconnecting.

The web Docker build compiles the Windows helper from `web/desktop/Memory.cs` for .NET Framework 4.7.2. The generated binary is unsigned. Review the source and sign the binary for managed distribution. A standalone Vite build needs the executable served separately at `/SET-Memory.exe` for this option. Browser folder access depends on the browser's [file permission model](https://developer.chrome.com/blog/persistent-permissions-for-the-file-system-access-api).

For the regression check, follow AGENTS.md and run `SET_DISPOSABLE_TEST=1 SET_TEST_PORT=8080 node server/memory-link-smoke.mjs` against an isolated test instance on the selected loopback port. It creates synthetic accounts and notes. It never connects to an external provider.

With Python Playwright and its Chromium browser installed, run `SET_DISPOSABLE_TEST=1 SET_TEST_PORT=8080 python3 web/scripts/memory-addons-smoke.py` against the same disposable build. This creates a fictional account, downloads both packages and tests the background extension and browser restart in a temporary profile. Its test directory uses origin-private storage. Check real folder permissions and Obsidian with a separate synthetic vault on each target OS before distribution.
