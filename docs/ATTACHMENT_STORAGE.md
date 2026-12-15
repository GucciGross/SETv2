# Private attachment storage

SET keeps existing installations on the filesystem. Operators can direct **new workspace file uploads**, including images from pages, Canvas, workspace ZIP imports and generic dataset files, to a private, S3-compatible bucket. A workspace can use a customer bucket while other workspaces use the managed default.

This changes the bytes behind `/api/files/:id`. PostgreSQL still holds names, MIME types, sizes, object keys, checksums, membership, page content, extracted text, embeddings, canvas and learning records. Local files uploaded before activation stay in place. Captures, 3D models, H5P content, notebook-specific storage, backups and other data under `DATA_DIR` have separate lifecycles. This is not a full customer data plane.

## Connect a bucket

1. Provision a dedicated private bucket. Block public ACLs and public bucket access. Enable encryption and set cost alerts. Grant the SET service read, write and delete access to objects under `set/v1/<lowercase-workspace-uuid>/files/*` only. Use separate restricted credentials for each customer bucket. SET does not need to list buckets or manage bucket policy.
2. Create a restricted JSON secret outside the checkout. Only the server operator sets endpoints and credentials. Do not put credentials in source, a browser, or the Compose YAML. Mount the file read-only from a secret manager where available. Use one of the following shapes, replacing illustrative values privately.

```json
{
  "default": "local",
  "spaces": {
    "10000000-0000-4000-8000-000000000001": {
      "endpoint": "https://s3.us-east-1.amazonaws.com",
      "bucket": "example-private-assets",
      "region": "us-east-1",
      "accessKeyId": "<restricted id>",
      "secretAccessKey": "<restricted secret>",
      "quotaBytes": 1073741824,
      "direct": false
    }
  }
}
```

For operator-managed storage, replace `"local"` with a connection object. Omit `spaces` if all workspaces use that default. This example shows the [R2 S3 endpoint and region](https://developers.cloudflare.com/r2/api/s3/api/).

```json
{
  "default": {
    "endpoint": "https://ACCOUNT_ID.r2.cloudflarestorage.com",
    "region": "auto",
    "bucket": "example-managed-assets",
    "accessKeyId": "<restricted id>",
    "secretAccessKey": "<restricted secret>",
    "quotaBytes": 1073741824
  }
}
```

3. Use the bucket's correct regional HTTPS origin without a path. SET uses path-style object addressing and refuses redirects. Plain HTTP works only for literal loopback IPs. Use a private TLS endpoint reachable from the API for a private deployment.
4. Apply migration 111 through normal startup. Set `SET_ATTACHMENT_SECRET_PATH` to the absolute secret path on the host. Add `-f docker-compose.storage.yml` after your existing Compose files on all commands, preserving the project name, other options and volumes. The overlay supplies `SET_ATTACHMENT_STORAGE_FILE` to the server only. Outside Compose, set that variable to the mounted file. An unreadable or malformed file aborts startup.
5. Restart the API and check capabilities as a workspace editor. Upload a synthetic image, open it, verify the expected object prefix, and test denied access from another workspace. Repeat after credential rotation. Capabilities describe configuration, not connectivity. Test the provider's actual write, read and cleanup permissions before onboarding.

A workspace's first S3 reservation binds it to the destination origin and bucket in PostgreSQL. Credentials can rotate without changing the binding. Removing the override or changing destination blocks writes instead of rerouting files, even after a failed provider write. Restore the matching configuration and restart the API. To revoke access, revoke provider credentials and disable the corresponding configuration. Already issued upload URLs can remain usable until they expire. No automatic provider migration is available.

## Upload protocol

Use the existing authenticated multipart `POST /api/spaces/:spaceId/files` in either mode. Existing file URLs keep the same authorization, share checks, private cache and safe display policies. The server checks size and SHA-256 before serving object data. Modified objects return 502, missing objects can return 404, and unavailable storage returns 503. Reads share a 250 MiB in-process buffer budget and can return 503 when busy. Downloads still pass through SET so authorization can be revoked.

For direct uploads, enable `direct: true` only after testing provider support for signed content length, [conditional PUTs and SHA-256](https://docs.aws.amazon.com/AmazonS3/latest/API/API_PutObject.html), and checksum-enabled HEAD. Allow CORS PUT from the exact SET origin for `if-none-match`, `x-amz-checksum-sha256` and `content-type`. The browser must resolve the same storage origin. Keep direct uploads off if these checks fail. The SET client selects direct upload for a single attachment from 5 through 100 MiB when Web Crypto is available.

Editors and owners can use these routes under `/api/spaces/:spaceId/files`:

| Request | Contract |
| --- | --- |
| `GET /storage` | Returns `provider`, `direct` and `quotaBytes`. |
| `POST /uploads` | Send `name`, optional `mime`, byte `size` (1 through 104857600), and lowercase hexadecimal `sha256`. Returns `id`, signed `url`, required `headers` and `expiresIn` (300 seconds). Keep this capability out of logs. |
| `PUT` to returned URL | Send exactly the original bytes and supplied headers, with the correct content length. Omit SET credentials, cookies, redirects and referrer. An existing key cannot be overwritten. |
| `POST /uploads/:id/complete` | Send `{}` as the same uploader within 30 minutes. SET checks editor access again and verifies provider length and checksum before returning `{files: [...]}`. Retry the same completion if the PUT or completion response was lost. |

Pending uploads remain hidden. Quotas are per workspace and include earlier local files and pending reservations. Exceeding a quota returns 413. Each new reservation counts separately. Provision independent provider limits on cost, retained versions and bandwidth. This release supports single PUT, without resumable multipart or direct downloads.

## Maintenance and verification

- Run `node dist/files/clean-uploads.js` inside the built server environment to delete up to 100 pending uploads expired for more than one hour. Schedule it with the same database and secret mount. Failed deletions retain their reservations for retry. Review workspace deletion, provider version retention and orphan reconciliation separately. SET does not delete published objects on workspace removal.
- Pause writes and back up the bucket, secret configuration, PostgreSQL and local volume together. The ordinary database and volume backup **does not include the bucket**. Test restoration on an isolated copy, preserving workspace IDs, keys and destination bindings. Do not downgrade a writer to a pre-111 build after activating remote storage.
- In a fresh development checkout with Node 22, installed server dependencies and local Docker Compose, run `cd server && SET_DISPOSABLE_TEST=1 node --import tsx storage-smoke.mjs`. The test starts and stops its own pinned loopback PostgreSQL and RustFS project using disposable memory-backed volumes. It exercises an upgrade from schema 109, actual HTTP reads and writes, tenant boundaries, direct upload checks, retries, outage recovery, quota races, cleanup and external changes. AWS S3, R2 and MinIO require separate provider tests.
