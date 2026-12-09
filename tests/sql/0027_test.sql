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

-- e1 awaiting (not scanned) · e2 stuck in flight · e3 scanned, wrong-item draft · e4 raised panel dispute
-- e5 approved claim · e6 scanned, no claim (not eligible) · e7 shiprocket · e8 already on ticket #500
insert into public.rtos (id, courier, forward_awb, order_no, order_value, stage, payment_mode, rto_delivered_at, scanned_at, last_movement_at) values
 ('00000000-0000-0000-0000-0000000000e1','velocity','E1','9101',1498,'awaiting_receipt','cod', now() - interval '3 days', null, null),
 ('00000000-0000-0000-0000-0000000000e2','velocity','E2','9102',5639,'in_flight','cod', null, null, now() - interval '14 days'),
 ('00000000-0000-0000-0000-0000000000e3','velocity','E3','9103',1718,'claim','cod', now() - interval '6 days', now() - interval '6 days', null),
 ('00000000-0000-0000-0000-0000000000e4','velocity','E4','9104',3479,'claim','cod', now() - interval '8 days', now() - interval '7 days', null),
 ('00000000-0000-0000-0000-0000000000e5','velocity','E5','9105',2500,'claim','cod', now() - interval '40 days', null, null),
 ('00000000-0000-0000-0000-0000000000e6','velocity','E6','9106',999,'scanned','cod', now() - interval '2 days', now() - interval '1 day', null),
 ('00000000-0000-0000-0000-0000000000e7','shiprocket','E7','9107',800,'awaiting_receipt','cod', now() - interval '3 days', null, null),
 ('00000000-0000-0000-0000-0000000000e8','velocity','E8','9108',1200,'awaiting_receipt','cod', now() - interval '9 days', null, null);
insert into public.claims (id, rto_id, courier, channel, reason, status, claimed_amount, raised_at, ticket_ref, approved_amount, approved_at) values
 ('00000000-0000-0000-0000-00000000c003','00000000-0000-0000-0000-0000000000e3','velocity','panel_dispute','wrong_product','draft',1718,null,null,null,null),
 ('00000000-0000-0000-0000-00000000c004','00000000-0000-0000-0000-0000000000e4','velocity','panel_dispute','wrong_product','raised',3479,now() - interval '7 days',null,null,null),
 ('00000000-0000-0000-0000-00000000c005','00000000-0000-0000-0000-0000000000e5','velocity','support_ticket','mdnd','approved',2500,now() - interval '39 days','#400',2500,now() - interval '30 days'),
 ('00000000-0000-0000-0000-00000000c008','00000000-0000-0000-0000-0000000000e8','velocity','support_ticket','mdnd','raised',1200,now() - interval '8 days','#500',null,null);

-- refusals
select pg_temp.fails($q$select assign_ticket('{"rto_ids":["00000000-0000-0000-0000-0000000000e1"]}')$q$, 'DRC_TICKET_REF_REQUIRED');
select pg_temp.fails($q$select assign_ticket('{"ticket_ref":"1","rto_ids":[]}')$q$, 'DRC_NO_PARCELS');
select pg_temp.fails($q$select assign_ticket('{"ticket_ref":"1","rto_ids":["00000000-0000-0000-0000-0000000000e1","00000000-0000-0000-0000-0000000000e7"]}')$q$, 'DRC_MIXED_COURIER');
select pg_temp.fails($q$select assign_ticket('{"ticket_ref":"1","courier":"shiprocket","rto_ids":["00000000-0000-0000-0000-0000000000e1"]}')$q$, 'DRC_MIXED_COURIER');
select pg_temp.fails($q$select assign_ticket('{"ticket_ref":"1","rto_ids":["00000000-0000-0000-0000-0000000000e1","00000000-0000-0000-0000-0000000000e6"]}')$q$, 'DRC_TICKET_NOT_ELIGIBLE 9106');
select pg_temp.fails($q$select assign_ticket('{"ticket_ref":"1","raised_on":"2099-01-01","rto_ids":["00000000-0000-0000-0000-0000000000e1"]}')$q$, 'DRC_BAD_DATE');
select pg_temp.ok((select count(*) = 4 from claims where rto_id::text like '00000000-0000-0000-0000-0000000000e%'), 'refusals saved nothing');

-- one ticket for 6 parcels of every kind
create temp table t_a as
select assign_ticket(jsonb_build_object('ticket_ref', ' 129615 ', 'courier', 'velocity', 'description', 'Ticket text',
  'rto_ids', jsonb_build_array('00000000-0000-0000-0000-0000000000e1','00000000-0000-0000-0000-0000000000e2','00000000-0000-0000-0000-0000000000e3',
                               '00000000-0000-0000-0000-0000000000e4','00000000-0000-0000-0000-0000000000e5','00000000-0000-0000-0000-0000000000e1'))) as o;
select pg_temp.ok((select o->>'ticket_ref' = '#129615' and (o->>'new')::int = 2 and (o->>'raised')::int = 1 and (o->>'moved')::int = 2
                          and (o->>'same')::int = 0 and (o->>'n')::int = 5 from t_a), 'counts: 2 new, 1 draft raised, 2 moved (duplicate id once)');
select pg_temp.ok((select reason = 'mdnd' and status = 'raised' and channel = 'support_ticket' and ticket_url = 'https://shipfast.freshdesk.com/support/tickets/129615'
                          and expected_amount = 1498 from claims where rto_id = '00000000-0000-0000-0000-0000000000e1'), 'awaiting parcel → new MDND claim with link');
select pg_temp.ok((select reason = 'lost' and status = 'raised' and expected_amount = 2500 from claims where rto_id = '00000000-0000-0000-0000-0000000000e2'), 'stuck parcel → new lost claim, capped 2,500');
select pg_temp.ok((select status = 'raised' and ticket_ref = '#129615' and raised_at is not null and channel = 'panel_dispute' and description = 'Ticket text'
                          from claims where id = '00000000-0000-0000-0000-00000000c003'), 'draft → raised on the ticket');
select pg_temp.ok((select status = 'escalated' and ticket_ref = '#129615' and escalated_at is not null and next_follow_up_at > now() + interval '47 hours'
                          and notes like '%(was the panel dispute)%' from claims where id = '00000000-0000-0000-0000-00000000c004'), 'panel dispute → escalated to the ticket');
select pg_temp.ok((select status = 'approved' and ticket_ref = '#129615' and notes like '%credit note chased%(was #400)%'
                          from claims where id = '00000000-0000-0000-0000-00000000c005'), 'approved → number added, stays approved');
select pg_temp.ok((select stage from rtos where id = '00000000-0000-0000-0000-0000000000e1') = 'awaiting_receipt', 'stages unchanged');
select pg_temp.ok((select count(*) = 5 from events where payload->>'batch' = (select o->>'batch' from t_a)), '5 events in one batch');

-- same ticket again: nothing changes
create temp table t_b as
select assign_ticket(jsonb_build_object('ticket_ref', '#129615', 'rto_ids', jsonb_build_array('00000000-0000-0000-0000-0000000000e1','00000000-0000-0000-0000-0000000000e4'))) as o;
select pg_temp.ok((select (o->>'same')::int = 2 and (o->>'n')::int = 0 and o->>'event_id' is null from t_b), 'already on this ticket → left alone');

-- undo the whole batch
select undo_rto_action((select (o->>'event_id')::bigint from t_a));
select pg_temp.ok((select count(*) = 0 from claims where rto_id in ('00000000-0000-0000-0000-0000000000e1','00000000-0000-0000-0000-0000000000e2')), 'undo: new claims deleted');
select pg_temp.ok((select status = 'draft' and ticket_ref is null and raised_at is null from claims where id = '00000000-0000-0000-0000-00000000c003'), 'undo: draft back');
select pg_temp.ok((select status = 'raised' and ticket_ref is null and escalated_at is null from claims where id = '00000000-0000-0000-0000-00000000c004'), 'undo: panel dispute back');
select pg_temp.ok((select status = 'approved' and ticket_ref = '#400' from claims where id = '00000000-0000-0000-0000-00000000c005'), 'undo: approved claim back on #400');

-- assign again, then follow up the whole ticket
create temp table t_c as
select assign_ticket(jsonb_build_object('ticket_ref', '129615', 'rto_ids', jsonb_build_array('00000000-0000-0000-0000-0000000000e1','00000000-0000-0000-0000-0000000000e2','00000000-0000-0000-0000-0000000000e4','00000000-0000-0000-0000-0000000000e5'))) as o;
select pg_temp.fails($q$select ticket_follow_up('{"ticket_ref":"999","courier":"velocity"}')$q$, 'DRC_TICKET_NOT_FOUND');
select pg_temp.fails($q$select ticket_follow_up('{"ticket_ref":"129615"}')$q$, 'DRC_NO_COURIER');
create temp table t_f as select ticket_follow_up('{"ticket_ref":"129615","courier":"velocity"}') as o;
select pg_temp.ok((select (o->>'n')::int = 4 from t_f), 'follow-up on all 4 claims of the ticket (any channel, approved too)');
select pg_temp.ok((select bool_and(follow_ups = 1 and last_follow_up_at is not null) from claims where ticket_ref = '#129615'), 'each claim followed up once');
select undo_rto_action((select (o->>'event_id')::bigint from t_f));
select pg_temp.ok((select bool_and(follow_ups = 0 and last_follow_up_at is null) from claims where ticket_ref = '#129615'), 'undo follow-up');

-- close the ticket as rejected: approved claim stays, parcels leave the lists
insert into public.credits (id, source, external_ref, row_hash, credit_date, amount, kind)
values ('00000000-0000-0000-0000-00000000cc01','velocity_cn','CN1','h-cc01', current_date, 100, 'claim_credit');
insert into public.credit_allocations (credit_id, claim_id, amount)
select '00000000-0000-0000-0000-00000000cc01', id, 100 from claims where rto_id = '00000000-0000-0000-0000-0000000000e2';
select pg_temp.fails($q$select ticket_close('{"ticket_ref":"129615","courier":"velocity","result":"paid"}')$q$, 'DRC_BAD_RESULT');
create temp table t_x as select ticket_close('{"ticket_ref":"129615","courier":"velocity","note":"Beyond TAT"}') as o;
select pg_temp.ok((select (o->>'n')::int = 2 and (o->>'skipped_paid')::int = 1 and (o->>'parcels_closed')::int = 2 from t_x), 'closed 2, skipped the one with money, 2 parcels closed');
select pg_temp.ok((select status = 'closed' and close_result = 'rejected_final' and notes like '%rejected (final) on ticket #129615: Beyond TAT%'
                          from claims where rto_id = '00000000-0000-0000-0000-0000000000e1'), 'claim closed rejected_final with note');
select pg_temp.ok((select stage from rtos where id = '00000000-0000-0000-0000-0000000000e1') = 'closed'
              and (select stage from rtos where id = '00000000-0000-0000-0000-0000000000e4') = 'closed', 'parcels moved to closed');
select pg_temp.ok((select status = 'approved' from claims where id = '00000000-0000-0000-0000-00000000c005'), 'approved claim untouched');
select undo_rto_action((select (o->>'event_id')::bigint from t_x));
select pg_temp.ok((select stage from rtos where id = '00000000-0000-0000-0000-0000000000e1') = 'awaiting_receipt'
              and (select stage from rtos where id = '00000000-0000-0000-0000-0000000000e4') = 'claim', 'undo close: stages back');
select pg_temp.ok((select status = 'raised' and close_result is null from claims where rto_id = '00000000-0000-0000-0000-0000000000e1')
              and (select status = 'escalated' from claims where id = '00000000-0000-0000-0000-00000000c004'), 'undo close: claims open again');
select pg_temp.fails($q$select ticket_close('{"ticket_ref":"777","courier":"velocity"}')$q$, 'DRC_TICKET_NOT_FOUND');

rollback;
