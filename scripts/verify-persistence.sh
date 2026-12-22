#!/usr/bin/env bash
# Verifies: fresh-DB migrations, data survives API restart, pg_dump/pg_restore round trip.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; source "$ROOT/scripts/env.sh"; cd "$ROOT/apps/api"
PG=/opt/homebrew/opt/postgresql@17/bin; PSQL="$PG/psql -h 127.0.0.1 -p 54329 -U istyles -tA"
DB=istyles_verify; RDB=istyles_verify_restore; PORT=3999
export DATABASE_URL="postgresql://istyles:$PGPASSWORD@127.0.0.1:54329/$DB" PORT HOST=127.0.0.1 JOB_CONCURRENCY=1 JOB_POLL_MS=200
export STORAGE_DIR="$ROOT/.local/verify-storage"
for d in $DB $RDB; do $PSQL -d postgres -c "DROP DATABASE IF EXISTS $d" >/dev/null; done
$PSQL -d postgres -c "CREATE DATABASE $DB" >/dev/null; rm -rf "$STORAGE_DIR"
npx prisma migrate deploy >/dev/null && echo "PASS migrations apply to empty database"
npx tsx prisma/seed.ts --reference-only >/dev/null
pnpm -s build >/dev/null
start() { node dist/src/main.js > "$ROOT/.local/verify-api.log" 2>&1 & echo $! > "$ROOT/.local/verify-api.pid"; for i in $(seq 50); do curl -sf localhost:$PORT/health >/dev/null && return; sleep 0.2; done; echo "API failed to start"; cat "$ROOT/.local/verify-api.log"; exit 1; }
stop() { kill "$(cat "$ROOT/.local/verify-api.pid")"; wait "$(cat "$ROOT/.local/verify-api.pid")" 2>/dev/null || true; }
start
TOKEN=$(curl -sf -X POST localhost:$PORT/v1/auth/register -H 'content-type: application/json' -d '{"email":"scenario-restart@example.test","password":"correct horse battery"}' | node -pe 'JSON.parse(require("fs").readFileSync(0)).token')
node -e "require('sharp')({create:{width:40,height:40,channels:3,background:'#336699'}}).jpeg().toFile('$ROOT/.local/verify.jpg')"
ASSET=$(curl -sf -X POST "localhost:$PORT/v1/assets?kind=GARMENT_ORIGINAL" -H "authorization: Bearer $TOKEN" -F "file=@$ROOT/.local/verify.jpg" | node -pe 'JSON.parse(require("fs").readFileSync(0)).id')
JOB=$(curl -sf -X POST localhost:$PORT/v1/wardrobe/items -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' -d "{\"assetId\":\"$ASSET\",\"name\":\"Restart shirt\"}" | node -pe 'JSON.parse(require("fs").readFileSync(0)).jobId')
for i in $(seq 50); do S=$(curl -sf localhost:$PORT/v1/jobs/$JOB -H "authorization: Bearer $TOKEN" | node -pe 'JSON.parse(require("fs").readFileSync(0)).status'); [ "$S" = SUCCEEDED ] && break; sleep 0.2; done
[ "$S" = SUCCEEDED ] && echo "PASS background worker processed garment in running server"
H1=$(curl -sf localhost:$PORT/v1/assets/$ASSET/content -H "authorization: Bearer $TOKEN" | shasum -a 256 | cut -c1-64)
stop; start
H2=$(curl -sf localhost:$PORT/v1/assets/$ASSET/content -H "authorization: Bearer $TOKEN" | shasum -a 256 | cut -c1-64)
N=$(curl -sf localhost:$PORT/v1/wardrobe/items -H "authorization: Bearer $TOKEN" | node -pe 'JSON.parse(require("fs").readFileSync(0)).length')
[ "$H1" = "$H2" ] && [ "$N" = 1 ] && echo "PASS session, item and encrypted image survive API restart"
stop
F=$(bash "$ROOT/scripts/db.sh" backup $DB)
$PSQL -d postgres -c "CREATE DATABASE $RDB" >/dev/null
$PG/pg_restore -h 127.0.0.1 -p 54329 -U istyles -d $RDB "$F"
Q='SELECT (SELECT count(*) FROM "User")||'"'"','"'"'||(SELECT count(*) FROM "Asset")||'"'"','"'"'||(SELECT count(*) FROM "WardrobeItem")||'"'"','"'"'||(SELECT count(*) FROM "AiJob")'
A=$($PSQL -d $DB -c "$Q"); B=$($PSQL -d $RDB -c "$Q")
[ "$A" = "$B" ] && echo "PASS backup restored with identical row counts ($A)"
export DATABASE_URL="postgresql://istyles:$PGPASSWORD@127.0.0.1:54329/$RDB"; start
H3=$(curl -sf localhost:$PORT/v1/assets/$ASSET/content -H "authorization: Bearer $TOKEN" | shasum -a 256 | cut -c1-64)
[ "$H3" = "$H1" ] && echo "PASS API on restored DB serves the same decrypted image"
stop
for d in $DB $RDB; do $PSQL -d postgres -c "DROP DATABASE $d" >/dev/null; done; rm -rf "$STORAGE_DIR" "$F" "$ROOT/.local/verify.jpg"
