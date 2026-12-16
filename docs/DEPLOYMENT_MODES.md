# Deployment modes

A self-hosted installation may run on a laptop, a private server, or a public VPS.
The Compose configuration selects the edition and exposure. Provider authorization
rules apply independently of those settings.

| Installation | Compose files | Edition | Exposure | Personal Codex |
|---|---|---|---|---|
| Trusted local/private | base | self-hosted | private | enabled by default |
| Public self-hosted | base + hosted | self-hosted | public | explicitly enabled by the overlay, see below |
| Paid SET Cloud | base + cloud | cloud | public | denied server-side |

## Personal sign-in on hosted services

[OpenAI's Codex app-server guidance](https://learn.chatgpt.com/docs/app-server#auth-endpoints)
excludes commercial and hosted services from this authentication method. The
`self-hosted` edition flag alone cannot establish eligibility. For a service
using the public overlay, turn off personal Codex authentication and voice.
The public overlay sets sign-in to `1` directly, so an entry in `.env` alone
cannot disable it. Save this override as `compose.no-personal-codex.yml` in
your deployment directory and include it last in every Compose invocation.

```yaml
services:
  server:
    environment:
      SET_CODEX_OAUTH_ENABLED: "0"
      SET_CODEX_VOICE_ENABLED: "0"
```

The managed cloud overlay already disables both. For local installations, see
[Personal Codex](CODEX_SELF_HOSTED.md).

## Existing public self-hosted installation

Keep the same Compose project name and volumes to preserve existing accounts and data.
Replace `set.example.org` with your domain. Set `APP_URL=https://set.example.org`,
`WEB_ORIGIN=https://set.example.org`, a unique
random `JWT_SECRET` (32+ characters), and the **existing** database password (16+
characters). If the existing database password is weak, rotate it in Postgres and
then update the configuration. Editing the Compose variable alone leaves the
existing password in place. Rotating `JWT_SECRET` signs out existing sessions.

`REGISTRATION_OPEN=0` closes public registration. Set it to `1` only when ready to
accept users. Configure ForwardEmail or SMTP for delivery and validate
reset and invitation emails before launch. SSO remains optional.

Set `SET_TRUST_PROXY` to the actual trusted reverse-proxy addresses/CIDRs only.
Do not use `true` or a catch-all range. Configure the outer proxy to sanitize
forwarded headers and keep the API port off the public interface. The default
(empty) trusts no proxy. Configure it before evaluating per-client login limits.

Build from the reviewed checkout using your existing Compose project. This
example includes the override described above.

```sh
export SET_BUILD_REVISION="$(git rev-parse HEAD)"
docker compose -f docker-compose.yml -f docker-compose.hosted.yml -f compose.no-personal-codex.yml up -d --build
node scripts/ops/check-deployment.mjs https://set.example.org
```

The output must identify `edition: self-hosted`, `exposure: public`, and the expected
server revision. Separately check that personal sign-in is unavailable and that
workspace providers, authentication and the frontend work as expected.

## Managed cloud

Follow the [Cloud launch checklist](CLOUD_LAUNCH.md) before starting a paid installation.
Each Cloud workspace needs coverage through Team or a Multi-workspace plan. Both Community
configurations remain free and omit Stripe credentials. Use a separate database
for Cloud. Switching an existing installation to Cloud would lock its workspaces.

The Cloud overlay builds the runtime without the Codex CLI, disables personal
subscription sign-in and clears shared model credentials. Add `--profile cloud`
only for the [optional managed AI gateway](GATEWAY_OPERATIONS.md). Its credit
balance is independent of the workspace subscription.

Public startup fails closed for missing/weak secrets, wildcard/mismatched origins,
non-HTTPS canonical URLs and demo seeding. `NODE_ENV=production` alone does not
change the edition or prevent the trusted local Docker quick start.

Run the security, billing, browser, restore and ingress checks before launch.
