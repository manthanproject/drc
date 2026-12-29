# How DRC is put together

SvelteKit 3 (Svelte 5 runes) on Vercel, Supabase Postgres, Google Drive for media, two Apps Scripts. Import with `#lib/...`; settings are declared in `src/env.ts`; the adapter is set in `vite.config.ts` (there is no `svelte.config.js`).

**Pattern:** rules live in pure files in `src/lib/*.ts` with a test in `tests/`. Database and network code lives in `src/lib/server/`. Anything that changes more than one row is a Postgres function, so it is all-or-nothing and can be undone.

## Screens
| Page | What it does | Rules in |
|---|---|---|
| `/` Home | what needs action today, 48 h board, money status | `dashboard.ts`, `tat.ts` |
| `/scan` | camera or USB scanner, status, reason, today's scans | `scan.ts`, `reason.ts`, `arrived.ts` |
| `/rto/[id]`, `/rto/[id]/claim` | one parcel: history, actions, claim with video and photos | `claims.ts`, `collage.ts`, `barcode.ts` + `awb-check.ts` (is the AWB readable), `video-fix.ts`, `video-rate.ts` |
| `/rtos`, `/returns`, `/stock` | all RTOs, customer returns, Ready Stock | `returns.ts`, `stock.ts` |
| `/claims` | disputes to raise, most urgent first; the claim card with remarks and files | `queue.ts`, `tickets.ts`, `claims.ts`, `claim-files.ts` (do they fit the courier's form) |
| `/tickets` | every courier ticket, its mails, drafts, follow-ups | `ticket-desk.ts`, `ticket-mail.ts`, `followups.ts`, `reply-drafts.ts` |
| `/money`, `/refunds` | passbook upload, credit notes; refund decisions | `money.ts`, `refunds.ts` |
| `/sheet` | Return Orders tab ↔ DRC differences | `sheet-sync.ts` |
| `/fix-video` | repair, mute or shrink a claim video | `mp4-flatten.ts`, `mp4-mute.ts` |

## Tables
| Table | Holds |
|---|---|
| `rtos`, `rto_items`, `rto_media` | parcels (`kind`: rto, customer_return, forward), their items, Drive files |
| `claims`, `credits`, `credit_allocations`, `claim_money` (view) | claims and the money linked to them |
| `ledger`, `ledger_monthly` | every line of the uploaded courier passbook |
| `ticket_mail` | courier mails and ours, one row per mail |
| `mail_drafts` | replies DRC wrote, and their Gmail draft |
| `refunds`, `refund_log` | refund decisions |
| `events` | everything that happened; Undo reads it |
| `settings`, `sheet_sync`, `callbacks` | settings and last sync results; sheet baseline; customer calls |

**Stages:** in_flight, delayed, lost, awaiting_receipt (courier says delivered, not scanned) → scanned → to_call, reship, ready_stock, store_credit, hold, claim → closed. `unknown_parcel` = scanned, no order found.
**Claim status:** draft → raised → waiting, escalated → approved or rejected → closed (credited_full, short_paid_accepted, rejected_final, written_off, withdrawn).

Migrations are in `supabase/migrations`, numbered. The header of each says what it does and why; read that first. A function that changes gets a full new version in a new migration.

## Timers (Supabase cron → `/api/sync/*` with the cron secret; the jobs are not in the migrations)
| Route | Every | Does |
|---|---|---|
| velocity | 15 min | whole RTO bucket + lost parcels, disputes |
| shiprocket | see `select jobname, schedule from cron.job;` | the same for Shiprocket, sweeping orders up to 90 days old |
| reships | 10 min | finds re-shipped orders and suggests them |
| returns | 30 min | customer return pickups |
| ready-stock, sheet | 15 min | the two sheet tabs |

Last results: `settings` keys `*_last_sync`. "Sync failed" in the header reads `velocity_last_sync` only; `/api/health` shows them all.

## Mail: from courier answer to draft
1. The **Mail Relay** (`apps-script/mail-relay/Code.gs`, trigger `relay()` every 10 min) posts new courier mails to `/api/mail/ingest`.
2. `parseMail` finds the ticket number, AWBs, deadline and kind. Order in `kindOf`: ack → closed → needs_reply → per-AWB rows → rejected → approved → in_progress → update.
3. `adoptThreadMail` files a mail with a new ticket number under our ticket when it is in the same Gmail thread (`via_ticket` keeps the new number).
4. The relay then calls `GET /api/mail/drafts`. `planDrafts()` decides per ticket: draft, ask JD, or nothing. The relay creates or removes Gmail drafts and reports back with `POST`.
5. Functions JD can run by hand: `draftsNow()` (drafts now), `setup()` (trigger and permissions), `backfill()` (old mails).

## Media
The phone gets an upload link from `/api/rto/[id]/media-session` (Drive token from the **DRC Uploader** Apps Script) and sends the file straight to Drive. Vercel never carries an upload.

For the courier's form the claim card needs the files back: `/api/rto/[id]/packing?files=1` lists them (DRC's own media rows, plus the packing video from DROPPY-Log) and `/api/file/[id]?s=…&from=…` hands out one piece of 4 MB. `s` is DRC's proof that it listed this file itself (`server/file-sig.ts`), so a login alone opens nothing else in the Drive account. The browser puts the pieces together (`drive-files.ts`), makes the small copy (`video-fix.ts`, size in `copyShape`), looks for the AWB in it (`video-awb.ts`) and uploads it to the claim folder. Drive `properties` on the copy (`drc_small`, `drc_of`, `drc_awb`) say which parcel and which video it belongs to; there is no table for it.

## Tests
| Command | Covers |
|---|---|
| `npm run check` | types |
| `npm test` | all rules; a new test file must be added to the list in `package.json` |
| `bash dev/rig/sql-tests.sh [0032]` | database functions, each on an empty copy |
| `bash dev/rig/start.sh` then `node dev/rig/check.mjs` | the running app with the real relay code and a fake Gmail |
| `python3 dev/rig/shot.py /tickets out.png 1` | phone screenshot (`--pc` for wide) |
