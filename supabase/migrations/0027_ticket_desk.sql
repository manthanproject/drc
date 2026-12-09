-- 0027 Ticket desk (9 Dec 2026): one courier ticket number on ANY mix of parcels, then follow up or close the whole ticket.
-- 1. assign_ticket(): for every parcel, in one transaction and one undo batch:
--      no open claim, marked delivered, not scanned  → new 'mdnd' claim on the ticket (raised)
--      no open claim, moving / stuck / marked lost   → new 'lost' claim on the ticket (raised)
--      draft claim (MDND, wrong item, damaged …)      → raised on the ticket
--      raised / escalated claim on another ticket or a panel dispute → escalated to this ticket ("was …" in notes)
--      support-ticket claim with no number yet       → gets the number
--      approved claim (credit note not paid)          → gets the number (credit-note chase), stays approved
--      already on this ticket                         → left alone
--    Parcels already scanned in with no claim, or closed, are refused (DRC_TICKET_NOT_ELIGIBLE): raise those from the parcel.
-- 2. ticket_follow_up(): one follow-up logged on every open claim of the ticket (any channel), one undo batch.
-- 3. ticket_close(): close every open claim of the ticket as rejected_final / written_off (claims with money linked are
--    skipped); parcels in claim / awaiting_receipt / lost move to 'closed'. One undo batch (claim + stage restored).
-- Undo uses the existing _undo_event ops: 'ticket' (delete the new claim), 'update' (restore the claim snapshot), and a
-- claim-less stage event (restore the parcel's stage). No change to _undo_event.
begin;

create or replace function public.assign_ticket(p_args jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ref     text := regexp_replace(trim(coalesce(p_args->>'ticket_ref', '')), '^#\s*', '');
  v_num     boolean;
  v_today   date := (now() at time zone 'Asia/Kolkata')::date;
  v_day     date;
  v_at      timestamptz := now();
  v_desc    text := nullif(trim(coalesce(p_args->>'description', '')), '');
  v_batch   uuid := gen_random_uuid();
  v_courier text := nullif(trim(coalesce(p_args->>'courier', '')), '');
  v_hours   int  := coalesce((select (value #>> '{}')::int from public.settings where key = 'follow_up_hours'), 48);
  v_stamp   text := to_char(now() at time zone 'Asia/Kolkata', 'DD Mon');
  v_url     text;
  v_id      text;
  r         public.rtos%rowtype;
  c         public.claims%rowtype;
  v_reason  text;
  v_claim   uuid;
  v_action  text;
  v_before  jsonb;
  v_event   bigint;
  v_first   bigint;
  v_new     int := 0;
  v_raised  int := 0;
  v_moved   int := 0;
  v_same    int := 0;
begin
  if v_ref = '' then raise exception 'DRC_TICKET_REF_REQUIRED'; end if;
  v_num := v_ref ~ '^\d+$';
  if v_num then v_ref := '#' || v_ref; end if;
  v_ref := left(v_ref, 40);

  if coalesce(p_args->>'raised_on', '') <> '' then
    begin
      v_day := (p_args->>'raised_on')::date;
    exception when others then
      raise exception 'DRC_BAD_DATE';
    end;
    if v_day > v_today or v_day < date '2024-01-01' then raise exception 'DRC_BAD_DATE'; end if;
    if v_day < v_today then v_at := (v_day + time '12:00') at time zone 'Asia/Kolkata'; end if;
  end if;

  if jsonb_typeof(p_args->'rto_ids') is distinct from 'array' or jsonb_array_length(p_args->'rto_ids') = 0 then
    raise exception 'DRC_NO_PARCELS';
  end if;
  if jsonb_array_length(p_args->'rto_ids') > 100 then raise exception 'DRC_TOO_MANY'; end if;

  for v_id in select distinct jsonb_array_elements_text(p_args->'rto_ids') loop
    select * into r from public.rtos where id = v_id::uuid for update;
    if not found then raise exception 'DRC_NOT_FOUND'; end if;
    if r.courier is null or r.forward_awb is null then raise exception 'DRC_NO_COURIER'; end if;
    if v_courier is null then v_courier := r.courier;
    elsif v_courier <> r.courier then raise exception 'DRC_MIXED_COURIER';
    end if;
    v_url := case when v_num and r.courier = 'velocity'
                  then 'https://shipfast.freshdesk.com/support/tickets/' || substr(v_ref, 2) end;
    v_before := jsonb_build_object('stage', r.stage, 'scanned_at', r.scanned_at, 'refund_state', r.refund_state,
                  'reship_date', r.reship_date, 'callback_attempts', r.callback_attempts,
                  'callback_outcome', r.callback_outcome, 'reship_state', r.reship_state, 'notes', r.notes);

    select * into c from public.claims
     where rto_id = r.id and status in ('draft', 'raised', 'waiting', 'escalated', 'approved')
     order by created_at desc limit 1
     for update;

    if not found then
      -- a new claim straight on the ticket (same as raise_ticket)
      if r.stage = 'awaiting_receipt' and r.scanned_at is null then v_reason := 'mdnd';
      elsif r.stage in ('in_flight', 'delayed', 'lost') then v_reason := 'lost';
      else raise exception 'DRC_TICKET_NOT_ELIGIBLE %', coalesce(r.order_no, r.forward_awb);
      end if;
      insert into public.claims (rto_id, courier, channel, reason, status, ticket_ref, ticket_url, claimed_amount, raised_at, description)
      values (r.id, r.courier, 'support_ticket', v_reason, 'raised', v_ref, v_url, coalesce(r.order_value, 0), v_at, v_desc)
      returning id into v_claim;
      insert into public.events (source, rto_id, awb, kind, payload)
      values ('user', r.id, r.forward_awb, 'stage_change',
              jsonb_build_object('action', 'ticket_raised', 'from', r.stage, 'to', r.stage, 'batch', v_batch, 'before', v_before,
                'claim', jsonb_build_object('op', 'ticket', 'id', v_claim, 'reason', v_reason),
                'args', jsonb_build_object('ticket_ref', v_ref, 'reason', v_reason, 'raised_on', v_at::date, 'desk', true)))
      returning id into v_event;
      v_new := v_new + 1;

    elsif c.ticket_ref is not distinct from v_ref then
      v_same := v_same + 1;
      continue;

    else
      if c.status = 'draft' then
        update public.claims set
          status      = 'raised',
          raised_at   = v_at,
          ticket_ref  = v_ref,
          ticket_url  = coalesce(v_url, ticket_url),
          description = coalesce(v_desc, description),
          notes       = concat_ws(E'\n', notes, format('[%s] raised on ticket %s', v_stamp, v_ref))
        where id = c.id;
        v_action := 'claim_raised';
        v_raised := v_raised + 1;
      elsif c.status = 'approved' then
        update public.claims set
          ticket_ref = v_ref,
          ticket_url = v_url,
          notes      = concat_ws(E'\n', notes, format('[%s] credit note chased on ticket %s%s', v_stamp, v_ref,
                         case when c.ticket_ref is not null then ' (was ' || c.ticket_ref || ')' else '' end))
        where id = c.id;
        v_action := 'ticket_assigned';
        v_moved := v_moved + 1;
      elsif c.channel = 'support_ticket' and c.ticket_ref is null then
        update public.claims set
          ticket_ref = v_ref,
          ticket_url = v_url,
          notes      = concat_ws(E'\n', notes, format('[%s] ticket %s', v_stamp, v_ref))
        where id = c.id;
        v_action := 'ticket_assigned';
        v_moved := v_moved + 1;
      else
        update public.claims set
          status            = 'escalated',
          escalated_at      = now(),
          ticket_ref        = v_ref,
          ticket_url        = v_url,
          next_follow_up_at = now() + make_interval(hours => v_hours),
          notes             = concat_ws(E'\n', notes, format('[%s] escalated to ticket %s%s', v_stamp, v_ref,
                                case when c.ticket_ref is not null then ' (was ' || c.ticket_ref || ')' else ' (was the panel dispute)' end))
        where id = c.id;
        v_action := 'claim_escalated';
        v_moved := v_moved + 1;
      end if;
      insert into public.events (source, rto_id, awb, kind, payload)
      values ('user', r.id, r.forward_awb, 'stage_change',
              jsonb_build_object('action', v_action, 'from', r.stage, 'to', r.stage, 'batch', v_batch, 'before', v_before,
                'claim', jsonb_build_object('op', 'update', 'id', c.id, 'claim_before', public._claim_snap(c)),
                'args', jsonb_build_object('ticket_ref', v_ref, 'desk', true)))
      returning id into v_event;
    end if;

    v_first := coalesce(v_first, v_event);
  end loop;

  return jsonb_build_object('event_id', v_first, 'batch', v_batch, 'ticket_ref', v_ref, 'courier', v_courier,
                            'new', v_new, 'raised', v_raised, 'moved', v_moved, 'same', v_same,
                            'n', v_new + v_raised + v_moved);
end;
$$;

create or replace function public.ticket_follow_up(p_args jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ref     text := regexp_replace(trim(coalesce(p_args->>'ticket_ref', '')), '^#\s*', '');
  v_courier text := nullif(trim(coalesce(p_args->>'courier', '')), '');
  v_hours   int  := coalesce((select (value #>> '{}')::int from public.settings where key = 'follow_up_hours'), 48);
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

  for c in select * from public.claims
            where courier = v_courier and ticket_ref = v_ref and status in ('raised', 'waiting', 'escalated', 'approved')
            order by created_at
            for update loop
    select * into r from public.rtos where id = c.rto_id;
    update public.claims set
      follow_ups        = follow_ups + 1,
      last_follow_up_at = now(),
      next_follow_up_at = now() + make_interval(hours => v_hours)
    where id = c.id;
    insert into public.events (source, rto_id, awb, kind, payload)
    values ('user', r.id, r.forward_awb, 'stage_change',
            jsonb_build_object('action', 'claim_follow_up', 'from', r.stage, 'to', r.stage, 'batch', v_batch,
              'before', jsonb_build_object('stage', r.stage),
              'claim', jsonb_build_object('op', 'update', 'id', c.id, 'claim_before', public._claim_snap(c)),
              'args', jsonb_build_object('ticket_ref', v_ref, 'desk', true)))
    returning id into v_event;
    v_first := coalesce(v_first, v_event);
    v_n := v_n + 1;
  end loop;

  if v_n = 0 then raise exception 'DRC_TICKET_NOT_FOUND'; end if;
  return jsonb_build_object('event_id', v_first, 'batch', v_batch, 'ticket_ref', v_ref, 'n', v_n);
end;
$$;

create or replace function public.ticket_close(p_args jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ref     text := regexp_replace(trim(coalesce(p_args->>'ticket_ref', '')), '^#\s*', '');
  v_courier text := nullif(trim(coalesce(p_args->>'courier', '')), '');
  v_result  text := coalesce(nullif(p_args->>'result', ''), 'rejected_final');
  v_note    text := nullif(trim(coalesce(p_args->>'note', '')), '');
  v_stamp   text := to_char(now() at time zone 'Asia/Kolkata', 'DD Mon');
  v_batch   uuid := gen_random_uuid();
  c         public.claims%rowtype;
  r         public.rtos%rowtype;
  v_before  jsonb;
  v_event   bigint;
  v_first   bigint;
  v_n       int := 0;
  v_paid    int := 0;
  v_moved   int := 0;
begin
  if v_ref = '' then raise exception 'DRC_TICKET_REF_REQUIRED'; end if;
  if v_ref ~ '^\d+$' then v_ref := '#' || v_ref; end if;
  if v_courier is null then raise exception 'DRC_NO_COURIER'; end if;
  if v_result not in ('rejected_final', 'written_off') then raise exception 'DRC_BAD_RESULT'; end if;

  for c in select * from public.claims
            where courier = v_courier and ticket_ref = v_ref and status in ('draft', 'raised', 'waiting', 'escalated')
            order by created_at
            for update loop
    if exists (select 1 from public.credit_allocations where claim_id = c.id) then
      v_paid := v_paid + 1;
      continue;
    end if;
    select * into r from public.rtos where id = c.rto_id for update;
    v_before := jsonb_build_object('stage', r.stage, 'scanned_at', r.scanned_at, 'refund_state', r.refund_state,
                  'reship_date', r.reship_date, 'callback_attempts', r.callback_attempts,
                  'callback_outcome', r.callback_outcome, 'reship_state', r.reship_state, 'notes', r.notes);

    update public.claims set
      status            = 'closed',
      close_result      = v_result,
      closed_at         = now(),
      next_follow_up_at = null,
      notes             = concat_ws(E'\n', notes, format('[%s] %s on ticket %s%s', v_stamp,
                            case v_result when 'rejected_final' then 'rejected (final)' else 'written off' end, v_ref,
                            coalesce(': ' || v_note, '')))
    where id = c.id;
    insert into public.events (source, rto_id, awb, kind, payload)
    values ('user', r.id, r.forward_awb, 'stage_change',
            jsonb_build_object('action', 'claim_closed', 'from', r.stage, 'to', r.stage, 'batch', v_batch, 'before', v_before,
              'claim', jsonb_build_object('op', 'update', 'id', c.id, 'claim_before', public._claim_snap(c)),
              'args', jsonb_strip_nulls(jsonb_build_object('ticket_ref', v_ref, 'result', v_result, 'note', v_note, 'desk', true))))
    returning id into v_event;
    v_first := coalesce(v_first, v_event);
    v_n := v_n + 1;

    -- the parcel never came (or came wrong): it leaves the claim / not-received lists
    if r.stage in ('claim', 'awaiting_receipt', 'lost') then
      update public.rtos set stage = 'closed' where id = r.id;
      insert into public.events (source, rto_id, awb, kind, payload)
      values ('user', r.id, r.forward_awb, 'stage_change',
              jsonb_build_object('action', 'ticket_closed', 'from', r.stage, 'to', 'closed', 'batch', v_batch, 'before', v_before,
                'args', jsonb_build_object('ticket_ref', v_ref, 'desk', true)));
      v_moved := v_moved + 1;
    end if;
  end loop;

  if v_n = 0 and v_paid = 0 then raise exception 'DRC_TICKET_NOT_FOUND'; end if;
  return jsonb_build_object('event_id', v_first, 'batch', v_batch, 'ticket_ref', v_ref, 'n', v_n, 'skipped_paid', v_paid, 'parcels_closed', v_moved);
end;
$$;

revoke all on function public.assign_ticket(jsonb) from public, anon, authenticated;
revoke all on function public.ticket_follow_up(jsonb) from public, anon, authenticated;
revoke all on function public.ticket_close(jsonb) from public, anon, authenticated;
grant execute on function public.assign_ticket(jsonb) to service_role;
grant execute on function public.ticket_follow_up(jsonb) to service_role;
grant execute on function public.ticket_close(jsonb) to service_role;

commit;
