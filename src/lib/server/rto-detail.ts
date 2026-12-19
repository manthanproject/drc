import { error } from '@sveltejs/kit';
import { db } from './supabase.ts';
import type { Rto } from '#lib/dashboard.ts';
import type { EventRow } from '#lib/history.ts';
import { isDummyItem } from '#lib/claims.ts';
import { claimThreads, ticketNoOfRef } from '#lib/ticket-mail.ts';

const COLS =
	'id, courier, carrier_name, order_no, order_name, forward_awb, rto_awb, scanned_code, payment_mode, order_value, amount_collected, ' +
	'customer_name, customer_phone10, stage, courier_status, rto_delivered_at, last_movement_at, last_event_at, last_event_text, ' +
	'last_event_location, legacy_source, scanned_at, received_on, callback_attempts, callback_outcome, reship_date, refund_state, notes, ' +
	'reship_order_no, reship_awb, reship_created_at, reship_courier_status, reship_state, media_folder_id, media_state, ' +
	'kind, return_id, return_reason, rto_reason, ndr_reason:courier_raw->>ndr_reason, vref:courier_raw->>refund_status, ' +
	'ship:courier_raw->shipping_address, disputes:courier_raw->shipment_disputes';

export interface RtoFull extends Rto {
	amount_collected: number | string | null;
	last_event_text: string | null;
	last_event_location: string | null;
	scanned_at: string | null;
	received_on?: string | null;
	callback_attempts: number;
	callback_outcome: string | null;
	reship_date: string | null;
	refund_state: 'na' | 'due' | 'done' | 'credit_due' | 'credit_done';
	notes: string | null;
	ship?: { full_address?: string | null; city?: string | null; state?: string | null; zip?: string | null } | null;
	media_folder_id: string | null;
	media_state: string;
	rto_reason?: string | null; // courier's RTO reason code, e.g. customer_refused_to_accept
	ndr_reason?: string | null; // courier's last NDR reason (fallback when rto_reason is empty)
	vref?: string | null; // customer returns: Velocity's own refund status (we never refund through Velocity)
}

export interface Item {
	id: string;
	sku: string | null;
	title: string;
	qty: number;
	is_gift: boolean;
	ready_stock_state: 'na' | 'in_stock' | 'reused';
	condition: string;
}

export interface ClaimRow {
	id: string;
	reason: string;
	status: string;
	channel: string;
	ticket_url?: string | null;
	ticket_ref: string | null;
	claimed_amount: number | string;
	deadline_at: string | null;
	raised_at: string | null;
	description: string | null;
	created_at: string;
	rto_id: string;
	expected_amount?: number | string | null;
	approved_amount?: number | string | null;
	approved_at?: string | null;
	next_follow_up_at?: string | null;
	follow_ups?: number | null;
	last_follow_up_at?: string | null;
	escalated_at?: string | null;
	close_result?: string | null;
	closed_at?: string | null;
}

export interface MediaRow {
	id: string;
	kind: string;
	drive_file_id: string;
	mime_type: string | null;
	size_bytes: number | null;
	uploaded_at: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function getRtoDetail(id: string) {
	if (!UUID.test(id)) error(404, 'RTO not found');
	const [r, items, events, claims, media] = await Promise.all([
		db().from('rtos').select(COLS).eq('id', id).maybeSingle(),
		db().from('rto_items').select('id, sku, title, qty, is_gift, ready_stock_state, condition').eq('rto_id', id).order('is_gift').order('title'),
		db().from('events').select('id, source, kind, payload, received_at').eq('rto_id', id).order('id', { ascending: false }).limit(40),
		db().from('claims').select('id, rto_id, courier, reason, status, channel, ticket_ref, ticket_url, claimed_amount, expected_amount, approved_amount, approved_at, next_follow_up_at, follow_ups, last_follow_up_at, escalated_at, close_result, closed_at, deadline_at, raised_at, description, created_at').eq('rto_id', id).order('created_at', { ascending: false }),
		db().from('rto_media').select('id, kind, drive_file_id, mime_type, size_bytes, uploaded_at').eq('rto_id', id).is('trashed_at', null).order('uploaded_at')
	]);
	if (r.error) throw new Error(`rtos: ${r.error.message}`);
	if (!r.data) error(404, 'RTO not found');
	if (items.error) throw new Error(`rto_items: ${items.error.message}`);
	if (events.error) throw new Error(`events: ${events.error.message}`);
	if (claims.error) throw new Error(`claims: ${claims.error.message}`);
	if (media.error) throw new Error(`rto_media: ${media.error.message}`);
	// Gmail threads for the claim cards (Open Gmail thread): by ticket no., else by AWB; best-effort, never blocks the page
	const rto = r.data as unknown as RtoFull;
	const cl = (claims.data ?? []) as ClaimRow[];
	const nos = [...new Set(cl.map((c) => ticketNoOfRef(c.ticket_ref)).filter(Boolean))];
	const ors = [...(nos.length ? [`ticket_no.in.(${nos.map((n) => `"${n.replace(/"/g, '')}"`).join(',')})`] : []), ...(rto.forward_awb ? [`awbs.cs.{"${rto.forward_awb.replace(/"/g, '')}"}`] : [])];
	const mail = ors.length
		? await db().from('ticket_mail').select('courier, ticket_no, thread_id, received_at, awbs').or(ors.join(',')).order('received_at', { ascending: false }).limit(50)
		: { data: [] };
	const mailThreads = claimThreads(cl, (mail.data ?? []) as Parameters<typeof claimThreads>[1], rto.forward_awb ?? null);
	const { data: set } = await db().from('settings').select('key, value').in('key', ['max_call_attempts', 'follow_up_hours']);
	const maxCalls = set?.find((s) => s.key === 'max_call_attempts');
	const followHours = Number(set?.find((s) => s.key === 'follow_up_hours')?.value) > 0 ? Number(set?.find((s) => s.key === 'follow_up_hours')?.value) : 48;
	return {
		rto,
		items: ((items.data ?? []) as Item[]).filter((i) => !isDummyItem(i)), // hide Velocity's "Pay on Delivery" line
		claims: cl,
		mailThreads,
		media: (media.data ?? []) as MediaRow[],
		events: (events.data ?? []) as EventRow[],
		maxCalls: Number(maxCalls?.value) > 0 ? Number(maxCalls?.value) : 3,
		followHours
	};
}
