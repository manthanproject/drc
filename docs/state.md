# Where DRC stands

## START HERE (24 Dec 2026)

- Everything planned in October is built and live. Work now is small fixes and improvements from daily use.
- Migrations 0001–0033 are applied. Next number: **0034**.
- Tests: 219 unit tests, 29 SQL tests and the rig check all pass.
- Open cases, tickets and account details: Project doc `claude/drc-handover.md`.

## Waiting on JD

| What | How to see if it is done |
|---|---|
| His OK on the plan of 24 Dec: day report after scanning (why each parcel came back) | plan: Project doc `claude/drc-handover.md` |

## Offered, no answer yet

- Claim video: show "Hold the AWB label close to the camera first" for the first 3 seconds. Couriers reject videos where the AWB can't be read.
- A short warehouse rule for wrong-product RTOs: write a negative remark on the POD, film the label first, raise the claim the same day.

## Last built (19–24 Dec)

| Piece | Files |
|---|---|
| Courier replies drafted by themselves: proof, POD answer, follow-up, push-back on "raised late", new ticket | `src/lib/reply-drafts.ts`, `src/lib/server/reply-drafts.ts`, `api/mail/drafts`, 0032, `apps-script/mail-relay` |
| Courier answers under a new ticket no. in the same Gmail thread count for the DRC ticket | `adoptThreadMail` in `src/lib/ticket-mail.ts` |
| Label photo saved at full size next to the collage; a photo a courier could not read is never sent again | 0033, `CollageCapture.svelte`, `evidenceReply` |
| Collage with the label at camera size; the AWB is read right after the label photo and again in the finished collage, "Take again" when it can't be read | `collage.ts`, `barcode.ts`, `awb-check.ts`, `LabelCheck.svelte`, `CollageCapture.svelte` |
| Shiprocket parcels: a video over 9 MB gets a small copy by itself; the claim uses the copy, the full-size video stays in the folder. DRC measures how heavy the phone really records and asks for less | `video-rate.ts`, `smallCopy` in `video-fix.ts`, `VideoRecorder.svelte`, claim page |
| Reading courier wording: more rejections, "kindly reshare", surveys, phrases split over two lines | `kindOf`, `flat`, `unwrap` in `src/lib/ticket-mail.ts` |
| Torch, claim videos small enough for Shiprocket, Fix a video page | `torch.svelte.ts`, `mp4-flatten.ts`, `video-fix.ts` |
| Claim videos have no sound: the recorder never opens the microphone; a gallery or camera-app video loses its sound track before the upload | `mp4-mute.ts`, `VideoRecorder.svelte`, `video-fix.ts` |
| A parcel the courier has paid (or a claim we closed for good) is never listed again under Claims → Tickets to raise; New ticket and Add to DRC say "Already paid". The grey Mark raised button says what is missing | `settledRtos` in `src/lib/dashboard.ts`, `tickets.ts`, `queue.ts`, `isPaidClaim` in `ticket-desk.ts`, `TicketDraft.svelte` |
| This memory and the test rig | `CLAUDE.md`, `docs/`, `dev/rig/` |

## Gotchas that cost time

- **Every list that says "raise this" must skip `settledRtos()`**, so it has to load the closed claims too. Home did; Claims and Tickets only looked at open claims, and paid parcels were mailed to Velocity a second time (24 Dec).
- **Gmail cuts HTML-only mails into short lines**, so a phrase can be split over two. Match wording on `flat(text)`, never on the raw body. The same goes for SQL: flatten whitespace first.
- One courier mail can reject one parcel and keep another open (several "AWB: … –" lines). SQL that re-files mails must skip a body with more than one such line.
- "Sync failed" in red is often the courier's own server being down. Check `/api/health` first; it goes green by itself on the next good run.
- Supabase copies line breaks as `<br>` in pasted results. They are not in the data.
- Velocity and Shiprocket often answer under a **new ticket number**. Look at the Gmail thread, not only the number.
- A courier mail can hold "approved" and "rejected" words together (an "RTO Approved" scan is not an approval). Add the real sentence to `tests/ticket-mail.test.ts` before changing `kindOf`.
- The page JD sends right after a push can be the old deploy. Ask for a reload before debugging.
- Chrome's recorder writes MP4s with a 0-second header, which courier portals refuse. `mp4-flatten.ts` repairs them. Shiprocket's real limit is about 10 MB, whatever its form says.
- In the collage the label tile stays 1080 px wide. Narrower, the barcode stops being readable (at 257 px, the size until 24 Dec, never; from about 720 px only when the photo is perfectly sharp).
- Phones don't keep to the bitrate they are asked for: one gave 1.7–1.8 Mbps when asked for 1.1. Never trust `videoBitsPerSecond`; look at the real size.
- `npm run build` fails on JD's Windows PC (symlink permission). Harmless; Vercel builds on Linux.
- Vercel's form for settings is broken for this project: use `npx vercel env add NAME production`, then an empty commit to redeploy.
- One rejected Shiprocket login must not be retried in a loop: the account locks. The sync has a guard; keep it.
- JD's VS Code can hold old unsaved tabs. After an Apps Script copy-paste, `git status` must be clean.
