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
insert into public.rtos (id, courier, forward_awb, order_no, order_value, stage, payment_mode, courier_status, rto_delivered_at) values
 ('00000000-0000-0000-0000-0000000033a1','shiprocket','A33','3301',1200,'awaiting_receipt','prepaid','rto_delivered', now() - interval '1 day'),
 ('00000000-0000-0000-0000-0000000033a2','velocity','B33','3302',900,'awaiting_receipt','cod','rto_delivered', now() - interval '1 day'),
 ('00000000-0000-0000-0000-0000000033a3','velocity','C33','3303',900,'awaiting_receipt','cod','rto_delivered', now() - interval '1 day');

-- new claims: video + collage + the label shot at full size
select create_rto_claim('00000000-0000-0000-0000-0000000033a1', '{"reason":"wrong","scanned":true,"media":[{"kind":"unboxing_video","drive_file_id":"v"},{"kind":"collage","drive_file_id":"c"},{"kind":"label","drive_file_id":"l"}]}');
select pg_temp.ok((select stage = 'claim' from rtos where id = '00000000-0000-0000-0000-0000000033a1'), 'video + collage + full-size label makes the claim');
select pg_temp.ok((select count(*) = 3 from rto_media where rto_id = '00000000-0000-0000-0000-0000000033a1' and kind in ('unboxing_video', 'collage', 'label')), 'label saved as its own media row');
-- a label photo does not stand in for the collage
select pg_temp.fails($q$select create_rto_claim('00000000-0000-0000-0000-0000000033a2', '{"reason":"wrong","media":[{"kind":"unboxing_video","drive_file_id":"v"},{"kind":"label","drive_file_id":"l"}]}')$q$, 'DRC_MEDIA_REQUIRED collage');
-- the old way (before 15 Oct) still works, and a half set is still refused
select pg_temp.fails($q$select create_rto_claim('00000000-0000-0000-0000-0000000033a2', '{"reason":"wrong","media":[{"kind":"unboxing_video","drive_file_id":"v"},{"kind":"front","drive_file_id":"f"}]}')$q$, 'DRC_MEDIA_REQUIRED back,label');
select create_rto_claim('00000000-0000-0000-0000-0000000033a2', '{"reason":"wrong","media":[{"kind":"unboxing_video","drive_file_id":"v"},{"kind":"front","drive_file_id":"f"},{"kind":"back","drive_file_id":"b"},{"kind":"label","drive_file_id":"l"}]}');
select pg_temp.ok((select stage = 'claim' from rtos where id = '00000000-0000-0000-0000-0000000033a2'), 'old front/back/label claim still accepted');
-- video + collage without the label (phone lost it): still fine
select create_rto_claim('00000000-0000-0000-0000-0000000033a3', '{"reason":"damaged","media":[{"kind":"unboxing_video","drive_file_id":"v"},{"kind":"collage","drive_file_id":"c"}]}');
select pg_temp.ok((select stage = 'claim' from rtos where id = '00000000-0000-0000-0000-0000000033a3'), 'video + collage alone still enough');
rollback;
\echo 0033 OK
