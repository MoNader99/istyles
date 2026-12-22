#!/usr/bin/env bash
# Isolated I Styles Postgres (never touches other Postgres services).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; PG=/opt/homebrew/opt/postgresql@17/bin; DATA="$ROOT/.local/pgdata"
case "${1:-status}" in
  start) $PG/pg_ctl -D "$DATA" -l "$ROOT/.local/pg.log" status >/dev/null 2>&1 || $PG/pg_ctl -D "$DATA" -l "$ROOT/.local/pg.log" -w start ;;
  stop) $PG/pg_ctl -D "$DATA" -m fast stop ;;
  status) $PG/pg_ctl -D "$DATA" status ;;
  backup) mkdir -p "$ROOT/.local/backups"; f="$ROOT/.local/backups/istyles-$(date +%Y%m%d-%H%M%S).dump"; PGPASSWORD="${PGPASSWORD:?}" $PG/pg_dump -h 127.0.0.1 -p 54329 -U istyles -Fc -d "${2:-istyles}" -f "$f"; echo "$f" ;;
  restore) PGPASSWORD="${PGPASSWORD:?}" $PG/pg_restore -h 127.0.0.1 -p 54329 -U istyles --clean --if-exists -d "${3:-istyles}" "${2:?dump file}" ;;
  *) echo "usage: db.sh start|stop|status|backup [db]|restore <file> [db]"; exit 1 ;;
esac
