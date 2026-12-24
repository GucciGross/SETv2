#!/usr/bin/env bash
# Run in a separate fresh checkout for each edition.
set -euo pipefail
cd "$(dirname "$0")/../.."
edition=${1:-}
if [[ ${SET_DISPOSABLE_TEST:-} != 1 || -e .env || -L .env || ! $edition =~ ^(community|cloud)$ ]]; then
  echo 'Use SET_DISPOSABLE_TEST=1 in a fresh checkout and specify community or cloud.' >&2
  exit 2
fi
if [[ ${2:-} != --isolated ]]; then
  exec env -i PATH="$PATH" HOME="$HOME" SET_DISPOSABLE_TEST=1 bash scripts/ops/signup-smoke.sh "$edition" --isolated
fi
export SET_PORT=24689 SET_TLS_PORT=24690 SET_TLS=1
export SET_TEST_PROJECT="set-training-test-signup-$(openssl rand -hex 6)"
export SET_BUILD_REVISION="$(git rev-parse HEAD)"
echo "$SET_BUILD_REVISION"
layers=(-f docker-compose.yml)
if [[ $edition == cloud ]]; then
  export SET_PORT=24687 SET_TLS_PORT=24688
  export STRIPE_SECRET_KEY="sk_test_fixture$(openssl rand -hex 24)"
  export STRIPE_WEBHOOK_SECRET="whsec_$(openssl rand -hex 32)"
  layers+=(-f docker-compose.cloud.yml -f server/test/cloud-compose.yml)
fi
export SET_TEST_PORT="$SET_TLS_PORT" APP_URL="https://127.0.0.1:$SET_TLS_PORT"
export WEB_ORIGIN="$APP_URL"
bash scripts/init-env.sh
compose=(docker compose -p "$SET_TEST_PROJECT" "${layers[@]}" -f server/test/signup-compose.yml)
trap '"${compose[@]}" stop' EXIT
"${compose[@]}" create --build
if [[ $edition == cloud ]]; then
  "${compose[@]}" cp server/test/fixtures/cloud-preload.mjs server:/app/cloud-preload.mjs
fi
"${compose[@]}" cp server/test/fixtures/signup-mail.mjs server:/app/signup-mail.mjs
"${compose[@]}" up -d --no-build --no-recreate
curl -kfsS --retry-all-errors --retry 8 --retry-max-time 90 "$APP_URL/api/ready"
python3 web/scripts/signup-recovery-smoke.py
