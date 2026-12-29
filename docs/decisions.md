# Decisions

One line each, newest last in every block. Change one? Edit the line and add the date. Older detail is in the header of the migration or file named here.

## Base
| Date | Decision |
|---|---|
| 3 Oct | DRC is its own app. It shares nothing with DOC. |
| 4 Oct | SvelteKit + Supabase + Vercel. The browser never talks to Supabase; only the server does, with the secret key. RLS is on with no policies. |
| 4 Oct | Courier data is **polled** with DRC's own API keys. No webhooks: each panel allows one address and it is DOC's. |
| 4 Oct | One shared login. Phones stay logged in. |
| 4 Oct | A missing setting never crashes the app; `/api/health` lists it. |
| 4 Oct | Timers run in Supabase (pg_cron), not Vercel. |
| 9 Oct | White theme, teal accent, card style. No dark mode. PC gets tables, phone gets cards. |

## Parcels
| Date | Decision |
|---|---|
| 4 Oct | A courier sync never overwrites a stage staff have set. |
| 5 Oct | Every staff action is one database call with an audit row and 10-minute Undo. |
| 5 Oct | Scan order of trust: AWB, order number (with its re-ships), phone, name. |
| 8 Oct | "Not received" (MDND): 48 h after the courier says delivered and nobody scanned it; DTDC 72 h, because it marks parcels at night. |
| 7 Oct | "Likely lost": 7 days without movement on the way back. |
| 11 Oct | Customer returns are their own kind of parcel: same scanner, never mixed into RTO lists. Refunds for them are paid by Dropy, never through Velocity. |
| 11 Oct | "Arrived on" is kept apart from the scan time. |
| 14 Oct | The "Return Orders" sheet tab and DRC are kept in step both ways. When both changed, a person decides. (Replaces "old tabs are never edited".) |
| 24 Nov | Delivery claims (parcel reached the customer damaged, wrong or not at all) are kind `forward`: they exist only to hold the claim. |

## Claims and proof
| Date | Decision |
|---|---|
| 4 Oct | A claim may be raised on any RTO, for the full order value. It closes as credited only when real money is linked to it. |
| 7 Oct | Video and photos go from the phone straight to Google Drive, never through Vercel. The packing video itself is only read, never changed or moved. (29 Dec: the claim card may read claim files back through DRC in 4 MB pieces, and keeps a small copy of the packing video in the claim folder.) |
| 15 Oct | Claim photos are one stamped collage: label, front, back, 4 sides. |
| 21 Oct | Shiprocket: dispute form labels as on their page, remarks of 255 characters at most. (29 Dec: this holds for every reason and for old drafts. Order when it gets tight: facts, request, other parcels, link. A link is whole or not there.) |
| 9 Dec | Windows: Velocity 48 h from the courier's "delivered" scan, DTDC and Shiprocket 72 h. |
| 19 Dec | A claim can be closed as rejected or written off from the parcel page. |
| 19 Dec | Claim videos are recorded small enough for Shiprocket (about 10 MB). (29 Dec: Velocity parcels too, its form takes 20 MB for all files.) |
| 21 Dec | Label photo is also saved at full size, because the collage makes the AWB hard to read. JD chose only this, not a separate label step. |
| 24 Dec | The collage keeps all 7 photos, with the label large (1080 × 1920) on the left. The AWB is checked by the barcode reader right after the label photo; staff may still tap "Use anyway". (JD chose layout A; goes further than 21 Dec.) |
| 24 Dec | The sharpened copy is only for the reader. A claim photo that is saved or sent is never touched up. |
| 24 Dec | Shiprocket parcels: DRC makes the small copy by itself, on the phone, never by cutting the video. Both files are kept; `…_shiprocket_…mp4` is the one for their form. (29 Dec: the same for Velocity, `…_velocity_…mp4`. Replaces "Velocity videos stay as they are".) |
| 24 Dec | Claim videos carry no sound, whichever way they come in. The video itself is not re-encoded. |
| 29 Dec | The small copy of a packing video is made with one tap, not by itself: it takes as long as the video. It gets what the other files leave of the form's limit (5 to 12 MB). JD chose all three extras: one button for all files, the copy kept in the claim folder, the AWB checked in the copy. |
| 29 Dec | The AWB can't be read in the small packing copy: DRC says so and adds the label photo from packing to the files. It never claims to a courier that the AWB is readable. |

## Tickets and mail
| Date | Decision |
|---|---|
| 9 Dec | One ticket number can cover any mix of parcels. |
| 9 Dec | Courier mails are read from the mailbox by an Apps Script every 10 minutes. DRC shows the answer; it never changes a claim by itself. |
| 19 Dec | Our own mail to a courier counts as the follow-up. A plain "in progress" answer pauses the reminder 48 h. |
| 21 Dec | DRC writes the reply and puts it in Gmail as a draft from support@dropy.in. **It never sends.** One draft per situation, ever; drafts that no longer apply are removed from Gmail. |
| 21 Dec | If a fact is missing (POD remarks, no proof on file), DRC asks JD with one tap and drafts nothing until then. |
| 21 Dec | "Raised too late" gets a push-back only when DRC's own dates prove it was in time. |
| 21 Dec | A second "AWB not visible" is never answered with the same photos. JD replies himself. |
| 23 Dec | Drafts quote the courier's live ticket number, with "(first raised as …)". |
| 29 Dec | A ticket may be marked raised without a number. DRC keeps "<order> pending" in its place, shows it on Tickets, never writes it to a courier, and swaps it for the real number (a plain change, not an escalation). |

## Way of working
| Date | Decision |
|---|---|
| 4 Oct | Claude sends tested git patches; JD applies and pushes. |
| 23 Dec | The memory lives in the repo (`CLAUDE.md`, `docs/`), like the Dropy chats. Private case data stays in the Project doc because this repo is public. |
