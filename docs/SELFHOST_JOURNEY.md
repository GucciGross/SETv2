# Self-hosted first run and upgrade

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

We ran the same small collision case against a separate beta build with the changes in this checkout. These fixes apply to new imports. Check previously imported links against the original files.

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
