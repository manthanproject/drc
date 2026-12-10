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
-- w5 scanned, on another ticket #701
insert into public.rtos (id, courier, forward_awb, order_no, order_value, stage, payment_mode, rto_delivered_at, scanned_at) values
 ('00000000-0000-0000-0000-0000000000f1','velocity','W1','9201',1498,'to_call','cod', now() - interval '7 days', now() - interval '1 hour'),
 ('00000000-0000-0000-0000-0000000000f2','velocity','W2','9202',1498,'to_call','cod', now() - interval '7 days', now() - interval '1 hour'),
 ('00000000-0000-0000-0000-0000000000f3','velocity','W3','9203',3299,'awaiting_receipt','cod', now() - interval '7 days', null),
 ('00000000-0000-0000-0000-0000000000f4','velocity','W4','9204',999,'claim','cod', now() - interval '7 days', now() - interval '2 days'),
 ('00000000-0000-0000-0000-0000000000f5','velocity','W5','9205',800,'to_call','cod', now() - interval '7 days', now() - interval '1 hour');
insert into public.claims (id, rto_id, courier, channel, reason, status, claimed_amount, raised_at, ticket_ref) values
 ('00000000-0000-0000-0000-00000000d001','00000000-0000-0000-0000-0000000000f1','velocity','support_ticket','mdnd','raised',1498,now() - interval '4 days','#700'),
 ('00000000-0000-0000-0000-00000000d002','00000000-0000-0000-0000-0000000000f2','velocity','support_ticket','lost','escalated',1498,now() - interval '4 days','#700'),
 ('00000000-0000-0000-0000-00000000d003','00000000-0000-0000-0000-0000000000f3','velocity','support_ticket','mdnd','raised',3299,now() - interval '4 days','#700'),
 ('00000000-0000-0000-0000-00000000d004','00000000-0000-0000-0000-0000000000f4','velocity','support_ticket','wrong_product','raised',999,now() - interval '2 days','#700'),
 ('00000000-0000-0000-0000-00000000d005','00000000-0000-0000-0000-0000000000f5','velocity','support_ticket','mdnd','raised',800,now() - interval '4 days','#701');

create temp table t_w as
select ticket_withdraw_arrived(jsonb_build_object('ticket_ref', '700', 'courier', 'velocity', 'claim_ids', jsonb_build_array(
  '00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-00000000d003',
  '00000000-0000-0000-0000-00000000d004', '00000000-0000-0000-0000-00000000d005'))) as o;
select pg_temp.ok((select (o->>'n')::int = 2 from t_w), 'only the 2 scanned not-received claims on #700 withdrawn');
select pg_temp.ok((select count(*) = 2 from claims where id in ('00000000-0000-0000-0000-00000000d001','00000000-0000-0000-0000-00000000d002')
                   and status = 'closed' and close_result = 'withdrawn' and notes like '%parcel arrived%'), 'w1, w2 closed as withdrawn with a note');
select pg_temp.ok((select status = 'raised' from claims where id = '00000000-0000-0000-0000-00000000d003'), 'missing parcel w3 untouched');
select pg_temp.ok((select status = 'raised' from claims where id = '00000000-0000-0000-0000-00000000d004'), 'wrong-product claim w4 untouched');
select pg_temp.ok((select status = 'raised' from claims where id = '00000000-0000-0000-0000-00000000d005'), 'claim on another ticket untouched');
select pg_temp.ok((select stage from rtos where id = '00000000-0000-0000-0000-0000000000f1') = 'to_call', 'parcel stage unchanged');

select undo_rto_action((select (o->>'event_id')::bigint from t_w));
select pg_temp.ok((select status = 'raised' and close_result is null from claims where id = '00000000-0000-0000-0000-00000000d001')
              and (select status = 'escalated' from claims where id = '00000000-0000-0000-0000-00000000d002'), 'one undo reopens both');

select pg_temp.fails($q$select ticket_withdraw_arrived('{"ticket_ref":"700","courier":"velocity","claim_ids":["00000000-0000-0000-0000-00000000d003"]}')$q$, 'DRC_NOTHING_TO_WITHDRAW');
select pg_temp.fails($q$select ticket_withdraw_arrived('{"ticket_ref":"700","courier":"velocity","claim_ids":[]}')$q$, 'DRC_NOTHING_TO_WITHDRAW');
select pg_temp.fails($q$select ticket_withdraw_arrived('{"ticket_ref":"700","courier":"velocity","claim_ids":["nope"]}')$q$, 'DRC_BAD_INPUT');
select pg_temp.fails($q$select ticket_withdraw_arrived('{"ticket_ref":"","courier":"velocity","claim_ids":[]}')$q$, 'DRC_TICKET_REF_REQUIRED');

rollback;
