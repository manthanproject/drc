// RTO claims at scan (Phase 3c). Pure parts, tested: reasons, Velocity dispute types, the ready-to-paste remarks.
// The SQL function create_rto_claim() holds the same reason → condition / claims.reason mapping.

export type ReasonKey = 'wrong' | 'damaged' | 'missing' | 'leak' | 'empty' | 'near_expiry';

export interface ClaimReason {
	key: ReasonKey;
	label: string;
	/** claims.reason stored in the database */
	claimReason: 'wrong_product' | 'damaged' | 'missing_items';
	/** what you see, in the remarks */
	finding: string;
}

export const REASONS: ClaimReason[] = [
	{ key: 'wrong', label: 'Wrong product', claimReason: 'wrong_product', finding: 'we found a different product inside, not the item we shipped' },
	{ key: 'damaged', label: 'Damaged', claimReason: 'damaged', finding: 'the product was found damaged' },
	{ key: 'missing', label: 'Missing items', claimReason: 'missing_items', finding: 'items we shipped were missing from the package' },
	{ key: 'leak', label: 'Leak', claimReason: 'damaged', finding: 'the product had leaked / broken inside the package' },
	{ key: 'empty', label: 'Empty', claimReason: 'missing_items', finding: 'the package was empty, the product we shipped was not inside' },
	{ key: 'near_expiry', label: 'Near expiry', claimReason: 'wrong_product', finding: 'we found a different, near-expiry unit inside, not the fresh stock we shipped' }
];
export const reasonOf = (k: unknown): ClaimReason | undefined => REASONS.find((r) => r.key === k);

/** Velocity panel → Order Details → Dispute: the option to choose, per claims.reason. */
const VELOCITY_TYPE: Record<string, string> = {
	mdnd: 'MDND',
	wrong_product: 'Wrong Product Received',
	damaged: 'Damaged Product Received',
	missing_items: 'Missing items in package',
	cod_fraud: 'COD Fraud / Payment not received'
};
export const velocityDisputeType = (claimReason: string | null | undefined): string | null => VELOCITY_TYPE[String(claimReason ?? '')] ?? null;

/**
 * Shiprocket → Orders → search AWB → ⋯ More → Raise Dispute (labels as seen in the panel 21 Oct 2026).
 * concern = the option on the first screen; pick = the reason in the dropdown that follows (null when there is none).
 */
const WDPE = 'Wrong / Damaged / Partial / Empty Package Delivered';
const SHIPROCKET_TYPE: Record<string, { concern: string; pick: string | null }> = {
	mdnd: { concern: 'Order Not Delivered', pick: null },
	wrong_product: { concern: WDPE, pick: 'Wrong Product Received' },
	damaged: { concern: WDPE, pick: 'the Damaged option' },
	missing_items: { concern: WDPE, pick: 'the Partial (or Empty) option' }
};
export const shiprocketDispute = (claimReason: string | null | undefined) => SHIPROCKET_TYPE[String(claimReason ?? '')] ?? null;

/** Shiprocket accepts a dispute only within 72 hours of delivery (back); max 2 disputes per shipment. */
export const SHIPROCKET_WINDOW_HOURS = 72;
export function shiprocketDeadline(rtoDeliveredAt: string | null | undefined): string | null {
	const t = rtoDeliveredAt ? Date.parse(rtoDeliveredAt) : NaN;
	return Number.isNaN(t) ? null : new Date(t + SHIPROCKET_WINDOW_HOURS * 3_600_000).toISOString();
}
export const SHIPROCKET_APP = 'https://app.shiprocket.in/';

/** Claim videos stay under 9 MB, for both couriers. Shiprocket's form says "max 25 MB" but rejects videos over about 10 MB
 *  (tested 19 Dec 2026: 8.7 MB went through, 11.9 / 14.4 / 15.4 / 19.9 MB failed). Velocity's takes 20 MB for all files
 *  together (seen 28 Dec 2026), and the packing video has to fit next to this one (claim-files.ts). */
export const CLAIM_VIDEO_MAX = 9 * 1024 * 1024;
/** Video bitrate DRC records at: about 1 minute fits under the limit, labels stay readable. */
export const CLAIM_VIDEO_BPS = 1_100_000;
/** Can this saved video go straight into the courier's claim form? */
export const claimVideoOk = (mime: string | null | undefined, size: number | null | undefined) =>
	!!size && size <= CLAIM_VIDEO_MAX && /mp4|quicktime/.test(String(mime ?? ''));

const REASON_LABEL: Record<string, string> = {
	mdnd: 'MDND',
	wrong_product: 'Wrong product',
	damaged: 'Damaged',
	missing_items: 'Missing items',
	lost: 'Lost',
	cod_fraud: 'COD fraud',
	other: 'Other'
};
export const claimReasonLabel = (r: string | null | undefined) => REASON_LABEL[String(r ?? '')] ?? 'Claim';

const STATUS: Record<string, [string, 'ok' | 'warn' | 'bad' | 'mute' | 'acc']> = {
	draft: ['Draft, not raised', 'bad'],
	raised: ['Raised', 'warn'],
	waiting: ['Waiting', 'warn'],
	approved: ['Approved', 'ok'],
	rejected: ['Rejected', 'bad'],
	escalated: ['Escalated', 'warn'],
	closed: ['Closed', 'mute']
};
export const claimStatus = (s: string | null | undefined) => {
	const hit = STATUS[String(s ?? '')];
	return hit ? { label: hit[0], tone: hit[1] } : { label: String(s ?? 'Unknown'), tone: 'mute' as const };
};

// ---------- evidence ----------
// Since 15 Oct 2026 a claim needs the unboxing video + ONE photo collage (label, front, back, 4 sides, stamped).
// Older claims have separate front / back / label photos: still valid, still shown.
export type MediaKind = 'unboxing_video' | 'collage' | 'front' | 'back' | 'label';
export const EVIDENCE: { kind: 'unboxing_video' | 'collage'; label: string; video: boolean }[] = [
	{ kind: 'unboxing_video', label: 'Unboxing video, all sides', video: true },
	{ kind: 'collage', label: 'Photo collage: label, front, back, 4 sides', video: false }
];
const ALL_KINDS: MediaKind[] = ['unboxing_video', 'collage', 'front', 'back', 'label'];
export const isMediaKind = (k: unknown): k is MediaKind => ALL_KINDS.includes(k as MediaKind);

/** The 7 shots in the collage, in order. The label shot must show the AWB readably. */
export const COLLAGE_SHOTS = [
	{ key: 'label', label: 'Label' },
	{ key: 'front', label: 'Front' },
	{ key: 'back', label: 'Back' },
	{ key: 'left', label: 'Left side' },
	{ key: 'right', label: 'Right side' },
	{ key: 'top', label: 'Top' },
	{ key: 'bottom', label: 'Bottom' }
] as const;

/** How much of a claim's evidence is there: video + collage (new), or video + front + back + label (before 15 Oct). */
export function evidenceProgress(kinds: Iterable<string>): { have: number; need: number } {
	const k = new Set(kinds);
	if (!k.has('collage') && ['front', 'back', 'label'].some((x) => k.has(x)))
		return { have: ['unboxing_video', 'front', 'back', 'label'].filter((x) => k.has(x)).length, need: 4 };
	return { have: ['unboxing_video', 'collage'].filter((x) => k.has(x)).length, need: 2 };
}

export const driveFileUrl = (id: string) => `https://drive.google.com/file/d/${encodeURIComponent(id)}/view`;
export const driveFolderUrl = (id: string) => `https://drive.google.com/drive/folders/${encodeURIComponent(id)}`;

/** Velocity's partial-COD dummy line ("Pay on Delivery", no SKU, price = COD amount) is not a product. */
export function isDummyItem(it: { sku?: string | null; title?: string | null }): boolean {
	return !String(it.sku ?? '').trim() && /^pay on delivery\b/i.test(String(it.title ?? '').trim());
}

/** File names in a claim folder start with this ('1642-1_', 'Krishna_1005_'). */
export const orderFilePrefix = (orderNo: string) => `${String(orderNo).replace(/[^\w-]+/g, '_')}_`;

/** Upload file name in the claim folder: 3379_front_20261006-1142.jpg (IST). */
export function mediaFileName(orderNo: string, kind: string, ext: string, now: number): string {
	const d = new Date(now + 5.5 * 3_600_000).toISOString(); // IST wall clock
	const stamp = `${d.slice(0, 10).replace(/-/g, '')}-${d.slice(11, 16).replace(':', '')}`;
	const safeOrder = orderFilePrefix(orderNo).slice(0, -1);
	const safeExt = String(ext).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5) || 'bin';
	return `${safeOrder}_${kind}_${stamp}.${safeExt}`;
}

/** Extension from a file name or mime type ('video/webm;codecs=vp9' → 'webm'). */
export function extOf(name: string | null | undefined, mime: string | null | undefined): string {
	const fromName = String(name ?? '').match(/\.([a-z0-9]{2,5})$/i)?.[1];
	if (fromName) return fromName.toLowerCase();
	const sub = String(mime ?? '').split('/')[1]?.split(';')[0] ?? '';
	return ({ jpeg: 'jpg', quicktime: 'mov', 'x-matroska': 'mkv' } as Record<string, string>)[sub] ?? (sub || 'bin');
}

// ---------- remarks ----------
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** '4 Oct 2026' in IST. */
export function dateLong(iso: string | null | undefined): string {
	const t = iso ? Date.parse(iso) : NaN;
	if (Number.isNaN(t)) return '';
	const d = new Date(t + 5.5 * 3_600_000);
	return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

const inrFmt = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
/** '3379' → '#Dropy-3379'; other shops' order names stay as they are. */
const orderTag = (no: string | null) => (/^\d+[a-z]?(-\d+)*$/i.test(String(no ?? '')) ? `#Dropy-${no}` : String(no ?? ''));

export interface RemarksInput {
	order_no: string | null;
	forward_awb: string | null;
	order_value: number | string | null;
	rto_delivered_at: string | null;
	received_at: string; // scan time (fallback date)
	reason: ReasonKey;
	items: { title: string; qty: number }[];
	links: { packing?: string | null; unboxing?: string | null; folder?: string | null };
	/** customer return (reverse pickup): its return number, e.g. Dropy-5301-ALL-R1 */
	return_id?: string | null;
	customer_return?: boolean;
	/** when the text is written (tests pass it); default now */
	now?: number;
}

/** The courier marked it delivered but it reached us more than 48 h later (DTDC Vashi holds parcels for days):
 *  the day it really arrived, so the 48-hour dispute window counts from there. Null when the two days agree. */
export function lateArrival(x: Pick<RemarksInput, 'rto_delivered_at' | 'received_at'>): string | null {
	const marked = x.rto_delivered_at ? Date.parse(x.rto_delivered_at) : NaN;
	const came = Date.parse(x.received_at);
	if (Number.isNaN(marked) || Number.isNaN(came) || came - marked <= 48 * 3_600_000) return null;
	return dateLong(x.received_at);
}

/** The remarks to paste into Velocity → Dispute (editable before copying). Never names the company, only "our warehouse". */
export function claimRemarks(x: RemarksInput): string {
	const reason = reasonOf(x.reason)!;
	const order = orderTag(x.order_no);
	const late = lateArrival(x);
	const fresh = (x.now ?? Date.now()) - Date.parse(x.received_at) <= 48 * 3_600_000;
	const when = late
		? `was marked delivered ${x.customer_return ? 'to' : 'back to'} our warehouse on ${dateLong(x.rto_delivered_at)}, but it physically reached our warehouse only on ${late}${fresh ? ', so this is raised within 48 hours of actual receipt' : ''}`
		: x.rto_delivered_at
		? `was delivered ${x.customer_return ? 'to' : 'back to'} our warehouse on ${dateLong(x.rto_delivered_at)}`
		: `was received back at our warehouse on ${dateLong(x.received_at)}`;
	const list = x.items.map((i) => `${i.title.replace(/\s+/g, ' ').trim()} (qty ${i.qty})`).join('; ');
	const value = Number(x.order_value);
	const lines = [
		x.customer_return
			? `Return pickup ${x.return_id ?? ''} for order ${order} (return AWB ${x.forward_awb ?? '—'}) ${when}. On opening it, ${reason.finding}.`.replace('pickup  for', 'pickup for')
			: `RTO for order ${order} (AWB ${x.forward_awb ?? '—'}) ${when}. On opening it, ${reason.finding}.`,
		list ? `${x.items.length > 1 ? 'Affected items' : 'Affected item'}: ${list}.` : '',
		x.links.packing ? `Pre-dispatch packing video with label: ${x.links.packing}` : '',
		x.links.unboxing ? `Unboxing video showing all sides and the label: ${x.links.unboxing}` : '',
		x.links.folder ? `Photo collage (label, front, back and all 4 sides) and videos: ${x.links.folder}` : '',
		`Claim value ₹${inrFmt.format(Number.isFinite(value) ? Math.round(value) : 0)} (full order value). Please approve and issue a credit note.`
	];
	return lines.filter(Boolean).join('\n');
}

export const velocityOrderUrl = (orderNo: string | null | undefined) =>
	`https://dashboard.velocity.in/shipping/orders?order_status=all&search=${encodeURIComponent(orderNo ?? '')}`;

// ---------- MDND (marked delivered back, never received) ----------

/** '5 Oct 2026 at 9:32 pm' in IST. */
export function dateTimeLong(iso: string | null | undefined): string {
	const t = iso ? Date.parse(iso) : NaN;
	if (Number.isNaN(t)) return '';
	const d = new Date(t + 5.5 * 3_600_000);
	const h = d.getUTCHours(), m = d.getUTCMinutes();
	return `${dateLong(iso)} at ${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}

/** 'DELHI  HUB ,DELHI' → 'DELHI HUB, DELHI'; empty, ', ' or code-only → null (DTDC often sends ', '). */
export function placeText(v: string | null | undefined): string | null {
	const s = String(v ?? '').replace(/\s+/g, ' ').replace(/\s*,\s*/g, ', ').replace(/^[,\s]+|[,\s]+$/g, '').trim();
	return /[a-z]/i.test(s) ? s : null;
}

/** 'DTDC Standard 250G' → 'DTDC', 'India Post-Business Parcel' → 'India Post'. */
export const carrierShort = (name: string | null | undefined) => {
	const s = String(name ?? '').trim();
	return /^india post\b/i.test(s) ? 'India Post' : s.split(/\s+/)[0] || 'the courier';
};

export interface BulkRto {
	id: string;
	carrier_name: string | null;
	rto_delivered_at: string | null;
	scanned_at?: string | null;
}

/**
 * Bulk-update evidence: the courier marked 3+ of our RTOs "delivered" in the SAME minute and NONE of them reached us.
 * Returns null when it would not help (fewer than 3, or any of them was actually received and scanned).
 */
export function bulkSameMinute(target: BulkRto, all: BulkRto[]): { count: number; at: string } | null {
	const t = target.rto_delivered_at ? Date.parse(target.rto_delivered_at) : NaN;
	if (Number.isNaN(t)) return null;
	const minute = Math.floor(t / 60_000);
	const carrier = carrierShort(target.carrier_name).toLowerCase();
	const group = all.filter((r) => {
		const x = r.rto_delivered_at ? Date.parse(r.rto_delivered_at) : NaN;
		return !Number.isNaN(x) && Math.floor(x / 60_000) === minute && carrierShort(r.carrier_name).toLowerCase() === carrier;
	});
	if (!group.some((r) => r.id === target.id)) group.push(target);
	if (group.length < 3 || group.some((r) => r.scanned_at)) return null;
	return { count: group.length, at: target.rto_delivered_at! };
}

export interface MdndInput {
	order_no: string | null;
	forward_awb: string | null;
	carrier_name: string | null;
	order_value: number | string | null;
	rto_delivered_at: string | null;
	last_event_text?: string | null;
	last_event_location?: string | null;
	packing?: string | null;
	bulk?: { count: number; at: string } | null;
}

/** MDND remarks for Velocity → Dispute → MDND. Never names the company. */
export function mdndRemarks(x: MdndInput): string {
	const order = orderTag(x.order_no);
	const carrier = carrierShort(x.carrier_name);
	const place = placeText(x.last_event_location);
	const where = place && /deliver/i.test(x.last_event_text ?? '') ? ` at ${place}` : '';
	const when = x.rto_delivered_at ? ` on ${dateTimeLong(x.rto_delivered_at)}` : '';
	const value = Number(x.order_value);
	const amount = `₹${inrFmt.format(Number.isFinite(value) ? Math.round(value) : 0)}`;
	return [
		`RTO for order ${order} (AWB ${x.forward_awb ?? '—'}, ${carrier}) is marked "Return - Delivered"${when}${where}, but it has not been received at our warehouse.`,
		x.bulk
			? `${carrier} marked ${x.bulk.count} of our RTOs as delivered in the same minute (${dateTimeLong(x.bulk.at)}), and none of them has reached our warehouse. This points to a bulk status update, not real deliveries.`
			: '',
		x.packing ? `Pre-dispatch packing video with label: ${x.packing}` : '',
		`Please share the POD (receiver signature / delivery photo / receiver name and ID) within 48 hours, or treat the shipment as lost and settle the claim for the full order value of ${amount}.`
	]
		.filter(Boolean)
		.join('\n');
}

/** Shiprocket's "Seller Remarks" box keeps 255 characters and cuts the rest without a word, links too (measured 29 Dec 2026). */
export const SHIPROCKET_REMARKS_MAX = 255;

/** Parts of a text in reading order. The first always stays; the others go in by worth (1 = first) while they fit. */
interface Part {
	text: string;
	worth: number;
}
function packParts(parts: Part[], max: number): string {
	const keep = new Set<Part>(parts.slice(0, 1));
	let length = parts[0]?.text.length ?? 0;
	for (const p of parts.slice(1).sort((a, b) => a.worth - b.worth)) {
		if (length + 1 + p.text.length > max) continue;
		keep.add(p);
		length += 1 + p.text.length;
	}
	return parts.filter((p) => keep.has(p)).map((p) => p.text).join(' ');
}

/** "Not received" for Shiprocket → Raise Dispute → Seller Remarks: at most 255 characters, the packing link whole or not at all. */
export function shiprocketMdndRemarks(x: MdndInput): string {
	const place = /deliver/i.test(x.last_event_text ?? '') ? placeText(x.last_event_location) : null;
	const when = x.rto_delivered_at ? ` ${dateTimeLong(x.rto_delivered_at).replace(/ \d{4} at /, ', ')}` : '';
	const value = Number(x.order_value);
	const rest: Part[] = [
		{ text: `Please share the POD or settle Rs ${inrFmt.format(Number.isFinite(value) ? Math.round(value) : 0)}.`, worth: 1 },
		...(x.bulk ? [{ text: `${x.bulk.count} of our RTOs were marked delivered in the same minute, none arrived.`, worth: 2 }] : []),
		...(x.packing ? [{ text: `Packing video: ${x.packing}`, worth: 3 }] : [])
	];
	const write = (at: string) =>
		packParts([{ text: `RTO ${orderTag(x.order_no)} (AWB ${x.forward_awb ?? '-'}) marked delivered${when}${at}, but never reached our warehouse.`, worth: 0 }, ...rest], SHIPROCKET_REMARKS_MAX);
	// where it was "delivered" is worth more than the link: a shorter place first ('VASHI BRANCH, MUMBAI' → 'VASHI BRANCH'), then no link
	const tries = place ? [write(` at ${place}`), write(` at ${place.split(',')[0]}`)] : [write('')];
	return tries.find((t) => rest.every((p) => t.includes(p.text))) ?? tries.find((t) => t.includes(rest[0].text) && t.length <= SHIPROCKET_REMARKS_MAX) ?? write('');
}

/** DRC's own long phrases and what they become in Shiprocket's box. */
const SHORTER: [RegExp, string][] = [
	[/^RTO for order /, 'RTO '],
	[/\(AWB (\w+), [^)]*\)/, '(AWB $1)'],
	[/ is marked "Return - Delivered"/, ' marked delivered'],
	[/ marked delivered on (\d{1,2} [A-Z][a-z]{2}) \d{4} at /, ' marked delivered $1, '],
	[/ but it has not been received at our warehouse/, ' but never reached our warehouse'],
	[/[^\n]*? marked (\d+) of our RTOs as delivered in the same minute \([^)]*\), and none of them has reached our warehouse\. This points to a bulk status update, not real deliveries\./, '$1 of our RTOs were marked delivered in the same minute, none arrived.'],
	[/Pre-dispatch packing video with label:/, 'Packing video:'],
	[/Unboxing video showing all sides and the label:/, 'Unboxing video:'],
	[/Please share the POD \([^)]*\) within 48 hours, or treat the shipment as lost and settle the claim for the full order value of (?:₹|Rs )/, 'Please share the POD or settle Rs '],
	[/(Please share the POD) \([^)]*\)/, '$1']
];

/**
 * Any remarks (an old draft, a text typed by hand) cut down to Shiprocket's box. Known phrases get their short form, then
 * whole sentences go, never a piece of a link. The first sentence stays, then the request, then the second sentence, then links.
 * A text that fits is left alone.
 */
export function fitRemarks(text: string, max = SHIPROCKET_REMARKS_MAX): string {
	if (text.length <= max) return text;
	const short = SHORTER.reduce((t, [re, to]) => t.replace(re, to), text).replace(/\s+/g, ' ').trim();
	if (short.length <= max) return short;
	// sentences; "Packing video: https://…" is one piece and ends with its link
	const pieces = short.match(/(?:[^.!?\s:]+:\s*|[^.!?:]*?\S:\s*)?https?:\/\/\S+|(?:(?!https?:\/\/)[^.!?]|[.!?](?!\s|$))+[.!?]*/g) ?? [short];
	const parts = pieces.map((p) => p.trim()).filter(Boolean).map((t, i): Part => ({ text: t, worth: i === 0 ? 0 : /https?:\/\//.test(t) ? 3 : /^please\b|\bPOD\b/i.test(t) ? 1 : i === 1 ? 2 : 4 }));
	const first = parts[0];
	if (first && first.text.length > max) {
		const plain = first.text.replace(/\s*https?:\/\/\S+/g, '').trim();
		first.text = plain.length > max ? `${plain.slice(0, max - 1).replace(/\s+\S*$/, '') || plain.slice(0, max - 1)}…` : plain;
	}
	return packParts(parts, max);
}

/**
 * Short remarks for Shiprocket → Raise Dispute → Seller Remarks, always ≤ 255 characters.
 * Keeps order, AWB, date and finding; adds the packing-video link if it fits; the item name is trimmed to what is left.
 * The unboxing video and the AWB photo are uploaded as proofs in that form, so they are only mentioned.
 */
const SR_FINDING: Record<string, string> = {
	wrong: 'a different product inside, not what we shipped',
	damaged: 'the product was damaged',
	missing: 'items we shipped were missing',
	leak: 'the product had leaked / broken',
	empty: 'the package was empty',
	near_expiry: 'a different near-expiry unit inside, not our fresh stock'
};
export function shiprocketRemarks(x: RemarksInput): string {
	const order = orderTag(x.order_no);
	const day = dateLong(x.rto_delivered_at ?? x.received_at);
	const late = lateArrival(x);
	const finding = SR_FINDING[x.reason] ?? reasonOf(x.reason)!.finding;
	const head = `RTO ${order} (AWB ${x.forward_awb ?? '-'}) marked delivered ${day}${late ? `, reached us only ${late}` : ''}. On opening: ${finding}.`.replace(`marked delivered ${day}. On`, `delivered back ${day}. On`);
	const max = SHIPROCKET_REMARKS_MAX;
	const pack = x.links.packing && head.length + 16 + x.links.packing.length <= max ? ` Packing video: ${x.links.packing}` : '';
	const titles = x.items.map((i) => i.title.replace(/\s+/g, ' ').trim()).filter(Boolean).join('; ');
	const room = max - head.length - pack.length - ' Item: .'.length;
	const item = titles && room >= 15 ? ` Item: ${titles.length > room ? titles.slice(0, room - 1).trimEnd() + '…' : titles + '.'}` : '';
	const tail = ' Unboxing video and AWB photo attached.';
	const out = head + item + pack;
	return (out.length + tail.length <= max ? out + tail : out).slice(0, max);
}

/** A ticket was raised, but the courier has not sent its number yet: DRC keeps '9001 pending' in its place (tickets.ts, pendingRef). */
export const isPendingRef = (ref: string | null | undefined): boolean => / pending$/i.test(String(ref ?? '').trim());
