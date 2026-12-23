# Test rig

DRC on one machine with a real Postgres. Nothing live is touched: no Supabase, courier, Google or Gmail. Linux or a Claude workspace, not JD's Windows PC.

1. `npm ci`
2. `bash dev/rig/start.sh` → http://127.0.0.1:5173, password `pw`. Every start is a fresh database.
3. `node dev/rig/check.mjs` → must end with `RIG OK`. It changes data, so run `start.sh` again before the next check.
4. `bash dev/rig/sql-tests.sh` → must end with `SQL OK`.
5. `bash dev/rig/start.sh stop`

| File | What |
|---|---|
| `seed.sql` | seven made-up orders, one per courier situation. New situation: add an order here and a line in `check.mjs` |
| `servers.mjs` | stands in for Supabase's address and for Drive uploads (`http://127.0.0.1:54321/__uploads` lists them) |
| `check.mjs` | runs the real `apps-script/mail-relay/Code.gs` with Gmail faked |
| `shot.py` | screenshots (needs Python playwright and Chrome) |

Needs `apt-get install -y postgresql` once. Logs are in `/tmp/drc-rig`.
