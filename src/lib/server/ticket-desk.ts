import { error } from '@sveltejs/kit';
import { db } from './supabase.ts';
import { fail, UUID } from './actions.ts';
import { rtosByIds, settings } from './rto-data.ts';
import { cleanTicketRef } from '#lib/tickets.ts';
import {
	parseTokens, matchToken, planRow, deskTicketText, buildTicketDesk, OPEN_CLAIM,
	type DeskClaim, type DeskCourier, type PlanRow
} from '#lib/ticket-desk.ts';
import type { Rto } from '#lib/dashboard.ts';

const RTO_COLS =
	'id, courier, carrier_name, order_no, order_name, forward_awb, rto_awb, scanned_code, payment_mode, order_value, customer_name, customer_phone10, ' +
	'stage, courier_status, rto_delivered_at, last_movement_at, last_event_at, last_event_text, last_event_location, legacy_source, scanned_at, kind, reship_state';
const CLAIM_COLS =
	'id, rto_id, courier, reason, status, channel, ticket_ref, ticket_url, claimed_amount, expected_amount, approved_amount, raised_at, created_at, ' +
	'closed_at, close_result, next_follow_up_at, last_follow_up_at, follow_ups, escalated_at';

const courierOf = (v: unknown): DeskCourier | null => (v === 'velocity' || v === 'shiprocket' ? v : null);
const obj = (raw: unknown) => (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;

/** Every ticket DRC knows (claims with a ticket no.), newest work first. Read only. */
export async function loadDesk() {
	const [c, s] = await Promise.all([db().from('claims').select(CLAIM_COLS).not('ticket_ref', 'is', null).limit(2000), settings()]);
	if (c.error) throw new Error(`claims: ${c.error.message}`);
	const claims = (c.data ?? []) as unknown as DeskClaim[];
	const rtos = await rtosByIds([...new Set(claims.map((x) => x.rto_id))]);
	const now = Date.now();
	return { tickets: buildTicketDesk(claims, rtos, s.rules, now), followHours: s.rules.followHours, now };
}

/** Pasted order nos / AWBs → what DRC will do with each parcel. {text, courier?, ticket_ref?} → {courier, rows, notFound, subject, body} */
export async function checkTicket(raw: unknown) {
	const b = obj(raw);
	const tokens = parseTokens(String(b.text ?? ''));
	if (!tokens.length) error(400, 'Paste at least one order no. or AWB');
	const list = tokens.join(',');
	const { data, error: e } = await db().from('rtos').select(RTO_COLS).or(`forward_awb.in.(${list}),order_no.in.(${list})`).limit(500);
	if (e) throw new Error(`rtos: ${e.message}`);
	const rtos = (data ?? []) as unknown as Rto[];

	const open = new Map<string, DeskClaim>();
	if (rtos.length) {
		const c = await db().from('claims').select(CLAIM_COLS).in('rto_id', rtos.map((r) => r.id)).in('status', [...OPEN_CLAIM]).order('created_at', { ascending: true });
		if (c.error) throw new Error(`claims: ${c.error.message}`);
		for (const x of (c.data ?? []) as unknown as DeskClaim[]) open.set(x.rto_id, x); // newest wins
	}

	const ref = cleanTicketRef(b.ticket_ref);
	// the courier is the one asked for, else the courier of the first parcel found
	const courier = courierOf(b.courier) ?? (rtos.find((r) => r.courier)?.courier ?? null);
	const rows: PlanRow[] = [];
	const notFound: string[] = [];
	const seen = new Set<string>();
	for (const t of tokens) {
		const hits = matchToken(t, rtos);
		if (!hits.length) {
			notFound.push(t);
			continue;
		}
		for (const r of hits) {
			if (seen.has(r.id)) continue;
			seen.add(r.id);
			rows.push(planRow(r, open.get(r.id) ?? null, ref, courier));
		}
	}
	const text = deskTicketText(rows);
	return { courier, rows, notFound, subject: text.subject, body: text.body };
}

/** Put one ticket no. on the parcels. {courier, ticket_ref, rto_ids[], raised_on?, description?} → assign_ticket() result */
export async function assignTicket(raw: unknown) {
	const b = obj(raw);
	const ids = Array.isArray(b.rto_ids) ? [...new Set(b.rto_ids.filter((x): x is string => typeof x === 'string' && UUID.test(x)))] : [];
	if (!ids.length) error(400, 'No parcel to put on the ticket');
	if (ids.length > 100) error(400, 'Up to 100 parcels per ticket');
	const ref = cleanTicketRef(b.ticket_ref);
	if (!ref) error(400, 'Type the ticket number');
	const args: Record<string, unknown> = { rto_ids: ids, ticket_ref: ref };
	const courier = courierOf(b.courier);
	if (courier) args.courier = courier;
	if (typeof b.raised_on === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.raised_on)) args.raised_on = b.raised_on;
	if (typeof b.description === 'string' && b.description.trim()) args.description = b.description.trim().slice(0, 12000);
	const { data, error: e } = await db().rpc('assign_ticket', { p_args: args });
	if (e) {
		const m = e.message.match(/DRC_TICKET_NOT_ELIGIBLE (\S+)/);
		if (m) error(409, `#${m[1]} cannot go on a ticket (scanned in or closed). Press Check again`);
		fail(e.message);
	}
	return data as { event_id: number | null; n: number; new: number; raised: number; moved: number; same: number; ticket_ref: string; courier: string };
}

/** Log one follow-up on every open claim of the ticket. {courier, ticket_ref} */
export async function followTicket(raw: unknown) {
	const b = obj(raw);
	const ref = cleanTicketRef(b.ticket_ref);
	const courier = courierOf(b.courier);
	if (!ref || !courier) error(400, 'Ticket and courier are needed');
	const { data, error: e } = await db().rpc('ticket_follow_up', { p_args: { ticket_ref: ref, courier } });
	if (e) fail(e.message);
	return data as { event_id: number; n: number; ticket_ref: string };
}

/** Close every open claim of the ticket. {courier, ticket_ref, result: rejected_final | written_off, note?} */
export async function closeTicket(raw: unknown) {
	const b = obj(raw);
	const ref = cleanTicketRef(b.ticket_ref);
	const courier = courierOf(b.courier);
	if (!ref || !courier) error(400, 'Ticket and courier are needed');
	const result = b.result === 'written_off' ? 'written_off' : 'rejected_final';
	const note = typeof b.note === 'string' ? b.note.trim().slice(0, 500) : '';
	const { data, error: e } = await db().rpc('ticket_close', { p_args: { ticket_ref: ref, courier, result, note } });
	if (e) fail(e.message);
	return data as { event_id: number | null; n: number; skipped_paid: number; parcels_closed: number; ticket_ref: string };
}
