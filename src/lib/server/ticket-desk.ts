import { error } from '@sveltejs/kit';
import { db } from './supabase.ts';
import { fail, UUID } from './actions.ts';
import { rtosByIds, settings } from './rto-data.ts';
import { cleanTicketRef } from '#lib/tickets.ts';
import { isPendingRef } from '#lib/claims.ts';
import {
	parseTokens, matchToken, planRow, deskTicketText, buildTicketDesk, isPaidClaim, OPEN_CLAIM,
	type DeskClaim, type DeskCourier, type PlanRow
} from '#lib/ticket-desk.ts';
import type { Rto } from '#lib/dashboard.ts';
import { adoptThreadMail, ticketNoOfRef, type MailKind, type MailRow } from '#lib/ticket-mail.ts';
import { markSeen } from './ticket-mail.ts';

const MAIL_COLS = 'gmail_id, thread_id, courier, ticket_no, direction, sender, subject, received_at, body, kind, awb_rows, awbs, reply_by, seen_at';
const DAY = 86_400_000;

/** A courier ticket seen in admin@dropy.in that is not on any DRC claim yet, but names DRC parcels. */
export interface OtherTicket {
	key: string;
	courier: 'velocity' | 'shiprocket';
	ticketNo: string;
	threadId: string;
	subject: string | null;
	lastAt: string;
	awbs: string[]; // the DRC parcels it names
	labels: string[]; // '#5942'
	kind: MailKind; // latest inbound email
	gist: string; // its first words
}

export async function mailFor(nos: string[]): Promise<MailRow[]> {
	const out: MailRow[] = [];
	for (let i = 0; i < nos.length; i += 300) {
		const { data, error: e } = await db().from('ticket_mail').select(MAIL_COLS).in('ticket_no', nos.slice(i, i + 300)).order('received_at', { ascending: false }).limit(4000);
		if (e) throw new Error(`ticket_mail: ${e.message}`);
		out.push(...((data ?? []) as unknown as MailRow[]));
	}
	// replies Velocity filed under a new ticket no. in the same thread count for the DRC ticket
	const threads = [...new Set(out.map((r) => r.thread_id))];
	const more: MailRow[] = [];
	for (let i = 0; i < threads.length; i += 150) {
		const { data, error: e } = await db().from('ticket_mail').select(MAIL_COLS).in('thread_id', threads.slice(i, i + 150)).order('received_at', { ascending: false }).limit(4000);
		if (e) throw new Error(`ticket_mail: ${e.message}`);
		more.push(...((data ?? []) as unknown as MailRow[]));
	}
	return [...out, ...adoptThreadMail(out, more, new Set(nos))];
}

/** Courier tickets in email (last 21 days) that DRC does not know, when they name a DRC parcel. */
async function otherTickets(known: Set<string>, knownThreads: Set<string>, now: number): Promise<OtherTicket[]> {
	const { data, error: e } = await db().from('ticket_mail').select('gmail_id, thread_id, courier, ticket_no, subject, received_at, awbs, kind')
		.eq('direction', 'in').not('ticket_no', 'is', null).gte('received_at', new Date(now - 21 * DAY).toISOString()).order('received_at', { ascending: false }).limit(2000);
	if (e) throw new Error(`ticket_mail: ${e.message}`);
	const groups = new Map<string, OtherTicket & { all: Set<string> }>();
	const lastId = new Map<string, string>(); // group → gmail_id of its newest email
	for (const m of (data ?? []) as { gmail_id: string; thread_id: string; courier: 'velocity' | 'shiprocket'; ticket_no: string; subject: string | null; received_at: string; awbs: string[] | null; kind: MailKind }[]) {
		const key = `${m.courier}|${m.ticket_no}`;
		if (known.has(key) || knownThreads.has(`${m.courier}|${m.thread_id}`)) continue; // a reply on a DRC ticket's thread
		let g = groups.get(key);
		if (!g) {
			groups.set(key, (g = { key, courier: m.courier, ticketNo: m.ticket_no, threadId: m.thread_id, subject: m.subject, lastAt: m.received_at, awbs: [], labels: [], kind: m.kind, gist: '', all: new Set() }));
			lastId.set(key, m.gmail_id);
		}
		for (const a of m.awbs ?? []) g.all.add(a);
	}
	const every = [...new Set([...groups.values()].flatMap((g) => [...g.all]))];
	if (!every.length) return [];
	const hit = new Map<string, string>();
	for (let i = 0; i < every.length; i += 300) {
		const { data: r, error: e2 } = await db().from('rtos').select('forward_awb, order_no').in('forward_awb', every.slice(i, i + 300));
		if (e2) throw new Error(`rtos: ${e2.message}`);
		for (const x of r ?? []) hit.set(String(x.forward_awb).toUpperCase(), `#${x.order_no}`);
	}
	const out = [...groups.values()]
		.map(({ all, ...g }) => ({ ...g, awbs: [...all].filter((a) => hit.has(a)), labels: [...all].filter((a) => hit.has(a)).map((a) => hit.get(a)!) }))
		.filter((g) => g.awbs.length)
		.slice(0, 30);
	if (out.length) {
		const { data: b } = await db().from('ticket_mail').select('gmail_id, body').in('gmail_id', out.map((g) => lastId.get(g.key)!));
		const body = new Map((b ?? []).map((x) => [x.gmail_id as string, String(x.body ?? '')]));
		for (const g of out) g.gist = (body.get(lastId.get(g.key)!) ?? '').replace(/\s+/g, ' ').trim().slice(0, 400);
	}
	return out;
}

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
	const now = Date.now();
	const nos = [...new Set(claims.map((x) => ticketNoOfRef(x.ticket_ref)).filter(Boolean))];
	const [rtos, mail] = await Promise.all([rtosByIds([...new Set(claims.map((x) => x.rto_id))]), mailFor(nos)]);
	const tickets = buildTicketDesk(claims, rtos, s.rules, now, mail);
	for (const t of tickets) if (t.mail) t.mail.messages = t.mail.messages.slice(0, 12); // page weight
	const others = await otherTickets(new Set(tickets.map((t) => `${t.courier}|${ticketNoOfRef(t.ref)}`)), new Set(mail.map((m) => `${m.courier}|${m.thread_id}`)), now);
	return { tickets, others, followHours: s.rules.followHours, now };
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
	const paid = new Map<string, DeskClaim>();
	if (rtos.length) {
		const c = await db().from('claims').select(CLAIM_COLS).in('rto_id', rtos.map((r) => r.id)).in('status', [...OPEN_CLAIM, 'closed']).order('created_at', { ascending: true });
		if (c.error) throw new Error(`claims: ${c.error.message}`);
		for (const x of (c.data ?? []) as unknown as DeskClaim[]) { // newest wins
			if (OPEN_CLAIM.has(x.status)) open.set(x.rto_id, x);
			else if (isPaidClaim(x)) paid.set(x.rto_id, x);
		}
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
			rows.push(planRow(r, open.get(r.id) ?? null, ref, courier, paid.get(r.id) ?? null));
		}
	}
	const text = deskTicketText(rows);
	return { courier, rows, notFound, subject: text.subject, body: text.body };
}

/** '9001 pending' only stood in for the number that comes now: take it away, so assign_ticket() adds the number instead of escalating. */
async function takePending(rtoIds: string[]): Promise<{ id: string; ticket_ref: string }[]> {
	const { data, error: e } = await db().from('claims').select('id, ticket_ref').in('rto_id', rtoIds).eq('channel', 'support_ticket').in('status', [...OPEN_CLAIM]).ilike('ticket_ref', '% pending');
	if (e) throw new Error(`claims: ${e.message}`);
	const held = (data ?? []) as { id: string; ticket_ref: string }[];
	if (!held.length) return [];
	const { error: e2 } = await db().from('claims').update({ ticket_ref: null }).in('id', held.map((c) => c.id));
	if (e2) throw new Error(`claims: ${e2.message}`);
	return held;
}
async function putPendingBack(held: { id: string; ticket_ref: string }[]) {
	for (const c of held) await db().from('claims').update({ ticket_ref: c.ticket_ref }).eq('id', c.id).is('ticket_ref', null);
}
/** Undo reads the claim as it was before: with the stand-in, not without a number. */
async function undoToPending(held: { id: string; ticket_ref: string }[], firstEvent: number | null, batch: string) {
	if (!held.length || !firstEvent) return;
	const { data } = await db().from('events').select('id, payload').gte('id', firstEvent).eq('payload->>batch', batch);
	for (const ev of (data ?? []) as { id: number; payload: { claim?: { id?: string; claim_before?: Record<string, unknown> } } }[]) {
		const claim = ev.payload.claim;
		const was = held.find((h) => h.id === claim?.id);
		if (!was || !claim?.claim_before) continue;
		const payload = { ...ev.payload, claim: { ...claim, claim_before: { ...claim.claim_before, ticket_ref: was.ticket_ref } } };
		const { error: e } = await db().from('events').update({ payload }).eq('id', ev.id);
		if (e) console.error('undo to pending', e.message); // the number is saved; only Undo would leave it empty
	}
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
	const waiting = isPendingRef(ref) ? [] : await takePending(ids);
	const { data, error: e } = await db().rpc('assign_ticket', { p_args: args });
	if (e) {
		await putPendingBack(waiting);
		const m = e.message.match(/DRC_TICKET_NOT_ELIGIBLE (\S+)/);
		if (m) error(409, `#${m[1]} cannot go on a ticket (scanned in or closed). Press Check again`);
		fail(e.message);
	}
	await undoToPending(waiting, data.event_id, data.batch);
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
	await markSeen(courier!, ticketNoOfRef(ref));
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
	await markSeen(courier!, ticketNoOfRef(ref));
	return data as { event_id: number | null; n: number; skipped_paid: number; parcels_closed: number; ticket_ref: string };
}

/** Withdraw the listed claims on this ticket whose parcels have since been scanned in (one batch, one Undo). */
export async function withdrawArrived(raw: unknown) {
	const b = obj(raw);
	const ref = cleanTicketRef(b.ticket_ref);
	const courier = courierOf(b.courier);
	if (!ref || !courier) error(400, 'Ticket and courier are needed');
	const ids = Array.isArray(b.claim_ids) ? b.claim_ids.filter((x): x is string => typeof x === 'string' && UUID.test(x)) : [];
	if (!ids.length) error(400, 'No parcels to withdraw');
	if (ids.length > 100) error(400, 'At most 100 parcels at a time');
	const { data, error: e } = await db().rpc('ticket_withdraw_arrived', { p_args: { ticket_ref: ref, courier, claim_ids: ids } });
	if (e) fail(e.message);
	return data as { event_id: number; n: number; ticket_ref: string };
}
