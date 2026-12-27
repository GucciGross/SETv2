# Shared knowledge tests

Use only a fresh disposable loopback stack from the [contributor guide](../../../AGENTS.md). These tests create fictional accounts, synthetic files and local OAuth clients. Never point them at an existing installation, even through a tunnel. Use an unused port and the same local origin for `APP_URL` and `WEB_ORIGIN` when starting the test stack. Install Playwright for Python and Chromium on the test host.

```sh
export SET_DISPOSABLE_TEST=1 SET_TEST_PORT=24694
curl -fsS "http://127.0.0.1:$SET_TEST_PORT/api/ready"
python3 -B scripts/qa/knowledge/workspace.py
python3 -B scripts/qa/knowledge/history.py
python3 -B scripts/qa/knowledge/merges.py
```

To keep screenshots, point `SET_DESIGN_SCREENSHOTS` at a private directory outside the checkout. The browser fixture blocks off-origin requests and exercises only the local synthetic users. Run the server tests as well for transaction failure, deletion and retention coverage.
