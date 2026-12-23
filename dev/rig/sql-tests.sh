#!/usr/bin/env bash
# Runs tests/sql/*_test.sql, each on its own empty copy of the schema (all migrations, no seed rows).
# Works without start.sh. One test only: bash dev/rig/sql-tests.sh 0032
set -uo pipefail
RIG="$(cd "$(dirname "$0")" && pwd)"; ROOT="$RIG/../.."
service postgresql start >/dev/null 2>&1 || true
for _ in $(seq 20); do su postgres -c "psql -qc 'select 1'" >/dev/null 2>&1 && break; sleep 0.5; done
su postgres -c "psql -q -c \"alter role postgres password 'pg'\"" || exit 1
export PGPASSWORD=pg PGOPTIONS='-c client_min_messages=warning'; P="psql -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres"
$P -d postgres -c 'drop database if exists drc_tpl with (force)' -c 'create database drc_tpl' && $P -d drc_tpl -f "$RIG/pre.sql" >/dev/null || exit 1
for f in "$ROOT"/supabase/migrations/*.sql; do $P -d drc_tpl -f "$f" >/dev/null || { echo "migration failed: $f"; exit 1; }; done
bad=0
for f in "$ROOT"/tests/sql/${1:-}*_test.sql; do
  $P -d postgres -c 'drop database if exists drc_one with (force)' -c 'create database drc_one template drc_tpl' || exit 1
  if out=$(cd "$ROOT/tests/sql" && $P -d drc_one -f "$f" 2>&1); then echo "ok   $(basename "$f")"
  else bad=$((bad + 1)); echo "FAIL $(basename "$f")"; echo "$out" | grep -E 'FAIL|ERROR' | head -2; fi
done
$P -d postgres -c 'drop database if exists drc_one with (force)' -c 'drop database if exists drc_tpl with (force)'
[ $bad = 0 ] && echo "SQL OK" || { echo "$bad failed"; exit 1; }
