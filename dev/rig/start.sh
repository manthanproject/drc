#!/usr/bin/env bash
# DRC on this machine with a real Postgres and nothing live: no Supabase, Velocity, Shiprocket, Google or Gmail.
#   bash dev/rig/start.sh        → http://127.0.0.1:5173, login password: pw
#   node dev/rig/check.mjs       → drafts, relay and ticket checks (needs start.sh first)
#   python3 dev/rig/shot.py /tickets out.png [n]   → phone screenshot, nth ticket opened
#   bash dev/rig/start.sh stop
# Needs: postgresql 16, node, curl. Every order in seed.sql is made up.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"; RIG="$ROOT/dev/rig"; WORK="${DRC_RIG_DIR:-/tmp/drc-rig}"; mkdir -p "$WORK"
stop() { for f in "$WORK"/*.pid; do [ -f "$f" ] && kill "$(cat "$f")" 2>/dev/null || true; rm -f "$f"; done; pkill -f "vite dev --port 5173" 2>/dev/null || true; }
stop; [ "${1:-}" = stop ] && { echo stopped; exit 0; }
command -v psql >/dev/null || { echo "Postgres is missing: apt-get install -y postgresql"; exit 1; }
service postgresql start >/dev/null 2>&1 || true
for _ in $(seq 20); do su postgres -c "psql -qc 'select 1'" >/dev/null 2>&1 && break; sleep 0.5; done
su postgres -c "psql -q -c \"alter role postgres password 'pg'\"" 
export PGPASSWORD=pg PGOPTIONS='-c client_min_messages=warning'; P="psql -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres"
$P -d postgres -c 'drop database if exists drc_t with (force)' -c 'create database drc_t'
$P -d drc_t -f "$RIG/pre.sql" >/dev/null
for f in "$ROOT"/supabase/migrations/*.sql; do $P -d drc_t -f "$f" >/dev/null || { echo "migration failed: $f"; exit 1; }; done
$P -d drc_t -c 'grant usage on schema public to service_role; grant all on all tables in schema public to service_role; grant all on all sequences in schema public to service_role; grant execute on all functions in schema public to service_role;'
$P -d drc_t -f "$RIG/seed.sql" >/dev/null
if [ ! -x "$WORK/postgrest" ]; then
  curl -fsSL -o "$WORK/pgrst.tar.xz" https://github.com/PostgREST/postgrest/releases/download/v12.2.3/postgrest-v12.2.3-linux-static-x64.tar.xz
  tar -C "$WORK" -xf "$WORK/pgrst.tar.xz"
fi
printf 'db-uri = "postgres://postgres:pg@127.0.0.1:5432/drc_t"\ndb-schemas = "public"\ndb-anon-role = "service_role"\nserver-port = 3001\ndb-max-rows = 5000\n' > "$WORK/pgrst.conf"
nohup "$WORK/postgrest" "$WORK/pgrst.conf" > "$WORK/pgrst.log" 2>&1 & echo $! > "$WORK/pgrst.pid"
# made-up Drive files and DROPPY-Log rows for the claim files (dev/fake-google.mjs)
export FAKE_DRIVE_DIR="$WORK/drive" FAKE_DROPPY="$WORK/droppy.json"; rm -rf "$FAKE_DRIVE_DIR"; mkdir -p "$FAKE_DRIVE_DIR"; node "$RIG/files.mjs"
nohup node "$RIG/servers.mjs" > "$WORK/servers.log" 2>&1 & echo $! > "$WORK/servers.pid"
cd "$ROOT"; [ -d node_modules ] || npm ci
APP_PASSWORD=pw DRC_MAIL_TOKEN=tok SUPABASE_URL=http://127.0.0.1:3000 SUPABASE_SECRET_KEY=x CRON_SECRET=c NODE_OPTIONS="--import ./dev/fake-google.mjs" \
  DRC_UPLOADER_URL=https://script.google.com/fake DRC_UPLOADER_TOKEN=x nohup npx vite dev --port 5173 --host 127.0.0.1 > "$WORK/vite.log" 2>&1 & echo $! > "$WORK/vite.pid"
node -e "process.stdout.write(require('crypto').createHmac('sha256','pw').update('drc-session-v1').digest('base64url'))" > "$WORK/cookie.txt"
for _ in $(seq 60); do [ "$(curl -s -o /dev/null -w '%{http_code}' -H 'x-drc-mail-token: tok' http://127.0.0.1:5173/api/mail/drafts || true)" = 200 ] && { echo "DRC is up: http://127.0.0.1:5173 (password pw)"; exit 0; }; sleep 1; done
echo "DRC did not start, see $WORK/vite.log"; exit 1
