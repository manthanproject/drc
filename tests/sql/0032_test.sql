\set QUIET on
begin;
create or replace function pg_temp.ok(c boolean, msg text) returns void language plpgsql as $$
begin if c is distinct from true then raise exception 'FAIL: %', msg; end if; raise notice 'ok  %', msg; end $$;
create or replace function pg_temp.fails(sql text, want text) returns void language plpgsql as $$
begin
  begin execute sql; exception when others then
    if sqlerrm like '%' || want || '%' then raise notice 'ok  refused: %', want; return; end if;
    raise exception 'FAIL: wanted %, got %', want, sqlerrm;
  end;
  raise exception 'FAIL: % was not refused', want;
end $$;

insert into public.rtos (id, courier, forward_awb, order_no, order_value, stage, payment_mode, rto_delivered_at)
values ('00000000-0000-0000-0000-0000000032b1','shiprocket','14326362309799','0975B',1999,'claim','prepaid', now() - interval '3 days');
insert into public.claims (id, rto_id, courier, channel, reason, status, claimed_amount, raised_at, ticket_ref)
values ('00000000-0000-0000-0000-0000000032c1','00000000-0000-0000-0000-0000000032b1','shiprocket','support_ticket','wrong_product','raised',1999, now() - interval '2 days', '#10621980');

-- the one-tap POD answer
update public.claims set pod_remarks = 'none' where id = '00000000-0000-0000-0000-0000000032c1';
select pg_temp.ok((select pod_remarks = 'none' from claims where id = '00000000-0000-0000-0000-0000000032c1'), 'pod_remarks keeps JD''s answer');
select pg_temp.fails($$update public.claims set pod_remarks = 'maybe' where id = '00000000-0000-0000-0000-0000000032c1'$$, 'claims_pod_remarks_check');

-- a draft row: defaults
insert into public.mail_drafts (key, courier, ticket_ref, purpose, thread_id, reply_to, to_addr, subject, body, claim_ids)
values ('pod_answer:g1', 'shiprocket', '#10621980', 'pod_answer', 't1', 'g1', 'support@shiprocket.com', 'Re: ticket', E'Hi Team,\nNo remarks.', array['00000000-0000-0000-0000-0000000032c1']::uuid[]);
select pg_temp.ok((select status = 'queued' and not discarded and missing = '{}' and created_at is not null from mail_drafts where key = 'pod_answer:g1'),
                  'new draft starts queued, not discarded, nothing missing');

-- one draft per key, ever
select pg_temp.fails($$insert into public.mail_drafts (key, courier, ticket_ref, purpose, to_addr, subject, body)
  values ('pod_answer:g1', 'shiprocket', '#10621980', 'pod_answer', 'a@b.c', 's', 'b')$$, 'mail_drafts_key_key');

-- checks on courier / purpose / status
select pg_temp.fails($$insert into public.mail_drafts (key, courier, ticket_ref, purpose, to_addr, subject, body)
  values ('k2', 'dtdc', '#1', 'evidence', 'a@b.c', 's', 'b')$$, 'mail_drafts_courier_check');
select pg_temp.fails($$insert into public.mail_drafts (key, courier, ticket_ref, purpose, to_addr, subject, body)
  values ('k3', 'velocity', '#1', 'chat', 'a@b.c', 's', 'b')$$, 'mail_drafts_purpose_check');
select pg_temp.fails($$update public.mail_drafts set status = 'sending' where key = 'pod_answer:g1'$$, 'mail_drafts_status_check');

-- the relay's round trip: ready → JD discards → delete → gone
update public.mail_drafts set status = 'ready', gmail_draft_id = 'r-1', ready_at = now() where key = 'pod_answer:g1';
update public.mail_drafts set status = 'delete', discarded = true where key = 'pod_answer:g1';
select pg_temp.ok((select count(*) = 1 from mail_drafts where status in ('queued', 'ready', 'delete', 'failed') and ticket_ref = '#10621980'), 'open-drafts index covers delete');
update public.mail_drafts set status = 'gone', done_at = now() where key = 'pod_answer:g1';
select pg_temp.ok((select status = 'gone' and discarded and done_at is not null from mail_drafts where key = 'pod_answer:g1'), 'discarded draft ends gone, key kept');

-- nobody but the server reads drafts
select pg_temp.ok((select relrowsecurity from pg_class where oid = 'public.mail_drafts'::regclass), 'RLS on');
select pg_temp.ok(not has_table_privilege('anon', 'public.mail_drafts', 'select'), 'anon cannot read drafts');
select pg_temp.ok(not has_table_privilege('authenticated', 'public.mail_drafts', 'select'), 'authenticated cannot read drafts');
select pg_temp.ok(has_table_privilege('service_role', 'public.mail_drafts', 'insert'), 'service_role writes drafts');

-- running the migration twice is harmless
\ir ../../supabase/migrations/0032_mail_drafts.sql
select pg_temp.ok((select count(*) = 1 from mail_drafts), 're-run keeps the rows');

rollback;
\echo 0032 OK
