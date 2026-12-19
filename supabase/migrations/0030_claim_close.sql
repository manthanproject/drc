-- 0030 Close ONE claim as rejected (final) / written off from the parcel page (19 Dec 2026).
-- Same rules as ticket_close() (0027), but for a single claim, with or without a ticket number:
--   * only open claims (draft / raised / waiting / escalated / rejected); approved ones stay (money expected)
--   * refused when money is linked (DRC_HAS_CREDIT): that claim is paid, not rejected
--   * a parcel that never came (stage claim / awaiting_receipt / lost) moves to Closed, like ticket_close
--   * one undo batch (claim_closed + ticket_closed events, same shapes as 0027, so _undo_event restores both)
begin;

create or replace function public.claim_close(p_claim uuid, p_args jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result  text := coalesce(nullif(p_args->>'result', ''), 'rejected_final');
  v_note    text := nullif(trim(coalesce(p_args->>'note', '')), '');
  v_stamp   text := to_char(now() at time zone 'Asia/Kolkata', 'DD Mon');
  v_batch   uuid := gen_random_uuid();
  c         public.claims%rowtype;
  r         public.rtos%rowtype;
  v_before  jsonb;
  v_event   bigint;
  v_moved   boolean := false;
begin
  if v_result not in ('rejected_final', 'written_off') then raise exception 'DRC_BAD_RESULT'; end if;
  select * into c from public.claims where id = p_claim for update;
  if not found then raise exception 'DRC_NOT_FOUND'; end if;
  if c.status not in ('draft', 'raised', 'waiting', 'escalated', 'rejected') then raise exception 'DRC_CLAIM_NOT_OPEN'; end if;
  if exists (select 1 from public.credit_allocations where claim_id = c.id) then raise exception 'DRC_HAS_CREDIT'; end if;

  select * into r from public.rtos where id = c.rto_id for update;
  v_before := jsonb_build_object('stage', r.stage, 'scanned_at', r.scanned_at, 'refund_state', r.refund_state,
                'reship_date', r.reship_date, 'callback_attempts', r.callback_attempts,
                'callback_outcome', r.callback_outcome, 'reship_state', r.reship_state, 'notes', r.notes);

  update public.claims set
    status            = 'closed',
    close_result      = v_result,
    closed_at         = now(),
    next_follow_up_at = null,
    notes             = concat_ws(E'\n', notes, format('[%s] %s%s%s', v_stamp,
                          case v_result when 'rejected_final' then 'rejected (final)' else 'written off' end,
                          case when c.ticket_ref is not null then ' on ticket ' || c.ticket_ref else '' end,
                          coalesce(': ' || v_note, '')))
  where id = c.id;
  insert into public.events (source, rto_id, awb, kind, payload)
  values ('user', r.id, r.forward_awb, 'stage_change',
          jsonb_build_object('action', 'claim_closed', 'from', r.stage, 'to', r.stage, 'batch', v_batch, 'before', v_before,
            'claim', jsonb_build_object('op', 'update', 'id', c.id, 'claim_before', public._claim_snap(c)),
            'args', jsonb_strip_nulls(jsonb_build_object('ticket_ref', c.ticket_ref, 'result', v_result, 'note', v_note, 'single', true))))
  returning id into v_event;

  if r.stage in ('claim', 'awaiting_receipt', 'lost') then
    update public.rtos set stage = 'closed' where id = r.id;
    insert into public.events (source, rto_id, awb, kind, payload)
    values ('user', r.id, r.forward_awb, 'stage_change',
            jsonb_build_object('action', 'ticket_closed', 'from', r.stage, 'to', 'closed', 'batch', v_batch, 'before', v_before,
              'args', jsonb_strip_nulls(jsonb_build_object('ticket_ref', c.ticket_ref, 'single', true))));
    v_moved := true;
  end if;

  return jsonb_build_object('event_id', v_event, 'batch', v_batch, 'claim_id', c.id, 'status', 'closed',
                            'result', v_result, 'parcel_closed', v_moved);
end;
$$;

revoke all on function public.claim_close(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.claim_close(uuid, jsonb) to service_role;

commit;
