// TAT board (Home, 9 Dec 2026): what must be raised with the courier before its 48 h dispute window closes.
// Velocity counts 48 h from the courier's "Return - Delivered" scan (rto_delivered_at), not from our scan.
// The window comes from settings.dispute_window_days (2). Pure, tested.
import { DAY, num, orderLabel, isNonDropy, isSheetOnly, mdndWaitHours, type Claim, type Rto, type Rules } from './dashboard.ts';
import { carrierShort, claimReasonLabel } from './claims.ts';

const HOUR = 3_600_000;
/** "Missed the window" only counts parcels delivered in the last 30 days. */
export const MISSED_DAYS = 30;
const OPEN = new Set(['draft', 'raised', 'waiting', 'approved', 'escalated']);
const ms = (iso: string | null | undefined) => {
	const t = iso ? Date.parse(iso) : NaN;
	return Number.isNaN(t) ? null : t;
};

export type TatPhase = 'check' | 'raise';

export interface TatRow {
	key: string;
	rtoId: string;
	claimId: string | null;
	label: string; // '#3296B'
	carrier: string; // 'DTDC'
	what: string; // 'Not received' / 'Wrong product'
	reason: string; // 'mdnd' / claim reason
	at: string; // courier's delivered scan (or our scan when the courier gave no date)
	deadline: number;
	amount: number;
	/** check: wait for the parcel / look in the warehouse first · raise: raise the dispute now */
	phase: TatPhase;
}

export interface Tat {
	rows: TatRow[];
	/** past the window, still nothing raised: these go on one courier ticket (Ticket desk), one ticket per courier */
	missed: { n: number; value: number; awbs: string[]; byCourier: { courier: 'velocity' | 'shiprocket'; n: number; value: number; awbs: string[] }[] };
}

/** One courier dispute window, in ms (settings dispute_window_days, Velocity = 2 days). */
export const tatMs = (rules: Rules) => Math.max(1, rules.windowDays) * DAY;

type TatClaim = Pick<Claim, 'id' | 'rto_id' | 'reason' | 'status' | 'close_result'>;

export function buildTat(rtos: Rto[], claims: TatClaim[], rules: Rules, now: number): Tat {
	const win = tatMs(rules);
	const open = new Map<string, TatClaim>();
	for (const c of claims) if (OPEN.has(c.status)) open.set(c.rto_id, c);
	// a parcel whose claim is closed (paid, or written off) is settled: never ask again (same rule as needsAction)
	const settled = new Set(claims.filter((c) => c.status === 'closed' && c.close_result && c.close_result !== 'withdrawn').map((c) => c.rto_id));
	const rows: TatRow[] = [];
	const missed: Tat['missed'] = { n: 0, value: 0, awbs: [], byCourier: [] };
	const miss = (r: Rto, t: number) => {
		if (now - t > MISSED_DAYS * DAY) return; // older than a month: hopeless with the courier, Home's lists still show it
		missed.n++;
		missed.value += num(r.order_value);
		if (r.forward_awb) missed.awbs.push(r.forward_awb);
		let g = missed.byCourier.find((x) => x.courier === r.courier);
		if (!g) missed.byCourier.push((g = { courier: r.courier!, n: 0, value: 0, awbs: [] }));
		g.n++;
		g.value += num(r.order_value);
		if (r.forward_awb) g.awbs.push(r.forward_awb);
	};

	for (const r of rtos) {
		if (!r.courier || isSheetOnly(r) || isNonDropy(r) || r.kind === 'customer_return' || settled.has(r.id)) continue;
		const c = open.get(r.id);

		// 1. marked delivered, never scanned, nothing raised yet
		if (!c && r.stage === 'awaiting_receipt' && !r.scanned_at && r.reship_state !== 'pending') {
			const t = ms(r.rto_delivered_at);
			if (t === null) continue; // no courier date: Home's "not received" list handles it
			const deadline = t + win;
			if (deadline <= now) {
				miss(r, t);
				continue;
			}
			rows.push({
				key: `m-${r.id}`, rtoId: r.id, claimId: null, label: orderLabel(r), carrier: carrierShort(r.carrier_name),
				what: 'Not received', reason: 'mdnd', at: r.rto_delivered_at!, deadline, amount: num(r.order_value),
				phase: now - t < mdndWaitHours(r, rules) * HOUR ? 'check' : 'raise'
			});
			continue;
		}

		// 2. a draft claim (wrong item, damaged, missing, MDND) not raised yet: the window runs from the courier's delivered scan
		if (c && c.status === 'draft') {
			const t = ms(r.rto_delivered_at) ?? ms(r.scanned_at ?? null);
			if (t === null) continue;
			const deadline = t + win;
			if (deadline <= now) {
				miss(r, t);
				continue;
			}
			rows.push({
				key: `c-${c.id}`, rtoId: r.id, claimId: c.id, label: orderLabel(r), carrier: carrierShort(r.carrier_name),
				what: claimReasonLabel(c.reason) === 'MDND' ? 'Not received' : claimReasonLabel(c.reason), reason: c.reason,
				at: (r.rto_delivered_at ?? r.scanned_at)!, deadline, amount: num(r.order_value), phase: 'raise'
			});
		}
	}

	rows.sort((a, b) => a.deadline - b.deadline || b.amount - a.amount);
	missed.byCourier.sort((a, b) => (a.courier === 'velocity' ? -1 : b.courier === 'velocity' ? 1 : 0));
	return { rows, missed };
}

/** '31h left', '4h 20m left', '45m left'. */
export function leftText(deadline: number, now: number): string {
	const m = Math.max(0, Math.floor((deadline - now) / 60_000));
	if (m < 60) return `${m}m left`;
	const h = Math.floor(m / 60);
	return h < 10 ? `${h}h ${String(m % 60).padStart(2, '0')}m left` : `${h}h left`;
}

/** Red under 12 h, amber under 24 h. */
export const leftTone = (deadline: number, now: number): 'bad' | 'warn' | 'ok' =>
	deadline - now < 12 * HOUR ? 'bad' : deadline - now < 24 * HOUR ? 'warn' : 'ok';

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** '8 Dec, 9:52 pm' in IST. */
export function whenShort(iso: string | null | undefined): string {
	const t = ms(iso);
	if (t === null) return '';
	const d = new Date(t + 5.5 * HOUR);
	const h = d.getUTCHours();
	return `${d.getUTCDate()} ${MON[d.getUTCMonth()]}, ${((h + 11) % 12) + 1}:${String(d.getUTCMinutes()).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}
