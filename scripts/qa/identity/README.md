# Local identity rehearsal

Use an isolated checkout and a new project. Run `bash scripts/init-env.sh` first. Use two unused ports and Python with Playwright Chromium, OpenSSL, Docker Compose and Node 22. This writes only disposable users, memberships, a temporary certificate and local identities. The test stops short of any external issuer or mail service.

```sh
export SET_DISPOSABLE_TEST=1 SET_TEST_PORT=24720 SET_ISSUER_PORT=24721
stack() {
  docker compose -p "set-training-test-rm${SET_TEST_PORT}" --env-file .env -f scripts/qa/identity/compose.yml "$@"
}
stack build server web
python3 scripts/qa/identity/trial.py
stack stop
```

Set `SET_DESIGN_SCREENSHOTS` to a private directory to capture the sign-in and linking screens. The test checks Compose project paths and both port mappings, serves two local issuers with different signing keys, and verifies TLS discovery from the API. The isolated browser accepts the temporary certificate and blocks requests outside the two loopback origins. The test loses its in-memory database and issuer keys when stopped.
