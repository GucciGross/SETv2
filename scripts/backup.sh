#!/usr/bin/env bash
# SET backup: Postgres dump + uploaded files. Run from the repo root or on the host:
#   ./scripts/backup.sh [output-dir]
set -euo pipefail
OUT="${1:-set-backup-$(date +%Y%m%d-%H%M%S)}"
echo 'This legacy export is unencrypted. Stop writers and back up remote objects separately. See docs/RECOVERY.md.' >&2
umask 077
mkdir -p "$OUT"
if [[ -e "$OUT/data" || -e "$OUT/db.sql.gz" ]]; then
  echo 'Choose a new backup directory.' >&2
  exit 1
fi
docker compose exec -T db pg_dump -U set set | gzip > "$OUT/db.sql.gz"
docker compose cp server:/app/data "$OUT/data"
test -d "$OUT/data"
echo "Backup written to $OUT (db.sql.gz + data/)"
echo "Restore: gunzip -c db.sql.gz | docker compose exec -T db psql -U set set   and copy data/ back."
