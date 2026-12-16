# Google Workspace and private page drafts

**Pages → Draft & review** opens a blank private document canvas. On an existing page the same action starts with a copy of its saved text. Owners and editors can do this in SET Cloud and self-hosted SET. The shared [Canvas](../CANVAS.md) is a separate presentation surface.

## Combine documents

1. Add up to **12 sources** in any mix. Choose SET pages, Google Docs, Sheets, Slides, Gmail messages or Calendar events. You can also upload files or paste text. Open a source to compare wording, check extraction warnings, append its text or remove it. The combined text limit is 60,000 characters. A file can be up to 10 MiB. TXT and Markdown use UTF-8. PDF, DOCX and PPTX use SET's text extractor. Scans need OCR elsewhere.
2. Use **Append** or type in the document. The Markdown toolbar formats headings, lists, quotes, bold and italic text. For bold and italic you can also use Ctrl+B and Ctrl+I (Command+B and Command+I on Mac). For AI help choose **Combine**, **Summarize** or **Rewrite** in the side panel. On a phone switch between **Sources**, **Draft** and **Copilot**. Selecting part of the draft lets you rewrite only that span.
3. Check the named workspace provider before you authorize a suggestion. Combining and summarizing send the selected source titles and text plus instructions. A rewrite sends just the selected or full draft text and instructions. Suggestions do not run tools. If the provider changes, reopen and confirm the new destination.
4. Open a numbered reference to see the quote in its source. Accept or reject each section. **Next decision** finds the first unresolved choice. Disputed details you choose go at the end of the draft. **Leave out** excludes the disputed wording. SET checks quotes against the source text and requires every source to be cited. Check facts yourself. A model can omit a detail or miss a conflict. Switch between **Original** and **Accepted edits** to check the result before applying it. On a phone this comparison is under **Draft**. **Apply to draft** replaces the indicated range in your working copy. Use **Undo** to reverse that application before further edits.
5. **Save draft** keeps the title, text and source copies private to the author in this workspace. Use **My drafts** to resume. Only applied text is saved. Pending choices and unsaved edits remain in this tab. A draft can contain 100,000 characters. A version conflict preserves the current edit and allows saving a separate draft.
6. **Review & share** shows the final text. **Publish new page** creates an independent page readable by workspace members, even when a source has the same title. Publication locks the draft. A retry returns the same page ID. A changed or removed SET source blocks publication until you review and refresh or remove that source. Check formatting before publishing. The copy supports safe text and Markdown. Embedded media, HTML and executable checkpoints must be removed.
7. For Google, choose a **Google destination** under **Review & share**. Verify the account in Google's chooser, especially if you use multiple accounts. SET saves the private copy, verifies its version and SET source revisions, then exports the displayed title and text. Only Calendar also takes a start and end. No existing destination ID is accepted.

### What gets copied

| Service | Import | Create |
| --- | --- | --- |
| Docs | Body text across [tabs and subtabs](https://developers.google.com/workspace/docs/api/how-tos/tabs), including table text. Pending suggestions and comments are excluded. | A [new Doc](https://developers.google.com/workspace/drive/api/guides/manage-uploads) from plain text. |
| Sheets | Displayed values from visible tabs, excluding rows and columns marked hidden or filtered. Use **Limit sheet range** for an optional [A1 range](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/get) such as `'Friday'!A1:D20`. | A [new spreadsheet](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/create). Newlines start rows and tabs start columns. All cells are literal strings, including those starting with `=`. |
| Slides | Text from visible slides, including grouped shapes and tables. Speaker notes are excluded. | A [new presentation](https://developers.google.com/workspace/slides/api/reference/rest/v1/presentations/create) with simple text slides. A [revision-checked initialization](https://developers.google.com/workspace/slides/api/reference/rest/v1/presentations/batchUpdate) uses only the newly returned ID. An interruption can leave an empty presentation. |
| Gmail | **Browse Gmail** and choose **Load Gmail** to search up to ten message subjects and dates. Preview selected bodies and check for quoted replies and signatures. Attachments are excluded. | A new [unsent plain-text draft](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.drafts/create) with no recipients. Open Gmail drafts to find it in the chosen account. SET never sends it. |
| Calendar | **Browse Calendar** and choose **Load Calendar** for up to ten upcoming events on the primary calendar. Preview the selected times, locations and descriptions. | A [new private event](https://developers.google.com/workspace/calendar/api/v3/reference/events/insert) on the primary calendar. Confirm local start and end times. No guests or invitations. Calendar sharing and administrator policies still apply. |

The two searches go directly to Google after you click **Load**. Review the preview before choosing **Add to sources**. File imports check whether copying and downloading are allowed. Formatting, media and revision history stay with the originals. Review the extracted text. Remove and select a source again to refresh it. SET does not monitor subsequent changes or access revocations in Google.

If Google creation cannot be confirmed, check the destination before trying again. SET does not automatically retry exports. Repeating one may create a second copy. Regular live page editing and standalone edit tools remain separate operations.

## Configure Google Workspace

The connector is off by default. The Cloud operator sets up one project for the hosted service. A self-hosted operator supplies their own project. Use the same settings in private, hosted Community and Cloud Compose deployments. The draft editor works without Google. Manual editing also works with AI disabled.

1. Set the exact external HTTPS origin in `APP_URL` and allow it in `WEB_ORIGIN`. Local development can use a loopback origin with its port. In a dedicated Google Cloud project enable the Google Picker, Drive, Docs, Sheets and Slides APIs. Enable Gmail and Calendar APIs only for services you plan to offer. Configure the consent screen, authorized users and any publication or verification required for your audience.
2. Follow [Google Picker setup](https://developers.google.com/workspace/drive/picker/guides/web-picker). Create a web OAuth client with SET's exact **Authorized JavaScript origin**, a browser key restricted to Picker and Drive, and find the numeric project number. Restrict the key's websites to your SET origin with `/*` and `https://docs.google.com/*`. Keep these values in the deployment configuration.

| Server variable | Public browser value |
| --- | --- |
| `SET_GOOGLE_CLIENT_ID` | Web OAuth client ID ending in `.apps.googleusercontent.com` |
| `SET_GOOGLE_API_KEY` | Restricted browser API key |
| `SET_GOOGLE_APP_ID` | Numeric project number for the same project |

3. Apply the server configuration through your normal deployment process. These three values are sent to authorized browsers. Never put a client secret, service account or refresh token in them. With a custom proxy, allow Google sign-in popups and the Picker frame. A restrictive policy must account for scripts from `accounts.google.com` and `apis.google.com`, frames from `accounts.google.com` and `docs.google.com`, and API calls to `accounts.google.com`, `www.googleapis.com`, `docs.googleapis.com`, `sheets.googleapis.com`, `slides.googleapis.com` and `gmail.googleapis.com`. Check popup isolation if enforcing Cross-Origin-Opener-Policy.
4. An owner checks **Settings → Workspace → Allow Google Drive in Draft & review**. Enable **Allow Gmail** and **Allow Calendar** separately if needed. Each editor connects their own account when choosing a file or explicitly loading a service. SET uses the [browser token flow](https://developers.google.com/identity/oauth2/web/guides/use-token-model) with [per-file access](https://developers.google.com/workspace/drive/api/guides/api-specific-auth) (`drive.file`). This Google permission can allow edits to chosen files. The SET connector implements reads and new-file creation only. Google access stays in memory and is tied to the SET login and workspace. Reconnect after expiration or reload.
5. Review each permission with your Google administrator. Switching between different permissions reopens the account chooser. The browser requests a single scope at a time with previously granted scopes excluded. Google permissions can cover more data and actions than this connector uses.

| Operation | OAuth scope after `https://www.googleapis.com/auth/` |
| --- | --- |
| Pick, read or create Drive files | `drive.file` |
| Search and preview mail | `gmail.readonly` |
| Create an unsent draft | `gmail.compose` (also grants the ability to send email) |
| Find and preview primary calendar events | `calendar.events.owned.readonly` |
| Create a guest-free event | `calendar.events.owned` (allows editing events on owned calendars) |

Both [Gmail scopes](https://developers.google.com/workspace/gmail/api/auth/scopes) are restricted. Plan for any required Google verification and security assessment before enabling Gmail for external users. A saved Gmail snapshot reaches your SET server. A user can also explicitly authorize sending source text to a configured model. Assess those data flows before launch. Check [Calendar scope definitions](https://developers.google.com/workspace/calendar/api/auth) separately.

### Privacy and removal

**Disconnect Google** clears the current tab permission and requests revocation for the currently connected account. If you used several accounts, check each one. You can also revoke the grant in Google Account connections. Keep Drive authorization separate from any Google sign-in project to isolate revocations. Turning off Drive disables all Google options. The Gmail and Calendar settings are preserved for the next time Drive is enabled. SET checks service availability on new snapshot saves, suggestions using Google sources and export preparation. Reload open canvases after changing settings. Previously saved snapshots and independently published copies remain. **Discard draft** removes the saved text and source copies, leaving a retry marker. Removing a membership deletes that author's draft rows in that workspace. Manage backups and published copies separately.

Google data in a saved draft is stored in SET's database. It stays outside the page search index, shared workspace exports and automatic embeddings. An authorized private-draft client can read it. Review [Google's Workspace user data policy](https://developers.google.com/workspace/workspace-api-user-data-developer-policy) and the provider's data handling before enabling transfers, including transfers through clients. Use **Settings → AI Providers** to configure the workspace chat model. Self-hosted deployments can use a local provider. A model needs to return structured JSON for review.

### Optional Google sign-in

SET's [OIDC login](../../server/src/auth/oidc.ts) is independent of Drive. For [Google sign-in](https://developers.google.com/identity/openid-connect/openid-connect) register the exact redirect URI `<APP_URL>/api/auth/oidc/callback`. Set `OIDC_ISSUER=https://accounts.google.com`, `OIDC_NAME=Google`, `OIDC_CLIENT_ID` and the private server-side `OIDC_CLIENT_SECRET`. SET supports one issuer per deployment. Private preview disables OIDC. Cloud requires a verified email and honors registration closure. Self-hosted SSO can provision accounts even with local registration closed. The existing login matches email addresses. Enforce identity-provider access rules separately. Do not rely on a Google account alone to enforce an organization boundary.

See [the Content API](../CONTENT_API.md#private-page-drafts) and [MCP consent](../MCP_AUTHORIZATION.md) for external clients. Users can enter the canvas directly from an authorized client's `open_page_draft` link. The link grants no access by itself.
