# SET on iOS

Use Node 22.13 or later in the 22 series and the committed Expo SDK 58 lockfile. Keep the full checkout because Metro imports the same agenda and calendar functions as web Home. From this directory run the following checks.

```sh
npm ci
node --test test/*.test.cjs
npm run typecheck
npm run export:ios
```

## Learning and recovery

Home orders required work, scheduled checks and missed windows using the same rules as web Home. Pull down to refresh. Completed work and previous releases have separate sections. A previous score or acknowledgement stays with that release. Only the learner can confirm a text lesson, after an online recheck of the assigned release, edition and lesson. Browsing or reconnecting never sends an acknowledgement. Interactive activities, rich lessons and exams open in the personal web client. Sign in to the same account. A paired phone can read the assignment. For decisions and confirmations use the web handoff. If there is no direct HTTPS address, open My Tasks on the workspace computer.

Home and page copies show when they were saved. They can be up to 24 hours old. Open Connect to review pending notes, edits and conflicts for this workspace. When the phone reconnects, it checks membership before sending anything. The server also checks page access, the original revision, the current release and the retry key. If an edit is blocked, copy it, open the latest page, compare the two versions and apply the changes you want. Discard the local draft only after checking the result. Older queued edits without release information require the same manual review.

With local signup open on a fresh disposable loopback stack, run `SET_DISPOSABLE_TEST=1 SET_TEST_PORT=8080 node mobile/learning-smoke.cjs` from the repository root. Substitute the port for your test stack. It writes two synthetic accounts, pairs and revokes a test phone, creates two releases and tests a personal acknowledgement. It also checks a citation after an unpublished edit and after a new release. Run `scripts/qa/procedure-change/lessons.py` under the same conditions to exercise an unchanged offline source across release replacement. Never point either check at a shared or live instance. The Node tests exercise SQLite statements with a simulated key store. A real device is needed to validate SQLCipher, native controls and sharing.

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

For password sign-in, enter the self-host’s HTTPS origin or set `EXPO_PUBLIC_SET_SERVER_URL`. **Find a server nearby** checks the configured address and `https://set.local`. Native iOS builds also look for SET Connect services with Bonjour. Discovered HTTPS addresses must use a `.local` name and a trusted certificate. An HTTP listing prompts you to scan the dashboard QR code.

Use private HTTPS over a VPN for remote access. Never forward database, Expo or test ports to the Internet.

## Disposable paired test

For synthetic fixtures only. Start the isolated stack on loopback port 47961. Create a fictional account with an address matching iphone-xxxxxx@example.test (six lowercase hex digits). Keep the address and random password on two lines in the operator's private %LOCALAPPDATA%/SET-Phone-Test/login.txt file. Close registration before enabling the test. Under Node 22 on Windows, run scripts/phone-test.mjs from the repository root with SET_DISPOSABLE_TEST=1 and SET_PHONE_BIND set to the PC's 192.168.x.x address. Install mobile dependencies first. Use Expo Go on the same trusted /24 network, launched with the PC's LAN address. It checks port 47962 on the Expo host.

Tap **Show code on PC** on the phone. On the Windows desktop running the relay, a window displays eight digits for two minutes. Enter them on the phone and tap **Pair and sign in**. Closing the window, five failed tries, successful pairing or requesting another code invalidates the code. Requests are limited to one per ten seconds. A new successful pairing replaces the previous device session. The temporary relay stops accepting connections after six hours. Restarting invalidates all pending codes and sessions. The account password and backend token remain on the PC. The relay accepts a limited set of operations, including test uploads up to 5 MiB. Registration, browser SSO and administrative routes are unavailable through the relay. Sign out when finished. Use HTTPS directly for normal use.

## Expo Go preview

Run `npx expo start --go --lan` and scan the QR code on the same trusted network. Choose **Explore demo workspace** for an in-memory example with synthetic notes, an assignment and agent activity. Sign out or reload to reset it. For online saves, sign in to a compatible HTTPS test server. Incoming shares, offline storage and push require the native app.

The export checks the JavaScript bundle only. SQLCipher, notifications and the share extension require a native build. On macOS with Xcode, configure your own bundle identifier, development team, App Group and provisioning for both targets. Add your Expo project ID under expo.extra.eas.projectId for push. Generate with `npx expo prebuild --platform ios` in a clean checkout and run `npx expo run:ios --device`. Keep signing material outside the repository.

Use an isolated SET installation on the matching server revision with all migrations applied over trusted HTTPS. Enter its origin and a synthetic account. The native client uses password login. Browser SSO and agent management are separate.

- Home shows assignments, lesson progress and recent updates. Opening a lesson does not record completion.
- Library searches titles. Share page exports text through iOS. Edit Markdown queues changes with a base revision. The server rejects stale changes and rich content that would be lost in conversion. Open Connect to copy and reconcile rejected drafts before discarding them.
- Create accepts text, links or a single attachment from the share extension. File upload requires connectivity and shares the file with workspace members immediately. Saving the note is a separate action. A request ID protects against duplicate page creation on retry.
- Connect switches workspaces and retries pending writes for the selected workspace. While active, the app also retries on foreground and every minute. Access revocations cannot take effect on a disconnected device immediately. Logout and server switching attempt to clear cached reads. Queued changes stay encrypted for the same server and account. Do not use a shared phone for sensitive data.
- Activity shows agent changes. Use the web app to review proposals and administer collections.
- Push is off by default. Enable SET_MOBILE_PUSH=1 on an approved server and configure Expo and APNs credentials privately. Opt in on the phone. Generic notices go through Expo and Apple. Delivery tickets are checked, final delivery receipts are not collected. Disable while connected before switching accounts.

## Device acceptance

Test both appearance modes, keyboard and safe areas, cold and warm share launches, airplane mode, app restart, duplicate retries, a second editor changing the same note, role loss, sign-out and workspace switching. On an explicitly approved test installation verify permission denial and revocation, foreground and background notification delivery, and the absence of page content on the lock screen. A successful prebuild cannot establish any of these outcomes.
