// Ticket desk (9 Dec 2026): put one courier ticket number on any mix of parcels, then track every ticket.
// Pure, tested. The SQL side is public.assign_ticket / ticket_follow_up / ticket_close (0027).
import { DAY, num, orderLabel, dateShort, isNonDropy, lastMove, eventText, type Rto, type Rules } from './dashboard.ts';
import { dateLong, dateTimeLong, carrierShort, claimReasonLabel, placeText, isPendingRef } from './claims.ts';
import { cleanTicketRef } from './tickets.ts';
import { mailState, ticketNoOfRef, type MailRow, type TicketMailState } from './ticket-mail.ts';

export type DeskCourier = 'velocity' | 'shiprocket';
export const COURIERS: DeskCourier[] = ['velocity', 'shiprocket'];
export const OPEN_CLAIM = new Set(['draft', 'raised', 'waiting', 'escalated', 'approved']);
const LIVE = new Set(['raised', 'waiting', 'escalated']);
/** Closed because the courier paid. A rejected or written-off claim may still go on a new ticket when somebody types it in. */
export const isPaidClaim = (c: { status: string; close_result?: string | null }): boolean =>
	c.status === 'closed' && (c.close_result === 'credited_full' || c.close_result === 'short_paid_accepted');
const HOUR = 3_600_000;
const ms = (iso: string | null | undefined) => {
	const t = iso ? Date.parse(iso) : NaN;
	return Number.isNaN(t) ? null : t;
};

// ---------- 1. what was pasted ----------

/**
 * Order numbers / AWBs from pasted text: '#Dropy-2567Z, 7D144215501 (#Dropy-9860M)' → ['2567Z', '7D144215501', '9860M'].
 * A token needs 3+ digits (skips words, '48h', dates like 3–5). Upper-cased, de-duplicated, at most 150.
 */
export function parseTokens(text: string): string[] {
	const out: string[] = [];
	const seen = new Set<string>();
	for (const raw of String(text ?? '').split(/[\s,;|/]+/)) {
		const t = raw.replace(/[^A-Za-z0-9-]/g, '').replace(/^-+|-+$/g, '').replace(/^dropy-?/i, '').toUpperCase();
		if (!t || (t.match(/\d/g) ?? []).length < 3 || t.length > 40) continue;
		if (seen.has(t)) continue;
		seen.add(t);
		out.push(t);
		if (out.length >= 150) break;
	}
	return out;
}

// ---------- 2. what DRC will do with each parcel ----------

export interface DeskClaim {
	id: string;
	rto_id: string;
	courier?: string | null;
	reason: string;
	status: string;
	channel?: string | null;
	ticket_ref: string | null;
	ticket_url?: string | null;
	claimed_amount?: number | string | null;
	expected_amount?: number | string | null;
	approved_amount?: number | string | null;
	raised_at?: string | null;
	created_at?: string | null;
	closed_at?: string | null;
	close_result?: string | null;
	next_follow_up_at?: string | null;
	last_follow_up_at?: string | null;
	follow_ups?: number | null;
	escalated_at?: string | null;
}

export type PlanAction = 'new_mdnd' | 'new_lost' | 'raise_draft' | 'move' | 'add_ref' | 'credit_chase' | 'same' | 'skip';

export interface PlanRow {
	rtoId: string;
	courier: DeskCourier | null;
	label: string; // '#2567Z'
	orderName: string; // '#Dropy-2567Z'
	awb: string;
	carrier: string; // 'DTDC'
	amount: number;
	action: PlanAction;
	/** what DRC will do, in plain words */
	what: string;
	/** claim reason the ticket text uses: mdnd, lost, wrong_product, damaged, missing_items … */
	reason: string;
	ok: boolean; // false = will be left out
	/** marked delivered (mdnd), last movement (lost), our scan (wrong / damaged) */
	at: string | null;
	lastText: string | null;
	lastPlace: string | null;
	claimStatus: string | null;
	claimTicket: string | null;
}

const STUCK_STAGES = new Set(['in_flight', 'delayed', 'lost']);

/** `paid`: the claim on this parcel the courier has already paid, when there is no open one. */
export function planRow(r: Rto, open: DeskClaim | null, ticketRef: string, courier: DeskCourier | null, paid: DeskClaim | null = null): PlanRow {
	const ref = cleanTicketRef(ticketRef);
	const base = {
		rtoId: r.id,
		courier: r.courier,
		label: orderLabel(r),
		orderName: isNonDropy(r) || !r.order_no ? String(r.order_no ?? r.forward_awb ?? '') : `#Dropy-${r.order_no}`,
		awb: r.forward_awb ?? '',
		carrier: carrierShort(r.carrier_name),
		amount: num(open?.claimed_amount) || num(r.order_value),
		lastText: eventText(r.last_event_text),
		lastPlace: placeText(r.last_event_location),
		claimStatus: open?.status ?? null,
		claimTicket: open?.ticket_ref ?? null
	};
	const moved = lastMove(r);
	const skip = (what: string): PlanRow => ({ ...base, action: 'skip', what, reason: open?.reason ?? '', ok: false, at: null });

	if (!r.courier || !r.forward_awb) return skip('Old sheet record with no courier: nothing to raise');
	if (courier && r.courier !== courier) return skip(`Booked on ${r.courier === 'velocity' ? 'Velocity' : 'Shiprocket'}: raise it on that courier's ticket`);

	if (!open) {
		if (paid) return skip(`Already paid${paid.ticket_ref ? ` on ticket ${paid.ticket_ref}` : ''}: nothing to claim`);
		if (r.stage === 'awaiting_receipt' && !r.scanned_at)
			return { ...base, action: 'new_mdnd', what: 'New not-received claim on this ticket', reason: 'mdnd', ok: true, at: r.rto_delivered_at };
		if (STUCK_STAGES.has(r.stage))
			return {
				...base, action: 'new_lost', reason: 'lost', ok: true, at: moved === null ? null : new Date(moved).toISOString(),
				what: r.stage === 'lost' ? 'New lost claim (courier says lost)' : 'New lost claim (stuck, not delivered back)'
			};
		if (r.scanned_at) return skip('Already scanned in: raise wrong / damaged from the parcel page first');
		return skip(r.stage === 'closed' ? 'Closed: nothing to claim' : 'Nothing to claim on this parcel');
	}

	const at = open.reason === 'mdnd' ? r.rto_delivered_at : open.reason === 'lost' ? (moved === null ? null : new Date(moved).toISOString()) : r.scanned_at ?? r.rto_delivered_at;
	if (ref && open.ticket_ref === ref) return { ...base, action: 'same', what: 'Already on this ticket', reason: open.reason, ok: false, at };
	if (open.status === 'draft')
		return { ...base, action: 'raise_draft', what: `${claimReasonLabel(open.reason)} draft → raised on this ticket`, reason: open.reason, ok: true, at };
	if (open.status === 'approved')
		return { ...base, action: 'credit_chase', what: `Approved, credit note not paid → chase it on this ticket${open.ticket_ref ? ` (was ${open.ticket_ref})` : ''}`, reason: 'credit', ok: true, at };
	if (open.channel === 'support_ticket' && (!open.ticket_ref || isPendingRef(open.ticket_ref)))
		return { ...base, action: 'add_ref', what: `${claimReasonLabel(open.reason)} claim gets this ticket number`, reason: open.reason, ok: true, at };
	return {
		...base, action: 'move', reason: open.reason, ok: true, at,
		what: `${claimReasonLabel(open.reason)} claim → escalated to this ticket (was ${open.ticket_ref ?? 'the panel dispute'})`
	};
}

/** The parcel(s) a token points at: exact AWB first, else every parcel with that order no. */
export function matchToken<T extends Pick<Rto, 'id' | 'forward_awb' | 'order_no'>>(token: string, rtos: T[]): T[] {
	const t = token.toUpperCase();
	const byAwb = rtos.filter((r) => (r.forward_awb ?? '').toUpperCase() === t);
	if (byAwb.length) return byAwb;
	return rtos.filter((r) => (r.order_no ?? '').toUpperCase() === t);
}

// ---------- 3. the text to paste ----------

const inrFmt = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const rs = (n: number) => `₹${inrFmt.format(Math.round(n))}`;
const SIGN = ['', 'Team Dropy | Dropy.in | support@dropy.in'];

type Section = 'not_received' | 'lost' | 'wrong' | 'credit';
const sectionOf = (reason: string): Section =>
	reason === 'mdnd' ? 'not_received' : reason === 'lost' ? 'lost' : reason === 'credit' ? 'credit' : 'wrong';
const SECTIONS: Record<Section, { title: string; ask: string; subject: string }> = {
	not_received: {
		subject: 'RTO marked delivered, not received',
		title: 'Marked "Return - Delivered", but never reached our warehouse',
		ask: "Please share the courier's signed POD for each, or settle them as lost."
	},
	lost: { subject: 'RTO stuck / lost', title: 'Stuck or marked lost, not returned to our warehouse', ask: 'Please trace and deliver them back, or settle them as lost.' },
	wrong: {
		subject: 'Wrong / damaged product in RTO',
		title: 'Came back with a different / damaged / missing product (unboxing videos with the AWB label are available)',
		ask: 'Please review and approve these claims.'
	},
	credit: { subject: 'Approved claims, credit note not issued', title: 'Approved by Velocity, but no credit note issued yet', ask: 'Please issue the credit notes for these.' }
};

function lineFor(x: PlanRow, i: number): string {
	const s = sectionOf(x.reason);
	let when = '';
	if (s === 'not_received') when = x.at ? ` | marked delivered ${dateTimeLong(x.at)}` : '';
	else if (s === 'lost') when = x.at ? ` | last update ${dateLong(x.at)}${x.lastText ? ` "${x.lastText}"` : ''}` : '';
	else if (s === 'wrong') when = ` | ${claimReasonLabel(x.reason).toLowerCase()}`;
	return `${i}. ${x.orderName} | AWB ${x.awb} (${x.carrier})${when} | ${rs(x.amount)}`;
}

/** New ticket: one block per kind, each with its one request. Never names the company. */
export function deskTicketText(rows: PlanRow[]): { subject: string; body: string } {
	const use = rows.filter((r) => r.ok);
	const kinds = (['not_received', 'lost', 'wrong', 'credit'] as Section[]).filter((k) => use.some((r) => sectionOf(r.reason) === k));
	const n = use.length;
	const subject =
		n === 1
			? `${SECTIONS[sectionOf(use[0].reason)].subject}: AWB ${use[0].awb} | ${use[0].orderName}`
			: `${kinds.map((k) => SECTIONS[k].subject).join(' / ')}: ${n} shipments`;
	const out: string[] = ['Hi Team,'];
	for (const k of kinds) {
		out.push('', `${SECTIONS[k].title}:`);
		use.filter((r) => sectionOf(r.reason) === k).forEach((r, i) => out.push(lineFor(r, i + 1)));
		out.push(SECTIONS[k].ask);
	}
	out.push(...SIGN);
	return { subject, body: out.join('\n') };
}

/** Follow-up on an existing ticket: one request, the open AWBs only. */
export function followUpText(t: Pick<TicketSummary, 'ref' | 'raisedAt' | 'parcels'>): string {
	const open = t.parcels.filter((p) => p.open);
	const reasons = new Set(open.map((p) => (p.status === 'approved' ? 'credit' : p.reason)));
	const ask =
		reasons.size === 1 && reasons.has('credit')
			? 'Please issue the credit notes for these.'
			: reasons.has('mdnd') || reasons.has('lost')
				? "Please share the courier's signed POD for each, or settle them as lost."
				: 'Please review and approve these claims.';
	return [
		'Hi Team,',
		isPendingRef(t.ref)
			? `Following up on the ticket we raised${t.raisedAt ? ` on ${dateLong(t.raisedAt)}` : ''} (its number has not reached us). No resolution yet for:`
			: `Following up on ticket ${t.ref}${t.raisedAt ? ` (raised ${dateLong(t.raisedAt)})` : ''}. No resolution yet for:`,
		...open.map((p) => `${p.awb} (${p.orderName})`),
		ask,
		...SIGN
	].join('\n');
}

// ---------- 4. every ticket, for the list ----------

export interface TicketParcel {
	claimId: string;
	rtoId: string;
	label: string;
	orderName: string;
	awb: string;
	carrier: string;
	reason: string;
	status: string;
	closeResult: string | null;
	open: boolean; // raised / waiting / escalated / approved
	amount: number;
	raisedAt: string | null;
	scannedAt: string | null; // the parcel turned up and was scanned in (a not-received claim then no longer applies)
}

export type TicketState = 'reply_now' | 'replied' | 'follow_now' | 'waiting' | 'credit_due' | 'closed';

export interface TicketSummary {
	key: string; // 'velocity|#129615'
	courier: DeskCourier;
	ref: string;
	url: string | null;
	parcels: TicketParcel[];
	openN: number;
	approvedN: number;
	closedN: number;
	/** at stake on the open claims (expected / approved, else claimed) */
	value: number;
	raisedAt: string | null;
	lastFollowAt: string | null;
	followUps: number;
	nextFollowAt: number | null;
	state: TicketState;
	/** the courier's emails on this ticket (admin@dropy.in), null when none came in yet */
	mail: TicketMailState | null;
}

const STATE_ORDER: Record<TicketState, number> = { reply_now: 0, replied: 1, follow_now: 2, waiting: 3, credit_due: 4, closed: 5 };

export function buildTicketDesk(claims: DeskClaim[], rtos: Rto[], rules: Rules, now: number, mail: MailRow[] = []): TicketSummary[] {
	const mailBy = new Map<string, MailRow[]>();
	for (const m of mail) if (m.ticket_no) mailBy.set(`${m.courier}|${m.ticket_no}`, [...(mailBy.get(`${m.courier}|${m.ticket_no}`) ?? []), m]);
	const byId = new Map(rtos.map((r) => [r.id, r]));
	const groups = new Map<string, TicketSummary>();
	for (const c of claims) {
		if (!c.ticket_ref || (c.courier !== 'velocity' && c.courier !== 'shiprocket')) continue;
		const key = `${c.courier}|${c.ticket_ref}`;
		let g = groups.get(key);
		if (!g) {
			g = {
				key, courier: c.courier, ref: c.ticket_ref, url: c.ticket_url ?? null, parcels: [], openN: 0, approvedN: 0, closedN: 0, value: 0,
				raisedAt: null, lastFollowAt: null, followUps: 0, nextFollowAt: null, state: 'closed', mail: null
			};
			groups.set(key, g);
		}
		const r = byId.get(c.rto_id);
		const isOpen = OPEN_CLAIM.has(c.status) && c.status !== 'draft';
		const amount = num(c.approved_amount) || num(c.expected_amount) || num(c.claimed_amount) || num(r?.order_value);
		g.parcels.push({
			claimId: c.id, rtoId: c.rto_id, label: r ? orderLabel(r) : c.rto_id.slice(0, 6), orderName: r && r.order_no && !isNonDropy(r) ? `#Dropy-${r.order_no}` : String(r?.order_no ?? ''),
			awb: r?.forward_awb ?? '', carrier: carrierShort(r?.carrier_name), reason: c.reason, status: c.status, closeResult: c.close_result ?? null,
			open: isOpen, amount, raisedAt: c.raised_at ?? null, scannedAt: r?.scanned_at ?? null
		});
		if (!g.url && c.ticket_url) g.url = c.ticket_url;
		// the ticket's date: when each claim joined it (a claim moved here from another ticket / a panel dispute: escalated_at)
		const joined = c.status === 'approved' ? null : c.escalated_at ?? c.raised_at ?? null;
		if (joined && (!g.raisedAt || joined < g.raisedAt)) g.raisedAt = joined;
		if (c.last_follow_up_at && (!g.lastFollowAt || c.last_follow_up_at > g.lastFollowAt)) g.lastFollowAt = c.last_follow_up_at;
		g.followUps = Math.max(g.followUps, c.follow_ups ?? 0);
		if (c.status === 'closed' || c.status === 'rejected') g.closedN++;
		else if (c.status === 'approved') {
			g.approvedN++;
			g.value += amount;
		} else if (isOpen) {
			g.openN++;
			g.value += amount;
			const next = ms(c.next_follow_up_at) ?? (ms(c.raised_at) === null ? null : ms(c.raised_at)! + rules.followHours * HOUR);
			if (next !== null && (g.nextFollowAt === null || next < g.nextFollowAt)) g.nextFollowAt = next;
		}
	}
	const out = [...groups.values()];
	for (const g of out) {
		if (!g.raisedAt) g.raisedAt = claims.filter((c) => `${c.courier}|${c.ticket_ref}` === g.key).map((c) => c.raised_at ?? '').filter(Boolean).sort()[0] ?? null;
		const m = mailBy.get(`${g.courier}|${ticketNoOfRef(g.ref)}`);
		g.mail = m?.length ? mailState(m, now) : null;
		// the latest email either way (their reply, or ours sent from Gmail) restarts the follow-up clock
		const lastMail = g.mail?.messages.find((r) => r.kind !== 'ack');
		const lastAt = lastMail ? Date.parse(lastMail.received_at) : null;
		if (g.openN && lastAt !== null && g.nextFollowAt !== null && lastAt + rules.followHours * HOUR > g.nextFollowAt) g.nextFollowAt = lastAt + rules.followHours * HOUR;
		const live = g.openN > 0 || g.approvedN > 0;
		g.state =
			live && g.mail?.needsReply ? 'reply_now'
			: live && g.mail?.unseen ? 'replied'
			: g.openN ? (g.nextFollowAt !== null && g.nextFollowAt <= now ? 'follow_now' : 'waiting')
			: g.approvedN ? 'credit_due' : 'closed';
		g.parcels.sort((a, b) => Number(b.open) - Number(a.open) || b.amount - a.amount);
	}
	return out.sort(
		(a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state] || (a.nextFollowAt ?? Infinity) - (b.nextFollowAt ?? Infinity) || (b.raisedAt ?? '').localeCompare(a.raisedAt ?? '')
	);
}

export function ticketStateLabel(t: TicketSummary, now: number): { label: string; tone: 'bad' | 'warn' | 'ok' | 'mute' } {
	const who = t.courier === 'velocity' ? 'Velocity' : 'Shiprocket';
	switch (t.state) {
		case 'reply_now': {
			const k = t.mail?.lastIn?.kind;
			if (k === 'closed') return { label: `Closed by ${who}: reopen`, tone: 'bad' };
			const by = t.mail?.replyBy ?? null;
			const h = by === null ? null : Math.max(0, Math.floor((by - now) / HOUR));
			return { label: h === null ? 'Reply needed' : h < 1 ? 'Reply within the hour' : `Reply in ${h}h`, tone: 'bad' };
		}
		case 'replied':
			return { label: `${who} replied`, tone: 'warn' };
		case 'follow_now':
			return { label: 'Follow up now', tone: 'bad' };
		case 'waiting': {
			const d = t.nextFollowAt === null ? null : Math.ceil((t.nextFollowAt - now) / DAY);
			return { label: d === null ? 'Waiting' : d <= 1 ? 'Follow up tomorrow' : `Follow up in ${d} d`, tone: 'warn' };
		}
		case 'credit_due':
			return { label: 'Approved · credit due', tone: 'ok' };
		default:
			return { label: 'Closed', tone: 'mute' };
	}
}

const STATUS_WORD: Record<string, string> = {
	raised: 'Raised', waiting: 'Waiting', escalated: 'Escalated', approved: 'Approved', draft: 'Draft', rejected: 'Rejected'
};
const CLOSE_WORD: Record<string, string> = {
	credited_full: 'Paid', short_paid_accepted: 'Paid (short)', rejected_final: 'Rejected', written_off: 'Written off', withdrawn: 'Withdrawn'
};
export const parcelStatus = (p: TicketParcel): string =>
	p.status === 'closed'
		? CLOSE_WORD[p.closeResult ?? ''] ?? 'Closed'
		: p.scannedAt && (p.reason === 'mdnd' || p.reason === 'lost') && LIVE.has(p.status)
			? `Arrived ${dateShort(p.scannedAt)}: withdraw`
			: STATUS_WORD[p.status] ?? p.status;

/** Is the open-claims set still live (anything to follow up or close)? */
export const hasLive = (t: TicketSummary) => t.parcels.some((p) => LIVE.has(p.status));
