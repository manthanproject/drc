# DRC: rules for every Claude chat

DRC (Dropy Return Central) is JD's RTO and courier-claims tool: scan returns in, raise claims with proof, follow every courier ticket and email, chase the money until it lands.

**The repo is the memory.** Chats get summarised and lost; files don't. Anything the next chat needs goes in a file.

| Memory | Holds | Who can read it |
|---|---|---|
| This repo: `CLAUDE.md`, `docs/` | rules, current state, decisions, code map | **anyone (the repo is public)** |
| Claude Project "Dropy India" → `claude/drc-handover.md` | orders, AWBs, ticket numbers, accounts, money matters, open cases | JD's Project only |

## Start of every chat (in this order)

1. `git clone https://github.com/manthanproject/drc` (or `git fetch && git reset --hard origin/main` in a clone you already have).
2. Read this file, `docs/state.md`, then the Project doc `claude/drc-handover.md`.
3. Read `docs/decisions.md` and `docs/architecture.md` when the task touches code.
4. Tell JD in one line which task you are on and what you do first.
5. Something missing? Search the older chat before asking JD: ids are in the Project doc.

## End of every task

1. Update `docs/state.md` (done, waiting on JD, next step, gotchas) and add any new rule or choice to `docs/decisions.md`. **Both go in the same patch as the code.**
2. Update the Project doc for anything with an order, AWB or ticket number, and for anything that changes with no patch.
3. Send the patch and the steps (see Delivery).

## New-chat rule

Start a new chat when this one has been summarised once, when you notice you forget or repeat things, or when a big piece is finished. Say it plainly; don't wait for JD to ask. Then:
1. Update both memories.
2. Add the row to `docs/chats.md`.
3. Give JD the new chat's name (`DRC <next number>`) and the one message to paste. The template is in `docs/chats.md`.

## Delivery

Claude can read this repo but **never pushes to it**. JD applies and pushes; Vercel deploys `main` by itself in 1–2 minutes.

1. Build and test: `npm run check` (0 errors), `npm test`, `bash dev/rig/start.sh && node dev/rig/check.mjs`. SQL changed: `bash dev/rig/sql-tests.sh`.
2. Commit in the clone, `git format-patch`, write the patch **outside** the repo, test it with `git am` on a fresh clone of `main`, send the file, then reset the clone.
3. JD, in `C:\Project\DRC` (PowerShell, one command per line): `git am <patch>` **once only** → `npm test` → `git push`. If `git am` was run twice: `git am --abort`; nothing is lost.
4. SQL goes in the chat with a check query. JD runs it in Supabase → SQL Editor. An `update` shows no row count there, so end it with `returning`. **SQL before the push** when the code needs it. A new setting (env) also goes in before the push.
5. Apps Script changes: say exactly which project, which file, then which function to run.

## Hard rules

1. **Never touch DOC** (JD's order system): no DOC code, keys, logins, webhooks or shared sessions.
2. **Never** click Velocity → MCP Configuration → "Generate API Key", and never touch the Velocity or Shiprocket webhook. Both belong to DOC. DRC only reads from the couriers.
3. The packing-video system (DROPPY-Log and its scripts) is read only.
4. **No secrets** in chat, code or git. JD types them into a hidden prompt or moves them by clipboard.
5. **No customer data in this repo**: no names, phones, order numbers, AWBs, ticket numbers, photos or videos. `dev/rig` and every new test use made-up ones; when you touch an older test with a real-looking number, replace it.
6. `apps-script/` (root) is the **DRC Uploader**. `apps-script/mail-relay/` is the **DRC Mail Relay**. Two projects, two Google accounts. Never paste one over the other.
7. DRC never sends an email by itself. It makes drafts; JD presses Send.
8. Never tell a courier something DRC can't show (for example "the AWB is clearly visible"). Ask JD for the fact.

## Courier and customer wording

- Courier mails: short, **one request**, case facts and Drive links, sent from support@dropy.in.
- Sign-off: "Team Dropy | Dropy.in | support@dropy.in". Never the company's legal name.

## How to talk to JD

- He writes short Hinglish; answer in English. Tables and bullets over paragraphs. Plain words, no jargon.
- Steps: numbered, one action each, 4–5 at a time.
- Every fix: (1) what it does, (2) safe YES / NO and why, (3) what could go wrong, (4) exact steps or code.
- New feature: plan → layout → bonus ideas, and build **after his OK**. Actions are bordered buttons, never text links.
- Look first, then answer: read the code, the data and the mail before saying what is wrong. If you were wrong, say so in one line and correct it.
- Unsure about a rule, money or a courier fact? Ask. Don't guess.
