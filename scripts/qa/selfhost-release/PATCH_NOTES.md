## Changes since `75af4d3be2d75408a94aa63942389cd3495d7423`

- New imports warn when a link points to a skipped note. SET keeps the original link even if another folder contains the same filename.
- Markdown exports preserve encoded heading links. Changing a matching-name choice shows a preview before the import starts.
- Account creation shows the server address. Remote access now explains which devices lose access when you revoke a device or disconnect a workspace.

These fixes leave previous imports unchanged. Compare older links with the original files. This patch adds no SQL migrations.

## Upgrade

Verify the manifest signature, tag, source commit and checksums before you load the kit.
Keep the old images and private configuration. Stop writers and verify an encrypted backup. Rehearse recovery before you update.
Update the server and web app together with the same Compose project, volumes and overrides. Use the verified images without a rebuild.
Check `/api/ready`, direct sign-in, a note link, an attachment and learner access. Repeat after restart. Check Relay last if you use it.

## Rollback

Keep the failed installation offline. Restore the pre-upgrade backup with the previous images in a separate, empty project.
Never start older images on upgraded volumes. Verify the restored records and reconcile later writes before you reopen access.
