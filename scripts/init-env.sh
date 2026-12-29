#!/usr/bin/env bash
# Write safe defaults for a fresh SET install, without starting services.
set -euo pipefail
cd "$(dirname "$0")/.."
if [ -e .env ] || [ -L .env ]; then
  echo 'Keeping existing .env. To change it, edit it explicitly.'
  exit 0
fi

port="${SET_PORT:-8080}"
tls_port="${SET_TLS_PORT:-8443}"
profiles="${COMPOSE_PROFILES:-}"
if ! [[ "$port" =~ ^[1-9][0-9]{0,4}$ ]] || (( port > 65535 )); then
  echo 'SET_PORT must be an integer from 1 to 65535.' >&2
  exit 2
fi
if ! [[ "$tls_port" =~ ^[1-9][0-9]{0,4}$ ]] || (( tls_port > 65535 || tls_port == port )); then
  echo 'Choose a distinct SET_TLS_PORT from 1 to 65535. Compose reserves it even with TLS off.' >&2
  exit 2
fi
if ! [[ "$profiles" =~ ^(research|channels|ollama)(,(research|channels|ollama))*$|^$ ]]; then
  echo 'COMPOSE_PROFILES must be a comma-separated list of research, channels, or ollama.' >&2
  exit 2
fi

# Hex is safe in both a Compose dotenv file and the database connection URL.
random_hex() { od -An -v -tx1 -N "$1" /dev/urandom | tr -d '[:space:]'; }
pg_password="$(random_hex 24)"
jwt_secret="$(random_hex 32)"
[ "${#pg_password}" -eq 48 ] && [ "${#jwt_secret}" -eq 64 ] || { echo 'Could not generate SET secrets.' >&2; exit 1; }

umask 077
set -o noclobber
cat > .env <<VALUES
# Fresh SET install. See .env.example for optional configuration.
SET_BIND_IP=127.0.0.1
SET_PORT=$port
SET_TLS_PORT=$tls_port
POSTGRES_PASSWORD=$pg_password
JWT_SECRET=$jwt_secret
COMPOSE_PROFILES=$profiles
TELEMETRY_ENABLED=0
# After creating your first account locally, uncomment the next line and run docker compose up -d.
# REGISTRATION_OPEN=0
VALUES
echo 'Created .env with fresh secrets and a loopback-only bind.'
