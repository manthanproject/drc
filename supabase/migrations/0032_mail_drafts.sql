-- 0032 (21 Dec 2026): courier replies DRC drafts by itself.
-- DRC writes the reply (evidence, POD answer, follow-up, push-back, new ticket); the Gmail relay (Apps Script in
-- admin@dropy.in) makes it a Gmail draft from support@dropy.in in the right thread; JD opens it and presses Send.
-- Nothing here sends an email.

-- JD's one-tap answer when a courier asks "were negative remarks written on the POD?" (asked once per claim)
alter table public.claims add column if not exists pod_remarks text;
do $$ begin
  alter table public.claims add constraint claims_pod_remarks_check check (pod_remarks in ('none', 'written'));
exception when duplicate_object then null; end $$;

create table if not exists public.mail_drafts (
  id               uuid primary key default gen_random_uuid(),
  key              text not null unique,               -- one draft per key, ever: a discarded draft is not made again
  courier          text not null check (courier in ('velocity', 'shiprocket')),
  ticket_ref       text not null,                      -- '#10908471', as on the claims
  purpose          text not null check (purpose in ('evidence', 'pod_answer', 'follow_up', 'pushback', 'new_ticket')),
  thread_id        text,                               -- Gmail thread it answers; null = a new email
  reply_to         text,                               -- gmail_id of the message it answers
  to_addr          text not null,
  subject          text not null,
  body             text not null,
  summary          text,                               -- one line for the ticket card
  missing          text[] not null default '{}',       -- what the courier asked that the draft does not answer
  claim_ids        uuid[] not null default '{}',
  -- queued: waiting for the relay · ready: in Gmail · sent: JD sent it · delete: relay removes it from Gmail
  -- gone: removed / replaced / not needed · failed: Gmail refused (error says why)
  status           text not null default 'queued' check (status in ('queued', 'ready', 'sent', 'delete', 'gone', 'failed')),
  discarded        boolean not null default false,     -- JD pressed Discard
  gmail_draft_id   text,
  gmail_message_id text,
  gmail_thread_id  text,
  error            text,
  created_at       timestamptz not null default now(),
  ready_at         timestamptz,
  done_at          timestamptz
);
create index if not exists mail_drafts_open_idx on public.mail_drafts (courier, ticket_ref) where status in ('queued', 'ready', 'delete', 'failed');
alter table public.mail_drafts enable row level security;
revoke all on public.mail_drafts from anon, authenticated;
grant all on public.mail_drafts to service_role;
