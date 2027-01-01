# SET on iOS

For an existing installation, [reopen your workspace and review a note, lesson or task](../docs/SELFHOST_JOURNEY.md). The [current source candidate](../scripts/qa/selfhost-release/README.md) still needs native qualification.

Use Node 22.13 or later in the 22 series and the committed lockfile. Keep the full checkout because Metro imports the same agenda and calendar functions as web Home. From this directory run the following checks.

```sh
npm ci
node --test test/*.test.cjs
python3 -B -m unittest discover -s test
npm run typecheck
npm run check:ios
npm run export:ios
```

## iOS release checks

The [earlier native results](../docs/FIELD_SCHOOL_VERIFICATION.md#native-release-gates) identify the source tested at that time. Repeat these checks for the exact build you intend to distribute.

Run the project checks on Linux or macOS with Python 3. `check:ios` generates a temporary iOS project and checks the phone and tablet targets, embedded share extension, App Group, permission prompts, push entitlement, SQLCipher and native modules. When `swiftc` is available it also tests the shared inbox against Expo's payload format. The export checks the JavaScript bundle. Neither check launches iOS.

For a hosted Mac, choose **Actions → iOS release checks → Run workflow**. Verify the branch and commit. Choose **all** to run three independent jobs, or select one check to retry it. If a job expires in the queue, **26-intel** uses a separate Mac pool with Xcode 26. Record the actual Xcode and OS versions for each run.

| Check | Evidence |
| --- | --- |
| **simulators** | **ios-screenshots** from the installed Release app on iPhone and iPad |
| **expo-go** | **expo-screenshots** from the SDK 59 demo on iPhone |
| **archive** | Unsigned arm64 build and inspection results in the job log |

Download screenshots within seven days. Look for a failure screenshot if a UI test stops early. The runner uses no signing credentials and keeps no archive.

The Expo Go check closes a lesson without recording progress, completes both lessons, saves a page and reopens it from Activity. It keeps an edit after Cancel, saves the change and checks Library. Leaving the demo must clear both the page and progress. To repeat it locally, use the [SDK 59 simulator client](https://github.com/expo/expo-go-releases/releases/tag/Expo-Go-59.0.3) and run `npm run check:ios -- --expo-go /path/to/ExpoGo.app "$HOME/SET-go-$(date +%s)"`.

To run locally on a Mac, install Xcode, a compatible iOS simulator runtime and CocoaPods. Use a new output directory for each run.

```sh
npm run check:ios -- --simulators "$HOME/SET-sim-$(date +%s)"
```

This builds Release in a temporary directory and starts it on fresh iPhone and iPad simulators. Inspect the light and dark launches, enlarged text and workspace screenshots. XCTest signs in to a fictional workspace, recovers from a changed lesson, reopens a draft offline, syncs it once and checks viewer access.

On iPhone a separate test app uses the system share sheet. It sends a note while SET is closed and a link while the draft is open. Check **iPhone-shared.png** for one copy of each item and the original title. The sender and test runner stay out of the device archive.

The HTTPS fixture listens on loopback. Only the disposable simulators trust its temporary certificate. The script removes those simulators and its test files when it exits. Run the [device checks](#device-acceptance) separately.

The [server CI job](../.github/workflows/ci.yml) runs [learning-smoke.cjs](learning-smoke.cjs) against a disposable SET server and PostgreSQL. It drops the replies to a page creation and an edit after the server saves them. The mobile queue must recover without adding a second page or revision. It must also keep a conflicting draft available for review. This check uses in-memory SQLite. The simulator exercises the native database and Keychain.

Run `npm run check:ios -- --device-build` on a Mac to build a temporary unsigned archive. The check requires arm64 device executables for SET and its extension, the embedded JavaScript and both privacy manifests. The hosted run includes this check. An unsigned archive cannot run on your iPhone.

For a signed build, configure your bundle identifier, development team and provisioning privately. Use the same App Group for SET and its share extension. Enable push for the app target. Generate the project with `npx expo prebuild --platform ios` in a clean checkout. Use `npx expo run:ios --device` for development testing. Keep signing material outside the repository.

Check the final signatures on the Mac. If Xcode signs during export, unpack a private copy of the exported IPA as a ZIP and select its app in **Payload**. If the archive already carries the final distribution signatures, check the archive directly. Use the command for your build.

```sh
npm run check:ios -- --signed-app /path/to/Payload/SET.app
npm run check:ios -- --archive /path/to/SET.xcarchive
```

Both commands check the packaged app and extension, Apple distribution identities, team, bundle IDs, versions, App Group, production APNs entitlement and embedded JavaScript. [Export can change the signed entitlements](https://developer.apple.com/library/archive/qa/qa1798/_index.html). Repeat the check after any re-signing. Neither command signs, uploads or submits a build. Keep Apple’s distribution validation and [device acceptance](#device-acceptance) as separate release steps.

## Learning and recovery

Home uses the same assignment order and deadlines as web Home. Pull down to refresh assignments and recent pages together. **View schedule** shows when checks open and close. Completed work and previous releases have separate sections. Each score or acknowledgement stays with its release.

- For a live path, choose **Open lesson**. With a personal sign-in, tap **Mark complete** after reading an eligible text lesson online. If the page changes, reopen the assignment and read the latest version. If SET cannot confirm the save, close the lesson and refresh Home before trying again.
- Paired phones and offline copies offer **Preview lesson**. If a lesson needs the web reader or the server predates phone completion, choose **Open assignment in browser** and sign in with the same account.
- For an assigned text lesson, **I have read this lesson** records your acknowledgement after SET rechecks the release, edition and lesson online. Opening a lesson or reconnecting leaves your record unchanged.
- Use the web client for interactive activities, rich lessons and exams. On a paired phone, use your personal browser for decisions and confirmations. If the phone has no direct HTTPS address, open My Tasks on the workspace computer.

Home and page copies show when they were saved. They can be up to 24 hours old. Open Connect to review pending shared pages, edits and conflicts for this workspace. When the phone reconnects, it checks membership before sending anything. The server also checks page access, the original revision, the current release and the retry key. If an edit is blocked, copy it, open the latest page, compare the two versions and apply the changes you want. Discard the local draft only after checking the result. Older queued edits without release information require the same manual review.

With local signup open on a fresh disposable loopback stack, run `SET_DISPOSABLE_TEST=1 SET_TEST_PORT=8080 node mobile/learning-smoke.cjs` from the repository root. Substitute the port for your test stack. It creates two synthetic accounts, uploads two test files, checks names and retries, pairs and revokes a test phone, creates two releases and tests a personal acknowledgement. It also checks a citation after an unpublished edit and after a new release. Run `scripts/qa/procedure-change/lessons.py` under the same conditions to exercise an unchanged offline source across release replacement. Never point either check at a shared or live instance. The Node tests exercise SQLite statements with a simulated key store. A real device is needed to validate SQLCipher, native controls and sharing.

## Check a cited page

In **SET Intelligence**, select **Open approved source** for a procedure or **Open cited page** for a regular page. SET checks the workspace, release and revision before it shows the text. If a page changed, search again. Keep the app and the server up to date.

A **Superseded revision** is for historical reference. In **Review**, the page can be a working copy. Check Home for your current assignment.

## Pair an iPhone

1. On the SET dashboard, open **Connect iPhone**. Check the workspace. Leave **Full Intelligence** off unless you need restricted search or reviews on the phone. For owners this option also allows provider changes.
2. Select **Show QR and code**. Keep the invitation private. It expires in two minutes.
3. In the iPhone app, choose **Self-hosted → Scan dashboard QR**. Confirm the server before pairing.
4. Check **Trusted devices** on the dashboard. Sign out any phone you don’t recognize.

Without a camera, choose **Use dashboard code**. Enter your trusted direct HTTPS address and the eight digits. You can paste both groups together. If the code expires, generate a new one. Relay pairing requires the QR code.

## Server selection

Set EXPO_PUBLIC_SET_CLOUD_URL to the official HTTPS origin for a cloud build. Cloud sign-in asks only for email and password. If the origin is missing or invalid, the app starts on Self-hosted and explains how to pair when someone selects Cloud. SET checks /api/meta for the selected edition before submitting a password. Browser SSO still requires the web client.

If a Cloud workspace becomes inactive, SET pauses sync. You can copy local text or switch workspaces. Once access returns, select **Check again**. Saved changes resume syncing after SET checks permissions. Unsubmitted notes and edits still need an explicit save.

Choose **Self-hosted** and **Sign in with password**. Enter the server’s HTTPS origin or set `EXPO_PUBLIC_SET_SERVER_URL`. **Find a server nearby** checks the configured address and `https://set.local`. Native iOS builds also look for SET Connect services with Bonjour. Discovered HTTPS addresses must use a `.local` name and a trusted certificate. An HTTP listing prompts you to scan the dashboard QR code.

Use private HTTPS over a VPN for remote access. Never forward database, Expo or test ports to the Internet.

## Disposable paired test

For synthetic fixtures only. Start the isolated stack on loopback port 47961. Create a fictional account with an address matching iphone-xxxxxx@example.test (six lowercase hex digits). Keep the address and random password on two lines in the operator's private %LOCALAPPDATA%/SET-Phone-Test/login.txt file. Close registration before enabling the test. Under Node 22 on Windows, run scripts/phone-test.mjs from the repository root with SET_DISPOSABLE_TEST=1 and SET_PHONE_BIND set to the PC's 192.168.x.x address. Install mobile dependencies first. Use Expo Go on the same trusted /24 network, launched with the PC's LAN address. It checks port 47962 on the Expo host.

Tap **Show code on PC** on the phone. On the Windows desktop running the relay, a window displays eight digits for two minutes. Enter them on the phone and tap **Pair and sign in**. Closing the window, five failed tries, successful pairing or requesting another code invalidates the code. Requests are limited to one per ten seconds. A new successful pairing replaces the previous device session. The temporary relay stops accepting connections after six hours. Restarting invalidates all pending codes and sessions. The account password and backend token remain on the PC. The relay accepts a limited set of operations, including test uploads up to 5 MiB. Registration, browser SSO and administrative routes are unavailable through the relay. Sign out when finished. Use HTTPS directly for normal use.

## Expo Go preview

Use Expo Go for **SDK 59**. During the beta, use the matching TestFlight build on iPhone. Run `npx expo start --go --lan` and scan the QR code on the same trusted network.

Choose **Explore demo workspace** to try a two-lesson course without a server. **Close** leaves progress unchanged. Choose **Complete demo lesson** after each lesson and check Home for the result. Create a page, open it from Activity, then edit it. **Connect → Leave demo** or a reload clears demo pages, drafts and progress. Demo activity stays on the device and creates no training records.

For online saves, sign in to a compatible HTTPS test server. Incoming shares, offline storage and push require the native app.

When TestFlight moves to another SDK, check [Expo’s release notes](https://expo.dev/changelog) and compare `npm view expo dist-tags` with the SDK shown on the phone. During a beta, `next` can be ahead of `latest`. Install the matching version with `npx expo install expo@<version> --fix`, run `npx expo-doctor` and repeat the project checks above. Keep the updated lockfile and restart Metro before scanning again.

## Native workflows

Use an isolated SET installation on the matching server revision with all migrations applied over trusted HTTPS. Enter its origin and a synthetic account. Test password login and dashboard pairing separately. Browser SSO and agent management use the web client.

- Home shows assignments, lesson progress and recent updates. Opening a lesson does not record completion.
- With a personal HTTPS login, open **Library → Private notes** or **Create → New private note**. Type a title and Markdown, choose **Save note**, then search for a phrase from the body. Check the same account on the web. A rich document opens as a text preview. Use the web editor to keep all of its formatting. Check a second member cannot find the note. Paired phones and Expo Go have no private note action.
- Close a private draft and reopen it under **On this device**. Retry an interrupted save from that draft. The app keeps the original request until the server confirms it. The shared page queue cannot sync private notes. Test a conflicting edit, role change and sign-out with only a private draft. Signing out clears unsent text.
- On a personal connection, open an assigned procedure check and select one answer. Wait for **Draft saved**, reopen the same check on the web and review the choice. Check that no score appears until you submit. A paired phone still cannot request the check.
- **Search titles** filters Library on the device. Use **Search workspace** to search page content. **Share page** opens the system share sheet with the page title and Markdown. **Edit Markdown** queues changes with a base revision. The server rejects stale changes and rich content that would be lost in conversion. Open Connect to copy and reconcile rejected drafts before discarding them.
- Share one item to **SET**. Tap **Done** in the share sheet, then open SET. **Create** adds text and links to the current draft as separate paragraphs. Review the workspace and note before saving. Open SET between shares. If an import fails, retry or dismiss the copy. Viewers must switch to a workspace with editor access and share again.
- The native app keeps unsubmitted text and attachment details in encrypted local storage for each account and workspace. After a restart, check **Create** or reopen the page and choose **Resume edit**. If the page changed, compare the versions first. A confirmed sign-out or server switch discards unsubmitted drafts. SET also removes drafts when it detects lost editing access. **Save page** queues a note for sync. A request ID protects it from duplicate saves on retry.
- Choose or share one attachment at a time. The temporary file is in the device cache. If the system removes it, choose the original again or remove the attachment. **Upload file** requires connectivity and immediately shares the file with workspace members. A direct HTTPS upload reuses its request ID when you retry the same selection. Removing the link leaves the uploaded file in the workspace.
- Use **Open link** beside a standalone web address. **Share page** sends Markdown, including relative file links. To send the file itself, sign in directly over HTTPS and use **Share file** beside a standalone attachment. SET rechecks access with the server. For a paired session or a page with unsupported formatting, use the web app.
- Connect shows each workspace and your role. SET reopens the last workspace if you still have access. Connect retries pending writes for the selected workspace. While active, the app also retries on foreground and every minute. Access revocations cannot take effect on a disconnected device immediately. Logout and server switching attempt to clear cached reads. Queued changes stay encrypted for the same server and account. Do not use a shared phone for sensitive data.
- Activity opens on **All events**. Select **Agent edits** to filter the list. Open a linked event to read the current page. Use the web app to review proposals and administer collections.
- Push is off by default. For an approved installation, configure Expo and APNs credentials privately, set `expo.extra.eas.projectId` in the build and enable `SET_MOBILE_PUSH=1` on the matching server. **Enable notifications** appears only when supported. Opt in on the phone. Generic notices go through Expo and Apple. SET checks delivery tickets but does not collect final delivery receipts. If registration is unconfirmed, disable notifications before retrying. Disable while connected before switching accounts.

## Device acceptance

On iPhone, type a title and a note in **Create**. Tap **Hide keyboard** beside **Save page**. Switch to **Library** and back. Check that both fields still contain your text and the page is still unsaved.

Test the distribution build with synthetic data on iPhone and iPad. Verify password sign-in, Bonjour discovery, camera permission denial and recovery, dashboard pairing, secure session restore and revocation. Use VoiceOver to check navigation, action names, alerts and focus after dismissing the reader.

Share text from another app with SET closed, with a reader open and with a draft in Create. Each message must appear once. Add two links in succession and open each one from the saved page. Share a PDF, add more text, then upload the file and save the page. Compare the filename and downloaded bytes. Share as a viewer, sign out and verify that a different account starts with an empty draft.

Test both appearance modes, large type and safe areas. In Create and Edit Markdown, paste a long note, then type on a new line at the end. Check that the caret and Save stay above the keyboard. Test cold and warm share launches, airplane mode, app restart, duplicate retries, a second editor changing the same note, role loss, sign-out and workspace switching. On an explicitly approved test installation verify permission denial and revocation, foreground and background notification delivery, and the absence of page content on the lock screen. A successful prebuild cannot establish any of these outcomes.

### Live lesson progress

On the isolated HTTPS test server, assign two plain text pages in order to two synthetic learners. Use a live path without activities or extra instructions.

1. Sign in with the first learner’s password. On Home, open lesson 1 and tap **Close**. Progress must stay at zero.
2. Reopen it. Have a test editor change the page before you tap **Mark complete**. Expect a message to reopen the assignment. Check that progress is still zero.
3. Reopen the revised lesson. Tap **Mark complete** twice quickly. While Home updates, the old lesson must stay unavailable. Check that Home names lesson 2 and shows one completion. Verify the same result in My Tasks on the web.
4. Open lesson 2. Check that **Open assignment in browser** lands on the same page, path and step. Return to SET and complete it on the phone. Restart the app. The course must appear under Completed with two lessons. The second learner must still have zero completions.
5. Preview lesson 1 on a device paired to the second learner. Then sign in with that learner’s password, open the lesson online and close it. Turn on airplane mode, refresh Home and reopen the saved copy. Both the paired and offline previews must hide **Mark complete**. Reconnect and verify that progress is unchanged.
