# Return to a self-hosted workspace

**Local source candidate.** Check the [mobile Home source record](../scripts/qa/selfhost-release/MOBILE_HOME.md) and the [release requirements](../scripts/qa/selfhost-release/README.md) before packaging. The [first run and upgrade results](#earlier-first-run-and-upgrade) below cover older builds.

## Reconnect

Keep your SET server running. Open its saved address on the computer, private network or VPN. Use the same local account. Your server holds the workspace, files and learning records. Relay starts off. You can use SET without a hosted account or a subscription.

In the installed iPhone or iPad app, check the workspace name on Home. Open **Connect** to check your role. A personal session shows the server address. A paired phone shows **Saved device** until SET gets a reply. **Last response via** shows which route carried that reply. The phone may be offline now.

| Existing access | How to return |
| --- | --- |
| Personal sign-in | SET reopens the last workspace if you still have access. Choose another under **Connect → Workspaces**. If prompted, use **Self-hosted → Sign in with password** with the trusted HTTPS origin. Use this sign-in for private notes and assigned issues. |
| Paired phone | Under **Self-hosted → Saved workspaces**, open the workspace by name. A pairing covers one workspace. SET Connect tries the saved local address, direct HTTPS and optional Relay. It prefers a successful route for 30 seconds. |
| Paired browser | Reopen the paired HTTPS site in its original tab. If the session ended, use a fresh browser code from **Settings → Remote access**. This focused view has fewer tools. Return to your direct address for private notes and administration. |

If SET cannot connect, check the local server and network first. Retry the saved workspace. On the local dashboard, open **Home → Connect iPhone**.

- **Connector online** reports Relay activity. Check **Trusted devices** separately for the phone's access and last contact.
- If the connector is offline or its status is unknown, you can still use a reachable direct address. If the QR offers only Relay, choose **Refresh devices** and wait for **Connector online** before scanning.
- If device access ended, confirm you still have permission. If you see **Relay address changed**, cancel the old invitation. Pair again with a fresh [dashboard QR](SET_CONNECT.md#pair-an-iphone) after a server or Relay address change.

The eight-digit phone code requires direct HTTPS. The QR and code share one two-minute invitation. A browser code is separate and works once within ten minutes.

Only the owner pairs or disconnects a workspace. [Relay](CLOUD_RELAY.md#pair-a-workspace) requires an online connector, the right channel and member access. Mobile also requires SET Connect permission. The operator can read browser traffic, including credentials. SET Connect encrypts phone payloads end to end. Keep codes and keys private. If Relay fails, use the original local address. Relay has no workspace backup or offline copy.

## Review and return on the phone

Check the workspace name above **Home**. When Home loads, **Next** opens the first item under **Required**. If that list is empty, SET shows your first assigned issue. If you have no issues, it shows the first shared page task. Anyone in the workspace can see a shared checkbox. Completed work, future checks and local drafts stay in their own sections.

For a saved live lesson, **Preview lesson** leaves progress unchanged. After reconnecting, choose **Check lesson and Work** to review it on the phone. To continue on the web, choose **Check lesson and open in browser**. SET checks the assignment, the lesson position and the page version. If the check fails, the browser stays closed. If the lesson changed, close it and refresh Home.

| From | What to check | Return |
| --- | --- | --- |
| **Home → Private notes** or **Library → Private notes** | Open a note, then **Linked notes**. Pick the exact note if titles match. The linked copy opens read-only. | **Back to editor** keeps your unsaved text. **Back to note** returns to a read-only original. |
| **Home → Pages** | Search page titles on the device. Open a shared page and use **Find in page**. **Procedures and lessons** separates approved citations from live lesson positions. | **Back to page** keeps your place in the page. **Done** returns to the same list or title search on Home. Private notes have their own search. |
| **Home → Learning** | Open a live lesson or choose **View course** for an assigned edition. For a procedure, choose **Read approved source** to check the release and lesson. **View record** shows earlier results separately. | Use **Back to assignment**, **Close** or **Back to assignments**. A previous receipt cannot complete a new release. |
| **Home → Work** | **Assigned issues** lists your open Work issues. **Shared page tasks** lists open checkboxes, including ones other members can see. Choose an item to check its current version or page text. | Open the browser only when you want to follow the checked link. Return to SET and choose **Back to Home**. |

With a personal sign-in, open **View record** for a completed edition to check the receipt beside each lesson. SET checks access again before opening the edition in the browser. If access changed, return to the list and check the workspace and account. A paired or offline preview cannot record lesson completion.

Use the same account in the browser. Links use direct HTTPS even if the phone read the item through Relay. If you cannot reach that address, open **My Tasks** on the workspace computer.

### Follow a shared page to your lesson and Work

1. On Home, use **Search page titles**. Open the shared page and use **Find in page**.
2. Choose **Review assigned lesson** when available. From Learning, choose **Check related work**. On a saved copy, reconnect and choose **Check lesson and Work** to keep your place. If the connection fails, choose **Check again** when you can reach SET.
3. Check the path name and lesson number. The same page can occur more than once. Choose a shared checkbox by number. With a personal sign-in, you can also choose an issue assigned to you and linked to this page.
4. Check the open line or issue version. To follow the link, choose **Open checkbox in browser** or **Open issue in browser**. SET checks the assignment, page and item again. If the connection fails, reconnect and choose **Try again**. If the item changed, reopen the source.
5. Return to SET and choose **Back to lesson**. **Open when checked** or **Assigned to you when checked** shows the time of the last successful check on one row. **Hide review** clears it and keeps your page match. From the page, choose **Done** to return to the same title search.

SET verifies that this version is still your next unfinished lesson before it shows related Work. If the saved page changed, choose **Refresh page** and search again. A Work check keeps the saved copy and any draft separate. It gives no completion credit or continuing access. Home keeps its own last check for saved items.

While you review Work, SET hides the assignment's browser and completion buttons. **Hide review** returns to the lesson. A saved preview stays a preview. If access ended, check your sign-in or **Trusted devices** before you reopen it.

### Check a saved Work item after reconnecting

If **Home → Work** shows a saved copy, open the issue or checkbox. Keep it open while you reconnect. Choose **Check issue** or **Check page task**. If SET is still offline, choose **Try again** when the server is reachable.

SET checks the same issue or shows the exact open checkbox in context. Opening the browser takes a separate tap and checks the item again. **Back to Home** keeps your search and unsent draft in place.

After you check a saved item, **Next** shows that item and the result until Home reloads or you check another saved item. The time applies only to the item you checked. The Work list can still be an older copy. **Check issue** or **Check page task** on Home runs a new check.

If the item changed or disappeared, choose **Refresh Home** before choosing again. If access ended, check your sign-in or **Trusted devices** on the local server. A paired phone can check shared boxes only. For a private draft or suggestion, refresh Home with your personal sign-in and reopen the task.

### Keep unfinished work

Opening and closing a review leaves progress unchanged. To record a result, the learner chooses **Mark complete**, acknowledges the assigned lesson or submits a check. Selecting an answer can save a draft. If an item changed, close it, pull down on Home and reopen it. After an interrupted save, check the result before retrying.

With a personal HTTPS sign-in and editing access, choose **New private note** on Home. Tap **Notes**, then **Done** to keep your draft on this device.

After restarting SET, choose **Open latest draft** for the private draft you last edited in this workspace. Tap the draft count to choose another, or **New private note** to start with a blank note. Home keeps draft titles and text hidden. **Show saved notes** checks the server. For **Save unconfirmed**, reconnect and choose **Retry save** to repeat the original request.

To read offline without opening a note, choose **Read saved lessons** on Home. In a private note, choose **Saved lessons**. With a personal sign-in, both show up to six recent copies of your next assigned lessons in this workspace. The Home list and the lesson must both be less than 24 hours old. Reading here leaves your progress unchanged.

In the lesson, tap **Saved page tasks**. Choose a shared checkbox by number to read the lines around it. **Open when saved** means the checkbox matched both the saved Work list and that lesson version. Its current status is unknown. Tap **Back to lesson** to return to the same passage or Find match. This review leaves the checkbox, your private note and queued edits unchanged.

To switch between a checkbox and your note, tap **Back to editor** or **Back to note**. Tap **Resume saved checkbox** with the same number to read it again.

If you opened a private draft from Home, tap **Notes**, then **Done**. Home offers one **Resume** shortcut for that draft and the last lesson, task list or checkbox you viewed with it. SET checks the copies again when you tap it. Switching workspaces or restarting the app clears the shortcut and Find position. Choose a draft and a saved lesson separately when you return.

If the copies disagree or expire, refresh Home and reopen the lesson when online. To check an assigned issue, use **Home → Work**.

For a new page, choose **Continue writing** to reopen your draft. For an existing page, look under **Home → Pages**. SET lists pages with **Unsent edit on this device** first. Search the full list by title or choose **Show more**. If more pages remain, choose **Show more pages** to keep browsing on Home. Some pages in a saved list may need a connection to open.

Open the page and choose **Resume edit** if available. If the page changed, compare your edit with the shared version. Checkboxes and live lessons use the shared version. **Review in Connect** shows saved pages and edits waiting to sync or blocked. SET can retry pending saves on reconnect. Keep private writing in **Private notes**.

**Copy any unsent text you need before signing out, switching servers or removing a phone.** If SET reports **Device access ended**, the browser stays closed. When the foreground device check confirms revocation, SET removes the pairing and clears that session's unsent writing. A personal sign-in has separate drafts.

## Earlier first run and upgrade

On 31 December 2026 we tested the unmodified source at `75af4d3be2d75408a94aa63942389cd3495d7423`. The fresh install, local access, standalone relay and volume upgrade passed. **Three import checks failed on this revision.** The [beta results](#import-failures-and-beta-results) below cover the fixes separately.

## First account and local access

We built the API and web images from a clean Git archive. We ran `scripts/init-env.sh` with unused loopback ports and no inherited service settings. The empty database had zero users. The proxy returned 502 during startup. We waited for `/api/ready` to report `ok: true` before writing any data.

- The [installed home screen](assets/selfhost-journey/install-entry.png) offered local account creation. The first owner saved a private note and created a second workspace by keyboard. Quick capture in Work defaulted to private. Looking up either note in the other workspace returned 404.
- A cold phone sign-in reopened the original revision. A viewer could read the shared page but received 404 for the owner's private note. With registration closed, the account creation link disappeared and registration returned 403.
- After the relay test, we stopped the operator and restarted the original installation with a temporary, trusted HTTPS certificate. The owner could still sign in and read the private note and the edit made through Relay. A direct read-only API key read the page (200), failed to create a page (403) and lost read access after revocation (401). The owner's session still worked.

## Standalone relay

We used the standalone Dockerfile, a separate volume and a [test HTTPS proxy](../scripts/qa/relay/proxy.mjs) with private DNS. Of the workspace services, only the server shared a network with the proxy. PostgreSQL, Redis and workspace files stayed on the self-host. The operator had a read-only root and one data mount. We checked the directory contents without recording route names, keys or codes.

| Check | Observed result |
| --- | --- |
| Relay off | Direct access worked. The local settings showed **Relay is off**. |
| Operator and wildcard | The connector verified the test certificate. An unpaired hostname rejected a request with 403. |
| Pairing | The viewer received 403. The owner paired locally. The link reached **Online** with all channels off. Browser code creation returned 409 until the owner enabled Browser. |
| Browser only | The viewer could neither enable a channel nor create a browser code (403). A [phone browser](assets/selfhost-journey/remote-read.png) read and edited a shared page. A direct viewer read confirmed the saved text. A second use of the code returned 401. |
| Revoke device | The next request from the paired tab returned 401. The tab returned to **Connect this browser**. |
| Disconnect workspace | The viewer received 403. The owner disconnected with a second session active. The old route returned 403. The local link was empty and no devices remained. |
| Operator storage | The test directory held one 64-character hexadecimal credential digest while paired and no files after disconnect. The operator had no database or Redis configuration. |

The operator terminates TLS and can read browser traffic, including bearer credentials. The storage check covers this operator and this run. It cannot establish how another operator handles requests. See [trust and revocation](CLOUD_RELAY.md#trust-revocation-and-troubleshooting).

The first test setup ran out of automatic Docker subnets. We used explicit private test subnets. The proxy rejected a request that included the forwarded port in Host (421). We preserved the original host and port 443. Python's strict verifier rejected the initial test CA. We replaced it with a CA that specified certificate signing. The operator address alone worked before the wildcard did. The link reached **Online** only after the connector used the closed test DNS zone. Chromium used the temporary leaf key pin. The connector and the independent HTTPS client verified the certificate chain.

## Upgrade with existing volumes

We started a second empty project at `8546be27a8a003c1dc38644f9c41076e3da7548c`, the preceding relay-only revision. We seeded four fictional accounts, closed registration and replaced only the server and web images with the exact images from the fresh run. Both builds recorded 133 migrations through `200_note_import_undo.sql`. This checked an application upgrade with unchanged SQL.

| Synthetic ZIP | Notes | ZIP bytes | SHA-256 |
| --- | ---: | ---: | --- |
| Obsidian | 400 | 65,145 | `6c3fa1c1655e4ccd3cd1d88a452ee4a822bd8b6d1f49cac4cc18f8cf62ea7ba8` |
| Notion | 400 | 122,737 | `ecc31454bfac36c4722f588b4e845b4335e4bd2188c5833ee8600c6fe44dda66` |

- Each preview reported one missing map link and one skipped HTML file. Preview left the library unchanged. Identical retries returned the original IDs. A fresh preview of each ZIP showed 400 matching names and zero new notes.
- All 800 IDs and revision IDs matched after upgrade. Chromium listed 800 notes. The PNG loaded, the Unicode guide link worked in both directions and **Open visits** opened the [private table](assets/selfhost-journey/upgraded-table.png). Literal wiki text stayed in its cell. The PNG and original CSV matched the source bytes in both downloads and folder exports. An editor could not read the owner's notes, files or batch details (404).
- The shared file, link identity, assignment, due date and learner progress survived. A file request without a session or share returned 401. The learner could not read the manager report (403).
- We edited one note in each batch. Both stale undo attempts returned 409. After review, 398 Obsidian and 397 Notion notes moved to Trash. Exact retries returned the same receipts. PostgreSQL confirmed 795 trashed notes, five active notes and two undo receipts. Two edits and three linked notes remained.

[Generate the archives and repeat the upgrade checks](../scripts/qa/connected/README.md#check-private-notes-across-a-self-hosted-upgrade). An import undo affects notes in a batch. For a server rollback, follow [encrypted recovery](RECOVERY.md#upgrade-or-roll-back).

## Import failures and beta results

We ran the same small collision case against a separate beta build with the import fixes recorded in `c73cf670ebb76c5700bd404bff9ac4e1b143665e`. These fixes apply to new imports. Check previously imported links against the original files.

| Case | Unmodified 75af4d3 | Beta |
| --- | --- | --- |
| `Field/Log.md` links to a skipped `Field/Start.md` | Silently linked to `Other/Start.md` | Warned about the skipped target and preserved `[Start](Start.md)`. **Keep both** links to the numbered copy. |
| Export a heading link after import | `Plan.md#North%20Gate` became `Plan.md#North%2520Gate` | Export preserved `Plan.md#North%20Gate`. Unit checks also covered Unicode, parentheses and wiki delimiters. |
| Change the matching-name choice | [Showed Importing…](assets/selfhost-journey/collision-main.png) during a preview | [Showed Checking…](assets/selfhost-journey/collision-fixed.png) without writing notes. Only the final submission showed **Importing…**. |

The beta passed all 12 private-note unit tests and both 400-note imports and undos. In a separate six-note browser case, an interrupted preview allowed retry. A [reviewed undo](assets/selfhost-journey/undo-review.png) protected an edit, linked notes and a granted note. We dropped the response after the server committed the undo. The retry returned the same receipt. Restoring a note from Trash recovered its Markdown, image bytes and revision history.

The beta registration form identified the local server. The [disconnect confirmation](assets/selfhost-journey/local-disconnect.png) explained local access and how to remove a stale operator route. Cancel kept the connection online. We repeated pairing, viewer denials, device revocation and disconnect on the beta.

## Run boundaries

The serial run used Linux, Docker 29.10.2, Compose 5.8.1, Node 22 and Playwright 1.66.1 with Chromium. We used fresh secrets and volumes, cached build layers and a cached local inference image to avoid model downloads. API and database networks were private. The only published ports were on loopback. The standard API metadata reported an unknown revision, so we recorded the source pins and Docker image IDs separately.

| Build | Server image SHA-256 | Web image SHA-256 |
| --- | --- | --- |
| 8546be2 | `76e99f19d57a6dfe86e54f316a07302fe17de17a59b9f60810045cf421f5ef54` | `d07430bd75cdac1ab86829e4f7e98be59ecdfb1f0ee492f64195ef9dae544323` |
| 75af4d3 | `e7d21fd74820e7b839e17492419074d884483e0ae82734229289acb819e767c3` | `27b00e85ea31e9b8fce5fb77555e6f2aa9d51a0f195c16986f58a6dad0bf3fe5` |
| Beta | `2384d2384e40cdcb90bdd1e881af8c43a5a2b4398ecd224d91edf252c992e1ae` | `d1a3a082e5a52ae60f4db5af69aa0604a9ac2e143a82970e38a8276d9d6ca285` |

The standalone operator image was `sha256:1e0d1d724bfff5b24fb3588bd02c4ae19b4dcabf9526550c8a434d2c874de696`. We stopped all 17 test containers and left volumes intact. No hosted account, checkout, payment, external provider, customer data or off-host backup was involved. We did not test public DNS, an external operator, real devices, backup restoration, full browser coverage or hosted CI.
