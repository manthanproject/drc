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

-- c1 MDND never arrived (stage claim) · c2 wrong product, parcel here (to_call) · c3 approved · c4 paid · c5 Shiprocket, no ticket
insert into public.rtos (id, courier, forward_awb, order_no, order_value, stage, payment_mode, rto_delivered_at, scanned_at) values
 ('00000000-0000-0000-0000-0000000000a1','velocity','X1','9301',1459,'claim','cod', now() - interval '20 days', null),
 ('00000000-0000-0000-0000-0000000000a2','velocity','X2','9302',2079,'to_call','cod', now() - interval '20 days', now() - interval '19 days'),
 ('00000000-0000-0000-0000-0000000000a3','velocity','X3','9303',1819,'claim','cod', now() - interval '60 days', null),
 ('00000000-0000-0000-0000-0000000000a4','velocity','X4','9304',2500,'claim','cod', now() - interval '60 days', null),
 ('00000000-0000-0000-0000-0000000000a5','shiprocket','X5','9305',3169,'to_call','cod', now() - interval '15 days', now() - interval '15 days');
insert into public.claims (id, rto_id, courier, channel, reason, status, claimed_amount, raised_at, ticket_ref) values
 ('00000000-0000-0000-0000-00000000e001','00000000-0000-0000-0000-0000000000a1','velocity','support_ticket','mdnd','raised',1459,now() - interval '13 days','#128400'),
 ('00000000-0000-0000-0000-00000000e002','00000000-0000-0000-0000-0000000000a2','velocity','panel_dispute','wrong_product','raised',2079,now() - interval '10 days',null),
 ('00000000-0000-0000-0000-00000000e003','00000000-0000-0000-0000-0000000000a3','velocity','panel_dispute','mdnd','approved',1819,now() - interval '70 days',null),
 ('00000000-0000-0000-0000-00000000e004','00000000-0000-0000-0000-0000000000a4','velocity','panel_dispute','mdnd','raised',2500,now() - interval '70 days',null),
 ('00000000-0000-0000-0000-00000000e005','00000000-0000-0000-0000-0000000000a5','shiprocket','panel_dispute','wrong_product','raised',3169,now() - interval '14 days','10546698');
insert into public.credits (id, source, external_ref, row_hash, credit_date, amount, kind) values
 ('00000000-0000-0000-0000-0000000c0001','velocity_cn','CN-1','t30:1', current_date, 500, 'claim_credit');
insert into public.credit_allocations (credit_id, claim_id, amount) values ('00000000-0000-0000-0000-0000000c0001','00000000-0000-0000-0000-00000000e004', 500);

-- 1. rejected (final), parcel never came → claim closed, parcel to Closed, note kept
create temp table t1 as select claim_close('00000000-0000-0000-0000-00000000e001', '{"result":"rejected_final","note":"Beyond 48h TAT"}') as o;
select pg_temp.ok((select status = 'closed' and close_result = 'rejected_final' and next_follow_up_at is null and notes like '%rejected (final) on ticket #128400: Beyond 48h TAT%'
                   from claims where id = '00000000-0000-0000-0000-00000000e001'), 'c1 closed as rejected (final) with the reason');
select pg_temp.ok((select stage = 'closed' from rtos where id = '00000000-0000-0000-0000-0000000000a1'), 'c1 parcel (never came) moved to Closed');
select pg_temp.ok((select (o->>'parcel_closed')::boolean from t1), 'reports the parcel move');

-- 2. undo restores claim and parcel
select undo_rto_action((select (o->>'event_id')::bigint from t1));
select pg_temp.ok((select status = 'raised' and close_result is null and ticket_ref = '#128400' from claims where id = '00000000-0000-0000-0000-00000000e001'), 'undo: claim back to raised');
select pg_temp.ok((select stage = 'claim' from rtos where id = '00000000-0000-0000-0000-0000000000a1'), 'undo: parcel back to claim');

-- 3. written off, parcel is here → parcel stays where it is
create temp table t3 as select claim_close('00000000-0000-0000-0000-00000000e002', '{"result":"written_off"}') as o;
select pg_temp.ok((select close_result = 'written_off' from claims where id = '00000000-0000-0000-0000-00000000e002'), 'c2 written off without a ticket no.');
select pg_temp.ok((select stage = 'to_call' from rtos where id = '00000000-0000-0000-0000-0000000000a2'), 'c2 parcel (here) not moved');

-- 4. Shiprocket claim closes the same way
select claim_close('00000000-0000-0000-0000-00000000e005', '{"result":"rejected_final","note":"No negative-remark POD"}');
select pg_temp.ok((select close_result = 'rejected_final' from claims where id = '00000000-0000-0000-0000-00000000e005'), 'Shiprocket claim closed');

-- 5. refusals
select pg_temp.fails($q$select claim_close('00000000-0000-0000-0000-00000000e003', '{}')$q$, 'DRC_CLAIM_NOT_OPEN');
select pg_temp.fails($q$select claim_close('00000000-0000-0000-0000-00000000e004', '{}')$q$, 'DRC_HAS_CREDIT');
select pg_temp.fails($q$select claim_close('00000000-0000-0000-0000-00000000e001', '{"result":"withdrawn"}')$q$, 'DRC_BAD_RESULT');
select pg_temp.fails($q$select claim_close('00000000-0000-0000-0000-00000000e002', '{}')$q$, 'DRC_CLAIM_NOT_OPEN');
select pg_temp.fails($q$select claim_close('00000000-0000-0000-0000-0000000000ff', '{}')$q$, 'DRC_NOT_FOUND');

rollback;
