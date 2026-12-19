import { db } from './supabase.ts';
import { DEFAULT_RULES, missingClaimRtoIds, num, type Claim, type Rto, type Rules } from '#lib/dashboard.ts';

const RTO_COLS =
	'id, courier, carrier_name, order_no, order_name, forward_awb, rto_awb, scanned_code, payment_mode, order_value, amount_collected, ' +
	'customer_name, customer_phone10, stage, courier_status, rto_delivered_at, last_movement_at, last_event_at, last_event_text, last_event_location, legacy_source, ' +
	'reship_order_no, reship_awb, reship_created_at, reship_courier_status, reship_state, scanned_at, media_folder_id, refund_state, ' +
	'kind, return_id, return_reason, disputes:courier_raw->shipment_disputes';

const PAGE = 1000; // PostgREST max rows per request

/**
 * Every RTO (paged). Customer returns (kind 'customer_return') are left out unless asked for (Scan, Ready Stock),
 * except a return in claim: it is listed with the claims. Returns never get MDND.
 */
export async function allRtos(opts: { returns?: boolean } = {}): Promise<Rto[]> {
	const out: Rto[] = [];
	for (let from = 0; ; from += PAGE) {
		let q = db().from('rtos').select(RTO_COLS);
		// a customer return with a claim (wrong item / damage on the return leg) belongs in the claim lists
		if (!opts.returns) q = q.or('kind.eq.rto,stage.eq.claim');
		const { data, error } = await q.order('id').range(from, from + PAGE - 1);
		if (error) throw new Error(`rtos: ${error.message}`);
		out.push(...((data ?? []) as unknown as Rto[]));
		if (!data || data.length < PAGE) return out;
	}
}

/**
 * Parcels that allRtos() leaves out (a customer return still in flight / waiting / scanned) but that hold an open claim.
 * Home, Claims and Money need their order no. and AWB for that claim. Kept apart from allRtos() so they never count as RTOs
 * in the stage tiles or the RTO lists. One small query, only when such a claim exists.
 */
export async function claimOnlyRtos(have: Rto[], claims: { rto_id: string; status: string }[]): Promise<Rto[]> {
	return rtosByIds(missingClaimRtoIds(have, claims));
}

/** Parcels by id, any kind or stage (e.g. a closed delivery claim's parcel that a credit note paid). */
export async function rtosByIds(ids: string[]): Promise<Rto[]> {
	const out: Rto[] = [];
	for (let i = 0; i < ids.length; i += 200) {
		const { data, error } = await db().from('rtos').select(RTO_COLS).in('id', ids.slice(i, i + 200));
		if (error) throw new Error(`rtos (claims): ${error.message}`);
		out.push(...((data ?? []) as unknown as Rto[]));
	}
	return out;
}

async function allClaims(): Promise<Claim[]> {
	const [c, m] = await Promise.all([
		db().from('claims').select('id, rto_id, reason, status, deadline_at, approved_at, raised_at, channel, ticket_ref, next_follow_up_at, follow_ups, last_follow_up_at, close_result'),
		db().from('claim_money').select('claim_id, outstanding')
	]);
	if (c.error) throw new Error(`claims: ${c.error.message}`);
	if (m.error) throw new Error(`claim_money: ${m.error.message}`);
	const owed = new Map((m.data ?? []).map((x) => [x.claim_id as string, x.outstanding]));
	return (c.data ?? []).map((x) => ({ ...(x as Omit<Claim, 'outstanding'>), outstanding: owed.get(x.id as string) ?? 0 }));
}

export type LastSync = { ok?: boolean; at?: string; error?: string } | null;

export async function settings(): Promise<{ rules: Rules; lastSync: LastSync; srSync: LastSync; ledgerImportAt: string | null }> {
	const { data, error } = await db()
		.from('settings')
		.select('key, value')
		.in('key', ['mdnd_hours', 'delayed_days', 'dispute_window_days', 'stuck_days', 'follow_up_hours', 'mdnd_hours_dtdc', 'velocity_last_sync', 'shiprocket_last_sync', 'ledger_last_import']);
	if (error) throw new Error(`settings: ${error.message}`);
	const get = (k: string) => data?.find((s) => s.key === k)?.value;
	const pos = (v: unknown, d: number) => (num(v) > 0 ? num(v) : d);
	return {
		rules: {
			mdndHours: pos(get('mdnd_hours'), DEFAULT_RULES.mdndHours),
			delayedDays: pos(get('delayed_days'), DEFAULT_RULES.delayedDays),
			windowDays: pos(get('dispute_window_days'), DEFAULT_RULES.windowDays),
			stuckDays: pos(get('stuck_days'), DEFAULT_RULES.stuckDays),
			followHours: pos(get('follow_up_hours'), DEFAULT_RULES.followHours),
			mdndHoursDtdc: pos(get('mdnd_hours_dtdc'), DEFAULT_RULES.mdndHoursDtdc)
		},
		lastSync: (get('velocity_last_sync') as LastSync) ?? null,
		srSync: (get('shiprocket_last_sync') as LastSync) ?? null,
		ledgerImportAt: ((get('ledger_last_import') as { at?: string } | undefined)?.at as string | undefined) ?? null
	};
}

/** Read-only snapshot for Dashboard and All RTOs. No writes anywhere. */
export async function loadSnapshot() {
	const [rtos, claims, s] = await Promise.all([allRtos(), allClaims(), settings()]);
	const claimRtos = await claimOnlyRtos(rtos, claims);
	return { rtos, claimRtos, claims, rules: s.rules, lastSync: s.lastSync, srSync: s.srSync, ledgerImportAt: s.ledgerImportAt, now: Date.now() };
}
