-- 0028 Courier ticket emails (9 Dec 2026): Velocity (support.shipping@velocity.in, Freshdesk) and Shiprocket
-- (support@shiprocket.com) email every ticket reply to admin@dropy.in. A small Apps Script on that mailbox ("DRC Mail
-- Relay", every 10 min) posts new messages to /api/mail/ingest; DRC reads the ticket no. (hidden Freshdesk /
-- Shiprocket tag, else the subject), the reply text, Velocity's per-AWB status table and any deadline
-- ("reopen within 48 hours", "share within 24 hours"), and keeps one row per email. Our own replies on those threads
-- are kept too (direction 'out'), so DRC knows when a question was answered. Nothing here changes a claim: the Tickets
-- page shows the replies and the person decides.
begin;

create table if not exists public.ticket_mail (
  id          uuid primary key default gen_random_uuid(),
  gmail_id    text not null unique,                 -- Gmail message id (dedupe)
  thread_id   text not null,                        -- Gmail thread id (link: mail.google.com/...#all/<thread_id>)
  courier     text not null check (courier in ('velocity', 'shiprocket')),
  ticket_no   text,                                 -- digits only ('128281'); null = not known yet (filled from the thread)
  direction   text not null check (direction in ('in', 'out')),
  sender      text,
  subject     text,
  received_at timestamptz not null,
  body        text,                                 -- the reply only (quoted history cut), at most ~3,000 chars
  kind        text not null default 'update' check (kind in
                ('ack', 'in_progress', 'needs_reply', 'rejected', 'approved', 'closed', 'update', 'ours')),
  awb_rows    jsonb not null default '[]'::jsonb,   -- [{awb, status, tone}] from the courier's table
  awbs        text[] not null default '{}',         -- every AWB-like code in the mail (quoted part too): finds tickets not saved in DRC
  reply_by    timestamptz,                          -- the courier's deadline for us (reopen / share details)
  seen_at     timestamptz,                          -- read on the Tickets page
  created_at  timestamptz not null default now()
);
create index if not exists ticket_mail_ticket_idx on public.ticket_mail (courier, ticket_no, received_at desc);
create index if not exists ticket_mail_thread_idx on public.ticket_mail (thread_id);
alter table public.ticket_mail enable row level security;
revoke all on public.ticket_mail from anon, authenticated;
grant all on public.ticket_mail to service_role;

commit;
