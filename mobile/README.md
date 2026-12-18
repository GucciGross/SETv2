# SET on iOS

Use Node 22 and the committed Expo SDK 58 lockfile. From this directory run the following checks.

```sh
npm ci
node --test test/*.test.cjs
npm run typecheck
npm run export:ios
```

## Server selection

Set EXPO_PUBLIC_SET_CLOUD_URL to the official HTTPS origin for a cloud build. Cloud sign-in asks only for email and password. If the origin is missing or invalid, the app starts on Self-hosted and explains how to pair when someone selects Cloud. SET checks /api/meta for the selected edition before submitting a password. Browser SSO still requires the web client.

Self-hosted clients can use a manually entered HTTPS origin or EXPO_PUBLIC_SET_SERVER_URL. Find a server nearby checks that origin and https://set.local for a SET metadata response. Configure local DNS and a certificate trusted by the phone for automatic lookup. No subnet sweep or Bonjour service enumeration occurs. Use private HTTPS over a VPN for remote access. Never forward the database, Expo or test ports to the Internet.

## Disposable paired test

For synthetic fixtures only. Start the isolated stack on loopback port 47961. Create a fictional account with an address matching iphone-xxxxxx@example.test (six lowercase hex digits). Keep the address and random password on two lines in the operator's private %LOCALAPPDATA%/SET-Phone-Test/login.txt file. Close registration before enabling the test. Under Node 22 on Windows, run scripts/phone-test.mjs from the repository root with SET_DISPOSABLE_TEST=1 and SET_PHONE_BIND set to the PC's 192.168.x.x address. Install mobile dependencies first. Use Expo Go on the same trusted /24 network, launched with the PC's LAN address. It checks port 47962 on the Expo host.

Tap **Show code on PC** on the phone. On the Windows desktop running the relay, a window displays eight digits for two minutes. Enter them on the phone and tap **Pair and sign in**. Closing the window, five failed tries, successful pairing or requesting another code invalidates the code. Requests are limited to one per ten seconds. A new successful pairing replaces the previous device session. The temporary relay stops accepting connections after six hours. Restarting invalidates all pending codes and sessions. The account password and backend token remain on the PC. The relay accepts a limited set of operations, including test uploads up to 5 MiB. Registration, browser SSO and administrative routes are unavailable through the relay. Sign out when finished. Use HTTPS directly for normal use.

## Expo Go preview

Run `npx expo start --go --lan` and scan the QR code on the same trusted network. Choose **Explore demo workspace** for an in-memory example with synthetic notes, an assignment and agent activity. Sign out or reload to reset it. For online saves, sign in to a compatible HTTPS test server. Incoming shares, offline storage and push require the native app.

The export checks the JavaScript bundle only. SQLCipher, notifications and the share extension require a native build. On macOS with Xcode, configure your own bundle identifier, development team, App Group and provisioning for both targets. Add your Expo project ID under expo.extra.eas.projectId for push. Generate with `npx expo prebuild --platform ios` in a clean checkout and run `npx expo run:ios --device`. Keep signing material outside the repository.

Use an isolated SET installation with migrations 124 through 126 over trusted HTTPS. Enter its origin and a synthetic account. The native client uses password login. Browser SSO and agent management are separate.

- Home shows assignments, lesson progress and recent updates. Opening a lesson does not record completion.
- Library searches titles. Share page exports text through iOS. Edit Markdown queues changes with a base revision. The server rejects stale changes and rich content that would be lost in conversion. Open Connect to copy and reconcile rejected drafts before discarding them.
- Create accepts text, links or a single attachment from the share extension. File upload requires connectivity and shares the file with workspace members immediately. Saving the note is a separate action. A request ID protects against duplicate page creation on retry.
- Connect switches workspaces and retries pending writes. While active, the app also retries on foreground and every minute. Cached reads expire after 24 hours. Access revocations cannot take effect on a disconnected device immediately. Logout attempts to clear cached reads. Queued changes stay encrypted for the same server and account. Do not use a shared phone for sensitive data.
- Activity shows agent changes. Use the web app to review proposals and administer collections.
- Push is off by default. Enable SET_MOBILE_PUSH=1 on an approved server and configure Expo and APNs credentials privately. Opt in on the phone. Generic notices go through Expo and Apple. Delivery tickets are checked, final delivery receipts are not collected. Disable while connected before switching accounts.

## Device acceptance

Test both appearance modes, keyboard and safe areas, cold and warm share launches, airplane mode, app restart, duplicate retries, a second editor changing the same note, role loss, sign-out and workspace switching. On an explicitly approved test installation verify permission denial and revocation, foreground and background notification delivery, and the absence of page content on the lock screen. A successful prebuild cannot establish any of these outcomes.
