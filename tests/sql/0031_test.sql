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

-- ticket #700: w1, w2 scanned in (arrived) · w3 still missing · w4 scanned but a wrong-product claim (not ours to touch)

-- p1 panel dispute (no ticket) 2865R · p2 on ticket #133291 (approved, credit chase) · p3 Shiprocket on #10721222
-- p4 Velocity claim not named in any mail · p5 closed claim named in the mail
insert into public.rtos (id, courier, forward_awb, rto_awb, order_no, order_value, stage, payment_mode, rto_delivered_at, scanned_at) values
 ('00000000-0000-0000-0000-0000000000b1','velocity','153897250033922',null,'2865R',7059,'claim','cod', now() - interval '12 days', now() - interval '11 days'),
 ('00000000-0000-0000-0000-0000000000b2','velocity','VELC1579174061',null,'1192',2208,'claim','cod', now() - interval '50 days', null),
 ('00000000-0000-0000-0000-0000000000b3','shiprocket','14326362309730',null,'5573',1529,'claim','prepaid', now() - interval '12 days', now() - interval '12 days'),
 ('00000000-0000-0000-0000-0000000000b4','velocity','7D144296680',null,'2297L',1799,'claim','cod', now() - interval '5 days', now() - interval '4 days'),
 ('00000000-0000-0000-0000-0000000000b5','velocity','7D144184948','000064218364','3644',2079,'claim','cod', now() - interval '40 days', now() - interval '30 days');
insert into public.claims (id, rto_id, courier, channel, reason, status, claimed_amount, raised_at, ticket_ref, follow_ups) values
 ('00000000-0000-0000-0000-00000000f001','00000000-0000-0000-0000-0000000000b1','velocity','panel_dispute','wrong_product','raised',7059, now() - interval '10 days', null, 0),
 ('00000000-0000-0000-0000-00000000f002','00000000-0000-0000-0000-0000000000b2','velocity','support_ticket','mdnd','approved',2208, now() - interval '40 days', '#133291', 0),
 ('00000000-0000-0000-0000-00000000f003','00000000-0000-0000-0000-0000000000b3','shiprocket','panel_dispute','wrong_product','escalated',1529, now() - interval '11 days', '#10721222', 1),
 ('00000000-0000-0000-0000-00000000f004','00000000-0000-0000-0000-0000000000b4','velocity','panel_dispute','wrong_product','raised',1799, now() - interval '2 days', null, 0),
 ('00000000-0000-0000-0000-00000000f005','00000000-0000-0000-0000-0000000000b5','velocity','panel_dispute','wrong_product','raised',2079, now() - interval '10 days', null, 0);
update public.claims set status = 'closed', close_result = 'rejected_final' where id = '00000000-0000-0000-0000-00000000f005';

insert into public.ticket_mail (gmail_id, thread_id, courier, ticket_no, direction, sender, subject, received_at, body, kind) values
 -- our email naming 2865R's AWB and 3644's (closed), no ticket yet
 ('o1','t1','velocity',null,'out','Dropy Support Team','POD Dispute — Wrong RTO Received — Panel disputes in review since 9 Dec', now() - interval '3 hours',
  E'Hi Team,\n#Dropy-2865R | AWB 153897250033922 | ₹7,059\n#Dropy-3644 | AWB 7D144184948 | ₹2,079', 'ours'),
 -- our email on ticket 133291 (credit chase); the AWB of 2297L only in quoted history → not in body
 ('o2','t2','velocity','133291','out','Dropy Support Team','Billing — Approved claims', now() - interval '2 hours', E'Hi Team,\nPlease share the credit notes.', 'ours'),
 -- Shiprocket: their "in progress" style reply on 10721222, and a needs_reply one that must NOT pause
 ('i1','t3','shiprocket','10721222','in','support@shiprocket.com','Re: DELIVERY DISPUTE ESCALATION', now() - interval '1 hour', 'We are checking with the courier.', 'in_progress'),
 ('i2','t1','velocity',null,'in','Velocity','Re: panel disputes', now() - interval '30 minutes', 'Please share the POD for 7D144296680.', 'needs_reply'),
 -- an old mail from before 2297L was raised names it: must not count
 ('o3','t9','velocity',null,'out','Dropy','Old', now() - interval '3 days', 'AWB 7D144296680', 'ours');

create temp table t1 as select mail_follow_up(array['o3','o1','o2','i1','i2']) as o;
select pg_temp.ok((select (o->>'followed_up')::int = 2 and (o->>'paused')::int = 1 from t1), 'o1 + o2 counted as follow-ups, i1 paused one claim');
select pg_temp.ok((select follow_ups = 1 and last_follow_up_at > now() - interval '4 hours' and next_follow_up_at > now() + interval '40 hours'
                   from claims where id = '00000000-0000-0000-0000-00000000f001'), '2865R: followed up by AWB in our text, next in ~45 h');
select pg_temp.ok((select follow_ups = 1 from claims where id = '00000000-0000-0000-0000-00000000f002'), '1192: followed up by ticket no. (approved claim)');
select pg_temp.ok((select follow_ups = 1 and next_follow_up_at > now() + interval '46 hours' from claims where id = '00000000-0000-0000-0000-00000000f003'),
                  'Shiprocket in-progress reply pauses 48 h without counting a follow-up');
select pg_temp.ok((select follow_ups = 0 and next_follow_up_at is null from claims where id = '00000000-0000-0000-0000-00000000f004'),
                  '2297L untouched: old mail before its raise, and needs_reply never pauses');
select pg_temp.ok((select follow_ups = 0 from claims where id = '00000000-0000-0000-0000-00000000f005'), 'closed claim ignored');
select pg_temp.ok((select count(*) = 2 from events where kind = 'mail_follow_up' and source = 'system'), '2 history lines (system, not undoable)');
select pg_temp.ok((select payload->>'subject' like 'POD Dispute%' from events where kind = 'mail_follow_up' and payload->>'claim_id' = '00000000-0000-0000-0000-00000000f001'), 'history keeps the subject');

-- running again changes nothing
create temp table t2 as select mail_follow_up(array['o3','o1','o2','i1','i2']) as o;
select pg_temp.ok((select (o->>'followed_up')::int = 0 and (o->>'paused')::int = 0 from t2), 'a mail never counts twice');
select pg_temp.ok((select follow_ups = 1 from claims where id = '00000000-0000-0000-0000-00000000f001'), 'still 1 follow-up');

-- RTO AWB match + other courier ignored
insert into public.ticket_mail (gmail_id, thread_id, courier, ticket_no, direction, sender, subject, received_at, body, kind) values
 ('o4','t4','shiprocket',null,'out','Dropy','x', now() - interval '10 minutes', 'AWB 153897250033922', 'ours');
create temp table t3 as select mail_follow_up(array['o4']) as o;
select pg_temp.ok((select (o->>'followed_up')::int = 0 from t3), 'an email to Shiprocket does not chase a Velocity claim');
select pg_temp.ok((select mail_follow_up('{}'::text[]) = '{"paused": 0, "followed_up": 0}'::jsonb), 'empty list is a no-op');

rollback;
