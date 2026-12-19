-- 0031 Emails count as follow-ups (19 Dec 2026).
-- The DRC Mail Relay already saves every courier email in ticket_mail, ours ('out') and theirs ('in'). Now:
--   * OUR email to Velocity / Shiprocket = a follow-up on every open claim it is about: same courier, and the email's
--     ticket no. is the claim's, or OUR OWN text (subject + reply, quoted history cut) names the parcel's AWB.
--     follow_ups +1, last_follow_up_at = sent time, next_follow_up_at = sent time + follow_up_hours.
--   * THEIR reply that only says "in progress / under investigation / update" pauses the reminder the same 48 h
--     (no follow-up counted). A reply that asks us for something (needs_reply), rejects, approves or closes does not:
--     those must show up as work.
--   * Only mails newer than the claim's last follow-up (and than its raise) count, so a mail never counts twice.
-- Nothing else changes: no status, no money, no stage. Events are source 'system' (never undone by the Undo button).
begin;

create or replace function public.mail_follow_up(p_ids text[])
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hours int := coalesce((select (value #>> '{}')::int from public.settings where key = 'follow_up_hours'), 48);
  m       public.ticket_mail%rowtype;
  c       record;
  v_text  text;
  v_out   int := 0;
  v_in    int := 0;
begin
  if p_ids is null or cardinality(p_ids) = 0 then return jsonb_build_object('followed_up', 0, 'paused', 0); end if;

  for m in select * from public.ticket_mail
            where gmail_id = any(p_ids)
              and (direction = 'out' or kind in ('in_progress', 'update'))
            order by received_at loop
    v_text := upper(coalesce(m.subject, '') || ' ' || coalesce(m.body, ''));

    for c in select cl.id, cl.follow_ups, cl.ticket_ref, cl.last_follow_up_at, cl.next_follow_up_at, cl.raised_at,
                    r.id as rto_id, r.forward_awb, r.stage
               from public.claims cl
               join public.rtos r on r.id = cl.rto_id
              where cl.courier = m.courier
                and cl.status in ('raised', 'waiting', 'escalated', 'approved')
                and cl.raised_at is not null
                and m.received_at > greatest(cl.raised_at, coalesce(cl.last_follow_up_at, '-infinity'::timestamptz))
                and (
                  (m.ticket_no is not null and regexp_replace(coalesce(cl.ticket_ref, ''), '\D', '', 'g') = m.ticket_no)
                  or (r.forward_awb ~ '^[A-Za-z0-9]{8,20}$' and v_text ~ ('\m' || upper(r.forward_awb) || '\M'))
                  or (r.rto_awb ~ '^[A-Za-z0-9]{8,20}$' and v_text ~ ('\m' || upper(r.rto_awb) || '\M'))
                )
              for update of cl loop
      if m.direction = 'out' then
        update public.claims set
          follow_ups        = follow_ups + 1,
          last_follow_up_at = m.received_at,
          next_follow_up_at = m.received_at + make_interval(hours => v_hours)
        where id = c.id;
        insert into public.events (source, rto_id, awb, kind, payload)
        values ('system', c.rto_id, c.forward_awb, 'mail_follow_up',
                jsonb_build_object('claim_id', c.id, 'n', c.follow_ups + 1, 'courier', m.courier, 'ticket_no', m.ticket_no,
                                   'gmail_id', m.gmail_id, 'thread_id', m.thread_id, 'subject', left(coalesce(m.subject, ''), 160),
                                   'sent_at', m.received_at));
        v_out := v_out + 1;
      elsif coalesce(c.next_follow_up_at, '-infinity'::timestamptz) < m.received_at + make_interval(hours => v_hours) then
        update public.claims set next_follow_up_at = m.received_at + make_interval(hours => v_hours) where id = c.id;
        insert into public.events (source, rto_id, awb, kind, payload)
        values ('system', c.rto_id, c.forward_awb, 'mail_reply_wait',
                jsonb_build_object('claim_id', c.id, 'courier', m.courier, 'ticket_no', m.ticket_no, 'kind', m.kind,
                                   'gmail_id', m.gmail_id, 'thread_id', m.thread_id, 'received_at', m.received_at,
                                   'next', m.received_at + make_interval(hours => v_hours)));
        v_in := v_in + 1;
      end if;
    end loop;
  end loop;

  return jsonb_build_object('followed_up', v_out, 'paused', v_in);
end;
$$;

revoke all on function public.mail_follow_up(text[]) from public, anon, authenticated;
grant execute on function public.mail_follow_up(text[]) to service_role;

commit;

-- one-time catch-up: the courier emails of the last 3 days (safe to run again: a mail never counts twice)
select public.mail_follow_up(array(select gmail_id from public.ticket_mail
                                    where received_at > now() - interval '3 days' order by received_at));
