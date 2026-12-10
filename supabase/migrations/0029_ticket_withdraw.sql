-- 0029 Withdraw arrived parcels on a courier ticket (10 Dec 2026). A ticket often covers several "not received" /
-- "lost" parcels; when some of them turn up and are scanned in, their claims no longer apply. One call withdraws
-- the ones the Tickets page lists (all on this ticket, scanned in, not-received or lost, still open, no money linked)
-- as one batch, so a single Undo puts them all back. The parcels' stages are not touched: the scan already set them.
begin;

create or replace function public.ticket_withdraw_arrived(p_args jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ref     text := regexp_replace(trim(coalesce(p_args->>'ticket_ref', '')), '^#\s*', '');
  v_courier text := nullif(trim(coalesce(p_args->>'courier', '')), '');
  v_ids     uuid[];
  v_stamp   text := to_char(now() at time zone 'Asia/Kolkata', 'DD Mon');
  v_batch   uuid := gen_random_uuid();
  c         public.claims%rowtype;
  r         public.rtos%rowtype;
  v_event   bigint;
  v_first   bigint;
  v_n       int := 0;
begin
  if v_ref = '' then raise exception 'DRC_TICKET_REF_REQUIRED'; end if;
  if v_ref ~ '^\d+$' then v_ref := '#' || v_ref; end if;
  if v_courier is null then raise exception 'DRC_NO_COURIER'; end if;
  begin
    v_ids := array(select jsonb_array_elements_text(coalesce(p_args->'claim_ids', '[]'::jsonb))::uuid);
  exception when others then
    raise exception 'DRC_BAD_INPUT';
  end;
  if coalesce(array_length(v_ids, 1), 0) = 0 then raise exception 'DRC_NOTHING_TO_WITHDRAW'; end if;
  if array_length(v_ids, 1) > 100 then raise exception 'DRC_TOO_MANY'; end if;

  for c in select * from public.claims
            where id = any(v_ids) and courier = v_courier and ticket_ref = v_ref
              and reason in ('mdnd', 'lost') and status in ('draft', 'raised', 'waiting', 'escalated')
            order by created_at
            for update loop
    select * into r from public.rtos where id = c.rto_id for update;
    if r.scanned_at is null then continue; end if;
    if exists (select 1 from public.credit_allocations where claim_id = c.id) then continue; end if;

    update public.claims set
      status            = 'closed',
      close_result      = 'withdrawn',
      closed_at         = now(),
      next_follow_up_at = null,
      notes             = concat_ws(E'\n', notes, format('[%s] withdrawn: parcel arrived (scanned %s), ticket %s', v_stamp,
                            to_char(r.scanned_at at time zone 'Asia/Kolkata', 'DD Mon'), v_ref))
    where id = c.id;
    insert into public.events (source, rto_id, awb, kind, payload)
    values ('user', r.id, r.forward_awb, 'stage_change',
            jsonb_build_object('action', 'claim_withdrawn', 'from', r.stage, 'to', r.stage, 'batch', v_batch,
              'before', jsonb_build_object('stage', r.stage),
              'claim', jsonb_build_object('op', 'update', 'id', c.id, 'claim_before', public._claim_snap(c)),
              'args', jsonb_build_object('ticket_ref', v_ref, 'note', 'parcel arrived', 'desk', true)))
    returning id into v_event;
    v_first := coalesce(v_first, v_event);
    v_n := v_n + 1;
  end loop;

  if v_n = 0 then raise exception 'DRC_NOTHING_TO_WITHDRAW'; end if;
  return jsonb_build_object('event_id', v_first, 'batch', v_batch, 'ticket_ref', v_ref, 'n', v_n);
end;
$$;

revoke all on function public.ticket_withdraw_arrived(jsonb) from public, anon, authenticated;
grant execute on function public.ticket_withdraw_arrived(jsonb) to service_role;

commit;
