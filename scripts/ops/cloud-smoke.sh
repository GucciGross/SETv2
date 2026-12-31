#!/usr/bin/env bash
# Disposable Linux checkout only. Never attach the preload to a running server.
set -euo pipefail
cd "$(dirname "$0")/../.."
if [[ ${SET_DISPOSABLE_TEST:-} != 1 || -e .env || -L .env ]]; then
  echo 'Use SET_DISPOSABLE_TEST=1 in a fresh checkout without .env.' >&2
  exit 2
fi
# Start with a clean environment even when a developer has CLI credentials.
if [[ ${1:-} != --isolated ]]; then
  exec env -i PATH="$PATH" HOME="$HOME" SET_DISPOSABLE_TEST=1 bash scripts/ops/cloud-smoke.sh --isolated
fi

git rev-parse HEAD
export SET_PORT=18311 SET_TLS_PORT=19311 SET_TLS=1 SET_TEST_PORT=19311
export APP_URL=https://127.0.0.1:19311 WEB_ORIGIN=https://127.0.0.1:19311
export SET_BUILD_REVISION="$(git rev-parse HEAD)"
bash scripts/init-env.sh
export STRIPE_SECRET_KEY="sk_test_fixture$(openssl rand -hex 24)"
export STRIPE_WEBHOOK_SECRET="whsec_$(openssl rand -hex 32)"
project="set-training-test-cloud-$(openssl rand -hex 6)"
compose=(docker compose -p "$project" -f docker-compose.yml -f docker-compose.cloud.yml -f server/test/cloud-compose.yml)
trap '"${compose[@]}" stop' EXIT
"${compose[@]}" create --build
"${compose[@]}" cp server/test/fixtures/cloud-preload.mjs server:/app/cloud-preload.mjs
"${compose[@]}" cp server/cloud-smoke.mjs server:/app/cloud-smoke.mjs
"${compose[@]}" start
curl -kfsS --retry-all-errors --retry 8 --retry-max-time 90 "$APP_URL/api/ready"
curl -kfsS "$APP_URL/lookout-small.svg" -o /dev/null
"${compose[@]}" exec -T intelligence-local python -c 'import urllib.request; urllib.request.urlopen("http://127.0.0.1:8080/v1/models", timeout=5)'
# The disposable preload supplies all price, webhook and portal responses.
"${compose[@]}" exec -T server node --import=/app/cloud-preload.mjs dist/billing/preflight.js --stripe
"${compose[@]}" exec -T server node cloud-smoke.mjs
SET_CLOUD_FIXTURE="$("${compose[@]}" exec -T server cat /tmp/cloud-browser.json)" python3 web/scripts/cloud-smoke.py
