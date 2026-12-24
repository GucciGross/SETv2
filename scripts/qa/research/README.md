# Research interruption rehearsal

Use a fresh disposable checkout with a private `.env` from `bash scripts/init-env.sh`, Docker Compose and Python with Playwright Chromium installed. Use an unused loopback port and project name. This test writes synthetic accounts and stops processes. Never use an existing installation or project. The database lives in memory and stopping it removes the test data.

```sh
export SET_DISPOSABLE_TEST=1 SET_TEST_PORT=24698
stack() {
  docker compose -p "set-training-test-rm${SET_TEST_PORT}" --env-file .env -f scripts/qa/research/compose.yml "$@"
}
stack up -d --build web research
curl --retry 30 --retry-all-errors -fsS "http://127.0.0.1:$SET_TEST_PORT/api/ready"
python3 scripts/qa/research/trial.py
python3 scripts/qa/research/evidence.py
stack stop
```

The driver verifies project paths and the loopback port before writing and before killing the indexing process. The fixture replaces the model and search loop with deterministic local responses. It uses the Python claim and checkpoints, real PostgreSQL, the TypeScript publisher and the browser UI. It delays the second embedding, cancels or terminates the API, then compares events and persisted artifacts after retries. No external provider is needed. Set `SET_DESIGN_SCREENSHOTS` to a private directory for browser captures.

The restart test explicitly requests a shared workspace notebook. The evidence test starts privately. Its labeled corpus has two documents, four cited passages, two absent references and six claim labels. It checks a page, a timestamp, a blocked destination, a changed source, an explicit restricted save, the same limits through MCP, and denial after grant removal. The fixture uses reserved example URLs. Run `python -m unittest` in the worker environment for the independent fetch-policy tests.
