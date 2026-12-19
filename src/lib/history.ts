// Human wording for the events log (RTO detail → History). Pure, tested.
import { BUCKETS, bucketOfStage, dateShort, disputeStatus, disputeType, inr } from './dashboard.ts';
import { reasonOf } from './claims.ts';
import { rupees } from './money.ts';

export interface EventRow {
	id: number;
	source: string;
	kind: string | null;
	payload: any;
	received_at: string;
}

const ACTION: Record<string, string> = {
	received_call: 'Received OK, to call customer',
	ready_stock: 'Ready Stock',
	reship: 'Re-ship',
	hold: 'Hold',
	close: 'Closed',
	call_no_answer: 'Call: no answer',
	reship_confirm: 'Confirmed received (was re-shipped)',
	reship_reject: 'Re-ship was from new stock',
	migrate_store_credit: 'Store credit moved to Ready Stock',
	not_arrived: 'Marked NOT arrived (back to courier tracking)'
};

const stageName = (s: unknown) => (typeof s === 'string' ? BUCKETS[bucketOfStage(s)]?.label ?? s : '');
const WHO: Record<string, string> = { user: 'Staff', system: 'DRC', velocity: 'Velocity', shiprocket: 'Shiprocket' };
const courierWord = (s: unknown) => String(s ?? '').replace(/_/g, ' ');

export function describe(e: EventRow): { text: string; who: string; muted: boolean } {
	const p = e.payload ?? {};
	const who = WHO[e.source] ?? e.source;
	switch (e.kind) {
		case 'stage_change': {
			let text = ACTION[p.action] ?? `Moved to ${stageName(p.to)}`;
			if (p.action === 'claim') {
				const n = Number(p.claim?.n_items ?? 0), k = Number(p.claim?.n_restock ?? 0);
				text = `RTO claim: ${reasonOf(p.claim?.reason)?.label ?? 'claim'}${n ? ` (${n} item${n > 1 ? 's' : ''})` : ''}, saved as Draft${k ? ` · ${k} item${k > 1 ? 's' : ''} to Ready Stock` : ''}`;
			}
			if (p.action === 'stock_reuse') text = `Re-used 1 × ${p.args?.item ?? 'item'}${p.args?.order_no ? ` in #${p.args.order_no}` : ''} (${p.args?.unit ?? '?'} of ${p.args?.qty ?? '?'})`;
			if (p.action === 'money_done') text = p.args?.money === 'credit_done' ? 'Store credit given' : 'Refund done';
			if (p.action === 'ticket_raised') {
				const n = Number(p.args?.parcels ?? 1);
				text = `Courier ticket ${p.args?.ticket_ref ?? ''} raised: ${p.args?.reason === 'mdnd' ? 'not received' : 'lost or stuck'}${n > 1 ? ` (${n} parcels on this ticket)` : ''}`;
			}
			if (p.action === 'claim_follow_up') {
				const n = Number(p.args?.n ?? 1);
				const nth = n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`;
				text = `Followed up (${nth} time)${p.args?.ticket_ref ? ` on ticket ${p.args.ticket_ref}` : ''}`;
			}
			if (p.action === 'claim_escalated') text = `Rejected dispute escalated${p.args?.ticket_ref ? ` (ticket ${p.args.ticket_ref})` : ''}`;
			if (p.action === 'claim_withdrawn') text = p.claim?.claim_before?.status === 'draft' ? 'Draft claim discarded' : 'Claim withdrawn';
			if (p.action === 'claim_approved') text = `Claim approved${p.args?.amount ? ` (${inr(Number(p.args.amount))})` : ''}`;
			if (p.action === 'claim_credited')
				text = `Credit ${p.args?.ticket_ref ?? ''} ${rupees(Number(p.args?.amount ?? 0))} received, ${p.args?.created ? 'claim created from the credit note and closed' : 'claim closed'}${p.args?.result === 'short_paid_accepted' ? ' (short-paid)' : ''}`;
			if (p.action === 'cn_set_aside')
				text = `Credit note ${p.args?.ticket_ref ?? ''} paid ${rupees(Number(p.args?.amount ?? 0))} for this parcel${p.args?.status === 'lost' ? ' as lost' : ''}, but we have it back: set aside, not a claim (Velocity may take it back)`;
			if (p.action === 'claim_raised') text = `Claim marked raised${p.args?.ticket_ref ? ` (ref ${p.args.ticket_ref})` : ''}`;
			if ((p.action === 'ready_stock' || p.action === 'close') && p.args?.money) {
				const MONEY: Record<string, string> = { refund: 'refund', credit: 'store credit', replacement: 'replacement sent', none: 'no refund' };
				text += `${p.action === 'close' ? ' · not resellable' : ''} · ${MONEY[p.args.money] ?? p.args.money}`;
			}
			if (p.action === 'reship' && p.args?.reship_date) text += ` on ${dateShort(p.args.reship_date + 'T12:00:00Z')}`;
			if (p.args?.scanned) text = 'Scanned · ' + text;
			if (p.args?.note) text += ` — ${p.args.note}`;
			return { text: p.undone ? `${text} (undone)` : text, who, muted: !!p.undone };
		}
		case 'undo':
			return { text: `Undo, back to ${stageName(p.restored_stage)}`, who, muted: false };
		case 'mail_follow_up': {
			const n = Number(p.n ?? 1);
			const nth = n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`;
			const to = p.courier === 'shiprocket' ? 'Shiprocket' : 'Velocity';
			return { text: `Followed up by email to ${to} (${nth} time)${p.ticket_no ? ` on ticket ${p.ticket_no}` : ''}${p.subject ? `: "${p.subject}"` : ''}`, who: 'Gmail', muted: false };
		}
		case 'mail_reply_wait': {
			const from = p.courier === 'shiprocket' ? 'Shiprocket' : 'Velocity';
			const what = p.kind === 'in_progress' ? 'it is in progress' : 'an update';
			return { text: `${from} replied with ${what}${p.ticket_no ? ` on ticket ${p.ticket_no}` : ''}: next follow-up ${p.next ? dateShort(p.next) : 'in 2 days'}`, who: from, muted: true };
		}
		case 'manual_stage':
			return { text: `Moved to ${stageName(p.to)}${p.why ? ` (${p.why})` : ''}`, who: 'Staff (SQL)', muted: false };
		case 'status_change':
			return { text: `Courier: ${courierWord(p.from)} → ${courierWord(p.to)}`, who, muted: false };
		case 'first_seen':
			return { text: `First seen as ${courierWord(p.status)}`, who, muted: false };
		case 'sheet_backfill':
			return { text: 'Imported from the old Return Orders sheet', who: 'DRC', muted: false };
		case 'reship_found':
			return { text: `Re-ship #${p.reship_order_no} found (${courierWord(p.reship_courier_status)})`, who, muted: false };
		case 'reship_withdrawn':
			return { text: `Re-ship #${p.reship_order_no} no longer counts (cancelled or changed)`, who, muted: false };
		case 'dispute_update': {
			const to = disputeStatus(p.to).label;
			const kind = String(p.type ?? '').toUpperCase() === 'MDND' ? 'MDND' : disputeType(p.type);
			return { text: p.from ? `Velocity dispute (${kind}): ${disputeStatus(p.from).label} → ${to}` : `Velocity dispute (${kind}) seen: ${to}`, who: 'Velocity', muted: false };
		}
		case 'stock_backfill':
			return { text: `Old Ready Stock: ${p.items ?? ''} item(s) listed as In stock`, who: 'DRC', muted: true };
		case 'received_on_set':
			return { text: `Arrived date set to ${dateShort(p.to + 'T12:00:00Z')} (was ${dateShort(p.from + 'T12:00:00Z')}; scanned ${dateShort(p.scan_day + 'T12:00:00Z')})`, who, muted: false };
		case 'scan_cleared':
			return { text: `Today's scan cleared, back to ${stageName(p.restored_stage)}${p.undone ? ` (${p.undone} change${p.undone === 1 ? '' : 's'} undone)` : ''}`, who, muted: false };
		case 'test_reset':
			return { text: `Test scans cleared, back to ${stageName(p.restored_stage)}`, who: 'Staff (SQL)', muted: true };
		case 'unknown_parcel':
			return { text: `Saved as unknown parcel (scanned ${p.code ?? '—'})`, who, muted: false };
		case 'unknown_parcel_deleted':
			return { text: `Unknown parcel deleted (scanned ${p.code ?? '—'} by mistake)`, who, muted: false };
		default:
			return { text: e.kind ?? 'Event', who, muted: false };
	}
}
