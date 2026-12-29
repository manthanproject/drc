// A "not received" (MDND) or "lost" claim on a parcel that has since been scanned in no longer applies:
// it is withdrawn, with a line to the courier, and the parcel can then take an RTO claim (wrong product, damage…).

import { isPendingRef } from './claims.ts';

export const NOT_RECEIVED = new Set(['mdnd', 'lost']);
export const LIVE = new Set(['draft', 'raised', 'waiting', 'escalated']);

/** The open not-received claim this scanned parcel still carries, if any. */
export function staleClaim<C extends { reason: string; status: string }>(claims: C[], r: { scanned_at?: string | null }): C | null {
	if (!r.scanned_at) return null;
	return claims.find((c) => NOT_RECEIVED.has(c.reason) && LIVE.has(c.status)) ?? null;
}

export interface ArrivedParcel {
	orderName: string; // '#Dropy-9248E'
	awb: string;
}

const join = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const one = (p: ArrivedParcel) => (p.awb ? `${p.awb} (${p.orderName})` : p.orderName);

/** One message for the whole ticket: which parcels arrived (close them) and which are still missing (keep going). */
export function arrivedTicketText(ticketRef: string, arrived: ArrivedParcel[], still: ArrivedParcel[]): string {
	const ref = isPendingRef(ticketRef) ? 'our ticket' : `ticket ${/^\d+$/.test(ticketRef) ? '#' : ''}${ticketRef}`;
	const lines = [
		`Update on ${ref}: ${join(arrived.map(one))} ${arrived.length === 1 ? 'has' : 'have'} now reached our warehouse, please close ${arrived.length === 1 ? 'it' : 'them'}.` +
			(still.length ? ` ${join(still.map(one))} ${still.length === 1 ? 'is' : 'are'} still not received, please continue on ${still.length === 1 ? 'it' : 'them'}.` : '')
	];
	return [...lines, '', 'Team Dropy | Dropy.in | support@dropy.in'].join('\n');
}
