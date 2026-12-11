#!/usr/bin/env bash
# SET interactive installer — pick what runs on your system.
#   bash scripts/install.sh                (interactive, from a clone)
#   ./install.sh --profile research --port 8080   (non-interactive)
set -euo pipefail

cd "$(dirname "$0")/.."
BOLD=$'\033[1m'; DIM=$'\033[2m'; GREEN=$'\033[32m'; CYAN=$'\033[36m'; RESET=$'\033[0m'
say() { echo "${CYAN}▸${RESET} $*"; }

flag_profile=""; flag_port=""
while [ $# -gt 0 ]; do
  case "$1" in
    --profile|--port) [ "$#" -ge 2 ] || { echo "$1 requires a value" >&2; exit 2; };;
  esac
  case "$1" in
    --profile) flag_profile="$2"; shift 2 ;;
    --port) flag_port="$2"; shift 2 ;;
    *) echo "unknown arg: $1 (use --profile <name> --port <n>)"; exit 2 ;;
  esac
done

say "checking prerequisites"
command -v docker >/dev/null || { echo "docker is required — https://docs.docker.com/get-docker/"; exit 1; }
docker compose version >/dev/null 2>&1 || { echo "docker compose v2 is required"; exit 1; }
docker info >/dev/null 2>&1 || { echo "docker daemon isn't running"; exit 1; }
echo "  docker + compose ${GREEN}ok${RESET}"

# ---- interactive answers (skipped when flags given) ----------------------
ask() { # ask <prompt> <default>
  if [ -n "$2" ] && [ -t 0 ]; then
    read -r -p "$1 [$2]: " v && echo "${v:-$2}"
  else echo "$2"; fi
}
askyn() {
  local v
  if [ -n "$flag_profile" ]; then
    [[ ",$flag_profile," == *",$2,"* ]]
  elif [ -t 0 ]; then
    read -r -p "$1 (y/n) [n]: " v && [[ "$v" == [Yy]* ]]
  else
    return 1
  fi
}

if [ "${FORCE_ENV:-0}" = "1" ]; then
  echo 'The installer does not overwrite .env. Rotate database credentials separately before changing them there.' >&2
  exit 2
fi
if [ -n "$flag_profile" ] && ! [[ "$flag_profile" =~ ^(research|channels|ollama)(,(research|channels|ollama))*$ ]]; then
  echo 'Use --profile followed by research, channels, or ollama (comma-separated for multiple profiles).' >&2
  exit 2
fi
PORT="${flag_port:-$(ask 'SET port' 8080)}"
PROFILE_ARGS=()
PROFILES=()
for profile in research channels ollama; do
  if askyn "Enable optional $profile service?" "$profile"; then
    PROFILE_ARGS+=(--profile "$profile")
    PROFILES+=("$profile")
  fi
done
profiles="$(IFS=,; echo "${PROFILES[*]}")"
SET_PORT="$PORT" COMPOSE_PROFILES="$profiles" bash scripts/init-env.sh

say "building + starting (first build takes a few minutes)"
docker compose "${PROFILE_ARGS[@]}" up -d --build
say "${BOLD}SET containers started${RESET}"
docker compose ps
echo "Use the published port above. Existing installs retain their .env settings."
echo "After creating the first account, set REGISTRATION_OPEN=0 and run docker compose up -d."
