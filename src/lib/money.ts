// Phase 6 money check: read the Velocity passbook download, sort each line into a category, suggest which claim a
// "financial note for lost Shipment" credit belongs to, and sum charges per month. Pure, tested on the real file.

export type LedgerCategory = 'shipping' | 'cod' | 'rto' | 'weight' | 'reversal' | 'recharge' | 'claim_credit' | 'other';

export interface LedgerRow {
	at: string; // ISO with +05:30 (the passbook is in IST)
	type: 'credit' | 'debit';
	amount: string; // two decimals
	balance: string;
	awb: string;
	notes: string;
	category: LedgerCategory;
}

export interface Parsed {
	rows: LedgerRow[];
	skipped: { line: number; why: string }[];
	from: string | null;
	to: string | null;
}

/** Minimal RFC-4180 CSV: quotes, doubled quotes, CRLF, BOM. */
export function parseCsv(text: string): string[][] {
	const out: string[][] = [];
	let row: string[] = [];
	let cell = '';
	let q = false;
	const s = text.replace(/^﻿/, '');
	for (let i = 0; i < s.length; i++) {
		const ch = s[i];
		if (q) {
			if (ch === '"') {
				if (s[i + 1] === '"') { cell += '"'; i++; }
				else q = false;
			} else cell += ch;
		} else if (ch === '"') q = true;
		else if (ch === ',') { row.push(cell); cell = ''; }
		else if (ch === '\n' || ch === '\r') {
			if (ch === '\r' && s[i + 1] === '\n') i++;
			row.push(cell); cell = '';
			if (row.some((c) => c.trim() !== '')) out.push(row);
			row = [];
		} else cell += ch;
	}
	row.push(cell);
	if (row.some((c) => c.trim() !== '')) out.push(row);
	return out;
}

/** What a passbook line is, from Velocity's Notes / Description. */
export function categoryOf(notes: string, type: 'credit' | 'debit'): LedgerCategory {
	const n = notes.toLowerCase();
	if (/financial note|lost shipment|lost credit|damaged credit/.test(n) && type === 'credit') return 'claim_credit';
	if (/revers/.test(n)) return 'reversal';
	if (/weight discrepancy/.test(n)) return 'weight';
	if (/recharge/.test(n)) return 'recharge';
	if (/\brto\b/.test(n)) return 'rto';
	if (/\bcod\b/.test(n)) return 'cod';
	if (/shipping|freight/.test(n)) return 'shipping';
	return 'other';
}

const HEADERS: Record<keyof Omit<LedgerRow, 'category'>, RegExp> = {
	type: /^(transaction type|credit ?\/ ?debit|type)$/i,
	amount: /^amount/i,
	balance: /^(closing )?balance/i,
	awb: /^(tracking number|awb|awb code)$/i,
	notes: /^(notes|description( ?\/ ?remarks)?|remarks)$/i,
	at: /^(created at|date|transaction date)$/i
};

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const pad = (n: number | string) => String(n).padStart(2, '0');

/** '2026-10-08 12:26:20' | '08 Oct 26 | 01:03 PM' | '08-10-2026 12:26' → '2026-10-08T12:26:20+05:30' (IST). */
export function istIso(v: string): string | null {
	const s = v.trim();
	let m = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/);
	if (m) return `${m[1]}-${m[2]}-${m[3]}T${pad(m[4])}:${m[5]}:${m[6] ?? '00'}+05:30`;
	m = s.match(/^(\d{1,2}) ([A-Za-z]{3})\w* (\d{2,4})\s*\|?\s*(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
	if (m) {
		const mon = MONTHS.indexOf(m[2].toLowerCase()) + 1;
		if (!mon) return null;
		let h = Number(m[4]);
		if (m[6]) h = (h % 12) + (m[6].toUpperCase() === 'PM' ? 12 : 0);
		const y = m[3].length === 2 ? `20${m[3]}` : m[3];
		return `${y}-${pad(mon)}-${pad(m[1])}T${pad(h)}:${m[5]}:00+05:30`;
	}
	m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/);
	if (m) return `${m[3]}-${pad(m[2])}-${pad(m[1])}T${pad(m[4])}:${m[5]}:${m[6] ?? '00'}+05:30`;
	return null;
}

const money = (v: string) => {
	const n = Number(String(v).replace(/[₹,\s]/g, ''));
	return Number.isFinite(n) ? n.toFixed(2) : null;
};

/** The Velocity passbook download (Payments → Passbook → ⬇). Unknown columns are ignored; bad lines are listed, not guessed. */
export function parsePassbook(text: string): Parsed {
	const table = parseCsv(text);
	if (!table.length) return { rows: [], skipped: [{ line: 1, why: 'empty file' }], from: null, to: null };
	const head = table[0].map((h) => h.trim());
	const col = {} as Record<keyof typeof HEADERS, number>;
	for (const k of Object.keys(HEADERS) as (keyof typeof HEADERS)[]) col[k] = head.findIndex((h) => HEADERS[k].test(h));
	const missing = (['type', 'amount', 'at'] as const).filter((k) => col[k] < 0);
	if (missing.length) return { rows: [], skipped: [{ line: 1, why: `not a Velocity passbook: no ${missing.join(', ')} column` }], from: null, to: null };

	const rows: LedgerRow[] = [];
	const skipped: Parsed['skipped'] = [];
	table.slice(1).forEach((r, i) => {
		const get = (k: keyof typeof HEADERS) => (col[k] >= 0 ? String(r[col[k]] ?? '').trim() : '');
		const t = get('type').toLowerCase();
		const type = t.startsWith('cr') ? 'credit' : t.startsWith('de') ? 'debit' : null;
		const amount = money(get('amount'));
		const at = istIso(get('at'));
		if (!type || amount === null || !at) {
			skipped.push({ line: i + 2, why: !type ? `type "${get('type')}"` : amount === null ? `amount "${get('amount')}"` : `date "${get('at')}"` });
			return;
		}
		const awbRaw = get('awb');
		const awb = /^(n\/?a|-|null|none)$/i.test(awbRaw) ? '' : awbRaw;
		const notes = get('notes');
		rows.push({ at, type, amount, balance: money(get('balance')) ?? '', awb, notes, category: categoryOf(notes, type) });
	});
	const ats = rows.map((r) => r.at).sort();
	return { rows, skipped, from: ats[0] ?? null, to: ats.at(-1) ?? null };
}

// ---------- matching claim money to claims ----------

export interface MatchClaim {
	id: string;
	rto_id: string;
	status: string;
	reason: string;
	claimed_amount: number | string | null;
	expected_amount?: number | string | null;
	approved_amount?: number | string | null;
}
export interface MatchRto {
	id: string;
	order_no: string | null;
	order_value: number | string | null;
	forward_awb: string | null;
}
export interface Suggestion {
	kind: 'claim' | 'order';
	claimId: string | null;
	rtoId: string;
	order: string;
	why: string;
	score: number; // lower = better
}

const num = (v: unknown) => {
	const n = Number(v ?? NaN);
	return Number.isFinite(n) ? n : null;
};
const close = (a: number | null, b: number, tol = 1) => a !== null && Math.abs(a - b) <= tol;
const OPEN = new Set(['raised', 'waiting', 'escalated', 'approved', 'rejected']);
const inr = (n: number) => `₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(n)}`;

/**
 * Which open claim a credit of this amount most likely pays: approved / expected / claimed amount within ₹1
 * (Velocity paid ₹4,999.99 against a ₹5,000 cap), then the ₹2,500 / ₹5,000 caps on the order value.
 * Orders with NO open claim whose value matches are listed too: money for a parcel we may have got back.
 */
export function suggestFor(amount: number, claims: MatchClaim[], rtos: MatchRto[], caps: number[] = [2500, 5000]): Suggestion[] {
	const byId = new Map(rtos.map((r) => [r.id, r]));
	const label = (r: MatchRto) => (/^\d+[a-z]?(-\d+)*$/i.test(String(r.order_no ?? '')) ? `#${r.order_no}` : String(r.order_no ?? r.forward_awb ?? '?'));
	const out: Suggestion[] = [];
	const claimed = new Set<string>();
	for (const c of claims) {
		if (!OPEN.has(c.status)) continue;
		const r = byId.get(c.rto_id);
		if (!r) continue;
		claimed.add(r.id);
		const value = num(r.order_value);
		const tests: [number | null, string, number][] = [
			[num(c.approved_amount), 'approved amount', 0],
			[num(c.expected_amount), 'expected amount', 1],
			[num(c.claimed_amount), 'claimed amount', 2],
			[value, 'order value', 3],
			...caps.map((cap) => [value !== null && value > cap ? cap : null, `cap`, 4] as [number | null, string, number])
		];
		const hit = tests.find(([v]) => close(v, amount));
		if (hit) out.push({ kind: 'claim', claimId: c.id, rtoId: r.id, order: label(r), score: hit[2],
			why: hit[1] === 'cap' ? `${inr(hit[0]!)} cap (order ${inr(value!)})` : `${hit[1]} ${inr(hit[0]!)}` });
	}
	for (const r of rtos) {
		if (claimed.has(r.id)) continue;
		if (close(num(r.order_value), amount, 0.5)) out.push({ kind: 'order', claimId: null, rtoId: r.id, order: label(r), why: `order value ${inr(num(r.order_value)!)}, no open claim`, score: 9 });
	}
	return out.sort((a, b) => a.score - b.score).slice(0, 6);
}

// ---------- charges per month ----------

export interface MonthlyRow {
	source: string;
	month: string; // YYYY-MM
	category: LedgerCategory;
	txn_type: 'credit' | 'debit';
	n: number;
	amount: number | string;
}
export interface MonthSummary {
	month: string;
	shipping: number;
	cod: number;
	rto: number;
	rtoCount: number;
	weight: number;
	weightCount: number;
	reversed: number;
	claimMoney: number;
	/** what shipping actually cost: charges minus reversals */
	net: number;
}

export function monthly(rows: MonthlyRow[]): MonthSummary[] {
	const by = new Map<string, MonthSummary>();
	for (const r of rows) {
		const m = by.get(r.month) ?? { month: r.month, shipping: 0, cod: 0, rto: 0, rtoCount: 0, weight: 0, weightCount: 0, reversed: 0, claimMoney: 0, net: 0 };
		const a = Number(r.amount) || 0;
		if (r.txn_type === 'debit') {
			if (r.category === 'shipping') m.shipping += a;
			else if (r.category === 'cod') m.cod += a;
			else if (r.category === 'rto') { m.rto += a; m.rtoCount += r.n; }
			else if (r.category === 'weight') { m.weight += a; m.weightCount += r.n; }
		} else if (r.category === 'reversal') m.reversed += a;
		else if (r.category === 'claim_credit') m.claimMoney += a;
		by.set(r.month, m);
	}
	for (const m of by.values()) m.net = m.shipping + m.cod + m.rto + m.weight - m.reversed;
	return [...by.values()].sort((a, b) => b.month.localeCompare(a.month));
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** ₹ with paise only when there are any: ₹4,999.99, ₹1,728. */
export const rupees = (n: number) => inr(Math.round(n * 100) / 100);

export const monthLabel = (ym: string) => `${MONTH_NAMES.at(Number(ym.slice(5, 7)) - 1) ?? ym} ${ym.slice(0, 4)}`;

// ---------- credit-note details (Velocity → Credit Note → second icon) ----------

export interface CnRow {
	awb: string;
	order_no: string; // '#Dropy-3082' → '3082'
	order_value: number | null;
	status: string; // Velocity's: lost | rto_delivered | …
	amount: number; // as Velocity sends it (2499.9952); DRC rounds and splits to the passbook line
}
export interface CnNote {
	cn: string;
	rows: CnRow[];
	total: number; // two decimals
}
export interface CnParsed {
	notes: CnNote[];
	skipped: { line: number; why: string }[];
}

const CN_HEADERS = {
	cn: /^credit ?note( ?(id|no\.?|number))?$/i,
	order: /^order ?(id|no\.?|number)?$/i,
	value: /^order ?value$/i,
	awb: /^(awb( ?(number|no\.?|code))?|tracking number)$/i,
	status: /^shipment ?status$/i,
	amount: /^(claim ?amount|amount)$/i
};

/** '#Dropy-3082' | 'Dropy-3082' | '3082' → '3082'. Other ids kept as they are. */
export function orderNoOf(v: string): string {
	const s = v.trim().replace(/^#/, '');
	const m = s.match(/^dropy[-\s]?(\d+[a-z]?(?:-\d+)*)$/i);
	return m ? m[1] : s;
}

/** One or more credit-note detail files (several can be joined). Rows grouped by credit note id. */
export function parseCnDetails(text: string): CnParsed {
	const table = parseCsv(text);
	const skipped: CnParsed['skipped'] = [];
	const by = new Map<string, CnRow[]>();
	let col: Record<keyof typeof CN_HEADERS, number> | null = null;
	table.forEach((r, i) => {
		const cells = r.map((c) => c.trim());
		// a header line (also when files were joined one after another)
		if (cells.some((c) => CN_HEADERS.cn.test(c)) && cells.some((c) => CN_HEADERS.awb.test(c))) {
			col = {} as Record<keyof typeof CN_HEADERS, number>;
			for (const k of Object.keys(CN_HEADERS) as (keyof typeof CN_HEADERS)[]) col[k] = cells.findIndex((h) => CN_HEADERS[k].test(h));
			return;
		}
		if (!col) {
			if (i === 0) skipped.push({ line: 1, why: 'not a credit-note details file: no Credit Note Id / AWB Number columns' });
			return;
		}
		const c = col as Record<keyof typeof CN_HEADERS, number>;
		const get = (k: keyof typeof CN_HEADERS) => (c[k] >= 0 ? String(cells[c[k]] ?? '').trim() : '');
		const cn = get('cn');
		const awb = get('awb');
		const amount = Number(get('amount').replace(/[₹,\s]/g, ''));
		if (!cn || !awb || !Number.isFinite(amount) || amount <= 0) {
			skipped.push({ line: i + 1, why: !cn ? 'no credit note id' : !awb ? 'no AWB' : `amount "${get('amount')}"` });
			return;
		}
		const value = Number(get('value').replace(/[₹,\s]/g, ''));
		const list = by.get(cn) ?? [];
		// the same file uploaded twice: keep one row per AWB
		if (!list.some((x) => x.awb === awb))
			list.push({ awb, order_no: orderNoOf(get('order')), order_value: get('value') && Number.isFinite(value) ? value : null, status: get('status').toLowerCase(), amount });
		by.set(cn, list);
	});
	if (!table.length) skipped.push({ line: 1, why: 'empty file' });
	const notes = [...by.entries()].map(([cn, rows]) => ({ cn, rows, total: Math.round(rows.reduce((t, x) => t + x.amount, 0) * 100) / 100 }));
	return { notes, skipped };
}

// ---------- money status (top of the Money screen): where every claim rupee stands ----------

export interface StatusClaim {
	id: string;
	rto_id: string;
	status: string;
	channel?: string | null;
	claimed_amount: number | string;
	expected_amount?: number | string | null;
	approved_amount?: number | string | null;
	received?: number | string | null;
	outstanding?: number | string | null;
}
export interface StatusLine {
	amount: number | string;
	label: string | null;
	label_note: string | null;
	credit_id: string | null;
	at?: string | null;
	credit?: { external_ref?: string | null; allocs?: { amount: number | string }[] } | null;
}
/** One order Velocity paid for although the parcel came back to us (kept, shown apart from recovered). */
export interface ExtraPaid {
	order: string;
	amount: number;
	cn: string | null;
	at: string | null;
}
export type BucketKey = 'recovered' | 'approved' | 'waiting' | 'rejected' | 'draft' | 'lost';
export interface MoneyBucket {
	key: BucketKey;
	label: string;
	hint: string;
	n: number;
	amount: number;
}
export interface MoneyStatus {
	buckets: MoneyBucket[];
	/** money asked for on raised claims (Velocity's cap applied): recovered + approved + waiting + rejected + written off */
	asked: number;
	recovered: number;
	stillOpen: number;
	setAside: { n: number; amount: number; orders: string[]; items: ExtraPaid[] };
	labelledNotClaim: number;
}

const n2 = (v: unknown) => {
	const x = Number(v);
	return Number.isFinite(x) ? x : 0;
};

/** The money a claim is worth now: approved, else expected (Velocity's cap), else what we claimed. */
export const claimWorth = (c: StatusClaim) => n2(c.approved_amount ?? c.expected_amount ?? c.claimed_amount);

const r2a = (x: number) => Math.round(x * 100) / 100;

/** "#3082 ₹2,500, #1419 ₹1,728" inside a set-aside note → [{order, amount}]. */
export function setAsideParts(note: string | null | undefined): { order: string; amount: number }[] {
	const out: { order: string; amount: number }[] = [];
	for (const m of String(note ?? '').matchAll(/(#?[\w-]+)\s+₹\s?([\d,]+(?:\.\d+)?)/g)) out.push({ order: m[1], amount: n2(m[2].replace(/,/g, '')) });
	return out;
}

/**
 * Where the claim money stands. `velocityRejected(rtoId)` = Velocity's own dispute status says rejected
 * (from the 15-min sync); escalated or ticket claims count as waiting, not rejected.
 */
export function moneyStatus(claims: StatusClaim[], lines: StatusLine[], velocityRejected: (rtoId: string) => boolean): MoneyStatus {
	const b: Record<BucketKey, MoneyBucket> = {
		recovered: { key: 'recovered', label: 'Recovered', hint: 'Credit note received and linked to the claim', n: 0, amount: 0 },
		approved: { key: 'approved', label: 'Approved, not paid yet', hint: 'Velocity said yes; the credit note is due', n: 0, amount: 0 },
		waiting: { key: 'waiting', label: 'Waiting on Velocity', hint: 'Raised or escalated, no answer yet', n: 0, amount: 0 },
		rejected: { key: 'rejected', label: 'Rejected, escalate', hint: 'Velocity rejected it; send a ticket to re-check', n: 0, amount: 0 },
		draft: { key: 'draft', label: 'Not raised yet', hint: 'Draft claims: raise them before the window closes', n: 0, amount: 0 },
		lost: { key: 'lost', label: 'Written off', hint: 'Closed with no money', n: 0, amount: 0 }
	};
	const add = (k: BucketKey, amount: number) => {
		b[k].n++;
		b[k].amount += amount;
	};
	for (const c of claims) {
		const got = n2(c.received);
		const worth = claimWorth(c);
		if (c.status === 'draft') add('draft', worth);
		else if (c.status === 'closed') {
			if (got > 0) add('recovered', got);
			else add('lost', worth);
		} else {
			if (got > 0) add('recovered', got); // part-paid: the paid part is recovered, the rest still open
			const left = c.outstanding !== null && c.outstanding !== undefined ? Math.max(n2(c.outstanding), 0) : Math.max(worth - got, 0);
			if (left <= 0) continue;
			if (c.status === 'approved') add('approved', left);
			else if (c.status !== 'escalated' && c.channel !== 'support_ticket' && (c.status === 'rejected' || velocityRejected(c.rto_id))) add('rejected', left);
			else add('waiting', left);
		}
	}
	const aside = { n: 0, amount: 0, orders: [] as string[], items: [] as ExtraPaid[] };
	let notClaim = 0;
	for (const l of lines) {
		if (l.label === 'not_claim') notClaim += n2(l.amount);
		if (l.label !== 'received_parcel') continue;
		const parts = setAsideParts(l.label_note);
		const cn = l.credit?.external_ref ?? String(l.label_note ?? '').match(/VSF\/FN\/[\w/]+/)?.[0] ?? null;
		if (parts.length) {
			for (const p of parts) {
				aside.n++;
				aside.amount += p.amount;
				aside.orders.push(p.order);
				aside.items.push({ order: p.order, amount: p.amount, cn, at: l.at ?? null });
			}
		} else {
			// labelled by hand without a split: everything on this line not paid to a claim
			const linked = (l.credit?.allocs ?? []).reduce((t, a) => t + n2(a.amount), 0);
			const left = Math.max(n2(l.amount) - linked, 0);
			aside.n++;
			aside.amount += left;
			aside.items.push({ order: '', amount: r2a(left), cn, at: l.at ?? null });
		}
	}
	const r2 = (x: number) => Math.round(x * 100) / 100;
	for (const k of Object.keys(b) as BucketKey[]) b[k].amount = r2(b[k].amount);
	const recovered = b.recovered.amount;
	const stillOpen = r2(b.approved.amount + b.waiting.amount + b.rejected.amount);
	return {
		buckets: [b.recovered, b.approved, b.waiting, b.rejected, b.draft, b.lost],
		asked: r2(recovered + stillOpen + b.lost.amount),
		recovered,
		stillOpen,
		setAside: {
			n: aside.n,
			amount: r2(aside.amount),
			orders: aside.orders,
			// newest credit note first
			items: aside.items.sort((x, y) => String(y.at ?? '').localeCompare(String(x.at ?? '')))
		},
		labelledNotClaim: r2(notClaim)
	};
}

// ---------- Home reminder: when to upload the Velocity passbook / credit-note details ----------

export interface MoneyReminder {
	text: string;
	action: string;
}

/**
 * Velocity's API has no claim money (checked 11 Oct: Finance API shows only shipping / COD / RTO charges per AWB),
 * so credit notes reach DRC only through the passbook and credit-note uploads. Remind only when there is a reason:
 * 1. claim money already in the passbook but not matched → upload the credit-note details
 * 2. a claim approved but no money seen → upload the latest passbook
 * 3. no passbook upload for 7+ days → upload this week's
 */
export function moneyReminder(p: { lastImportAt: string | null | undefined; approvedUnpaid: number; toMatch: number; toMatchAmount?: number }, now: number): MoneyReminder | null {
	if (p.toMatch > 0)
		return { text: `${p.toMatch} claim credit${p.toMatch > 1 ? 's' : ''}${p.toMatchAmount ? ` (${inr(p.toMatchAmount)})` : ''} in the passbook not matched to a claim yet`, action: 'Upload the credit-note details' };
	if (p.approvedUnpaid > 0)
		return { text: `${p.approvedUnpaid} claim${p.approvedUnpaid > 1 ? 's' : ''} approved by Velocity, money not seen yet`, action: 'Upload the latest passbook' };
	const at = p.lastImportAt ? Date.parse(p.lastImportAt) : NaN;
	if (Number.isNaN(at)) return { text: 'Velocity passbook never uploaded', action: 'Upload the passbook' };
	const days = Math.floor((now - at) / 86_400_000);
	if (days >= 7) return { text: `Velocity passbook last uploaded ${days} days ago`, action: "Upload this week's passbook" };
	return null;
}
