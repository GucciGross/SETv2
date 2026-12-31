# SET Community upgrade checks

**Release held · 31 December 2026.** The reviewed application commit is `c73cf670ebb76c5700bd404bff9ac4e1b143665e`. No local release tag points to it. The [patch notes](PATCH_NOTES.md) cover the change from `75af4d3be2d75408a94aa63942389cd3495d7423`. The SQL files did not change. The version in `/health` still reads `2.2.0-rc.1`.

## Repeat the offline checks

From the checkout root on Linux, run `python3 -B scripts/qa/selfhost-release/test_release.py -v`. The test needs Git, Bash and coreutils.

The [Community packer](../../../deploy/community-vm/pack.sh) runs once in a temporary Git repository. A shell function records five synthetic image tags in place of Docker. The test uses in-memory downloads and an exact pair of fixture bytes for the detached verifier. The tag, 64 KiB limit and recovery records are test inputs. No keys, network, database or running services are involved.

## Qualify the release

1. Resolve the approved tag with `git rev-parse --verify "refs/tags/${tag}^{commit}"` in the release checkout. Require the full application commit above. Record the five qualified Linux amd64 image IDs and the packer's SHA-256 of `SHA256SUMS` independently. Keep the exact six files. A rebuild needs new qualification.
2. Include the tag, commit, checksum link and digest in the GitHub Release draft. For public assets, confirm the host's size limit. For private source, use the existing product domain for downloads, the signed manifest and a public changelog. Keep existing update routes until the replacement passes.
3. Verify the detached signature over the downloaded manifest against the approved trust source. Match the version, tag, commit, platform, download location and hashes to the review record. Compare `sha256sum SHA256SUMS` with the trusted digest before you run `sha256sum -c SHA256SUMS`. Stop on any difference. Use the [kit checks](../../../deploy/community-vm/README.md#receive-the-offline-kit) with this release's `REVISION` and five image IDs. The guide's example pins an older application.
4. Rehearse the [upgrade](../connected/README.md#check-a-release-upgrade) with fictional accounts. For the kit, use the [original Compose options](../../../deploy/community-vm/README.md#backup-update-and-rollback) with `--no-build --pull never`. Preserve the project, configuration and volumes. Require migration `200_note_import_undo.sql`, direct readiness and the same records and access denials after restart.
5. Restore the [verified pre-upgrade snapshot](../../../docs/RECOVERY.md#rehearse-a-restore) with the old images into a separate empty project. Compare the inventory and repeat the direct checks. Only the exact artifacts that pass these checks qualify for promotion.

Fresh installs keep the [direct setup](../../../README.md#quick-start). Relay remains optional. The release still needs an approved tag, qualified images, real signature and download checks, and a successful restore drill for those exact artifacts. The static-site policy gate remains separate and pending.

## Local evidence

All 10 focused tests passed. The earlier application run passed 622 server and 488 web tests. This check did not repeat those suites. The source hash below covers `git archive --format=tar` of the application commit with Git 2.53.0. None of these hashes authorizes a release.

| Local artifact | SHA-256 |
| --- | --- |
| Application `source.tar` (35,584,000 bytes) | `9457409cc735f7b99fedc2162742556dcf2a235eaab3596474b3bbaf28e7e932` |
| Application `deploy/community-vm/compose.yml` | `f57934f04aa4091a767d84c14c8bb6c7709a6e9cd003e1d85187e9fc10c6542c` |
| Draft `PATCH_NOTES.md` | `d4199cb8c4d85fd59176b44e6fed7db3372d6a7de9b5aa48c9034fe430dd141f` |
| Synthetic kit `SHA256SUMS` | `02f82dccc73bf012862029c7f7d5da8142822060f15082fa41fbbc22cd7b9489` |
| Synthetic public `manifest.json` | `51f3e39fe5cce524fd874c8f4b1881ae47f3c414b7c32e2dd8aa93d79a72fdcb` |
