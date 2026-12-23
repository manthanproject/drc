// Courier replies DRC drafts by itself (21 Dec 2026). Pure, tested.
// The Gmail relay (Apps Script in admin@dropy.in) turns each plan into a Gmail draft from support@dropy.in;
// JD opens it, reads it and presses Send. DRC never sends anything.
import { dateLong, claimReasonLabel } from './claims.ts';
import { SHIPROCKET_SUPPORT_EMAIL, VELOCITY_SUPPORT_EMAIL } from './followups.ts';
import { flat, unwrap, type TicketMailState, type MailRow } from './ticket-mail.ts';

export type DraftPurpose = 'evidence' | 'pod_answer' | 'follow_up' | 'pushback' | 'new_ticket';
export type PodRemarks = 'none' | 'written';
type Courier = 'velocity' | 'shiprocket';

export interface DraftParcel {
	claimId: string;
	orderName: string; // '#Dropy-4204Z'
	awb: string;
	carrier: string; // 'DTDC'
	reason: string; // wrong_product, damaged, missing_items, mdnd, lost …
	status: string; // raised / waiting / escalated / approved
	raisedAt: string | null;
	rtoDeliveredAt: string | null;
	lastMoveAt: string | null; // last courier scan, for lost parcels
	podRemarks: PodRemarks | null;
	product: string | null; // what we shipped, for the packing-video line
	/** photos = the collage (or the separate photos of claims before 15 Oct); label = the AWB label photo, full size */
	links: { unboxing?: string | null; photos?: string | null; label?: string | null; packing?: string | null };
}

export interface DraftInput {
	courier: Courier;
	ref: string; // '#10908471'
	ticketNo: string; // '10908471': the courier's live ticket (its newest reply), quoted in every draft
	firstTicket?: string | null; // the DRC ticket no. when the courier has since moved the case to ticketNo
	state: 'reply_now' | 'replied' | 'follow_now' | 'waiting' | 'credit_due' | 'closed';
	parcels: DraftParcel[]; // open + approved claims on the ticket
	mail: TicketMailState | null;
	lastFollowAt: string | null;
	now: number;
}

export interface DraftPlan {
	key: string; // one draft per key, ever (a discarded draft is not made again)
	purpose: DraftPurpose;
	threadId: string | null; // null = a new email (new ticket)
	replyTo: string | null; // gmail_id we answer
	to: string;
	subject: string;
	body: string;
	/** one line for the ticket card: what the draft contains */
	summary: string;
	/** what the courier asked that the draft does not answer (JD adds it, or replies himself) */
	missing: string[];
	claimIds: string[];
}

/** DRC needs one answer from JD before it can draft. */
export interface DraftNeed {
	need: 'pod_remarks' | 'no_evidence' | 'label_photo';
	claimIds: string[];
	text: string;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const SIGN = ['', 'Team Dropy | Dropy.in | support@dropy.in'];
const LIVE = new Set(['raised', 'waiting', 'escalated']);
export const LIFECYCLE_DAYS = 60;

export const supportEmail = (c: Courier) => (c === 'velocity' ? VELOCITY_SUPPORT_EMAIL : SHIPROCKET_SUPPORT_EMAIL);
const re = (s: string | null | undefined) => {
	const t = String(s ?? '').trim();
	return /^re:/i.test(t) ? t : `Re: ${t}`;
};
const ms = (iso: string | null | undefined) => {
	const t = iso ? Date.parse(iso) : NaN;
	return Number.isNaN(t) ? null : t;
};

// ---------- what the courier asked ----------

export type AskItem = 'unboxing' | 'pod_copy' | 'photos_label' | 'photos_contents' | 'packing' | 'pod_remarks' | 'other';

/** "negative remarks … on the POD", "remarks were mentioned on the POD while accepting" */
export const asksPodRemarks = (t: string) => /(negative )?remarks?\b[^.?]{0,60}\b(pod|proof of delivery)|\b(pod|proof of delivery)\b[^.?]{0,60}\bremarks?\b/i.test(flat(t));
/** "the AWB number is not clearly visible in the video" */
export const awbNotVisible = (t: string) => /awb[^.]{0,40}not (clearly )?visible|label[^.]{0,30}not (clearly )?visible|not (clearly )?visible[^.]{0,30}(awb|label)/i.test(flat(t));
/** Shiprocket closed the old ticket and wants a new one */
export const wantsNewTicket = (t: string) => /create a new ticket|raise a new ticket|previously resolved and closed/i.test(flat(t));
/** "raised beyond the prescribed timeline / stipulated TAT / after the escalation window" */
export const lateRejection = (t: string) =>
	/beyond (?:the )?(?:\w+ )?(?:tat|timeline|window)|after the [\w'\- ]{0,30}escalation window|raised after 48 hours|reported beyond/i.test(flat(t));

function itemOf(text: string): AskItem {
	const t = text.toLowerCase();
	if (asksPodRemarks(t)) return 'pod_remarks';
	if (/unboxing|video/.test(t)) return 'unboxing';
	if (/proof of delivery|\bpod\b/.test(t)) return 'pod_copy';
	if (/content|inside|item/.test(t) && /photo|image|picture/.test(t)) return 'photos_contents';
	if (/photo|image|picture|label|awb/.test(t)) return 'photos_label';
	if (/packing|pre-?dispatch/.test(t)) return 'packing';
	return 'other';
}

/** The numbered list in the courier's email ("1) An unboxing video … 2) A copy of the POD …"), else []. */
export function askList(body: string): { n: number; text: string; item: AskItem }[] {
	const out: { n: number; text: string; item: AskItem }[] = [];
	const rx = /(?:^|\n|\s)(\d)[).]\s+([^\n]+?)(?=\s+\d[).]\s|\n|$)/g;
	for (const m of unwrap(body).matchAll(rx)) {
		const n = Number(m[1]);
		if (out.some((x) => x.n === n) || n < 1 || n > 9) continue;
		const text = m[2].trim();
		if (text.length < 6) continue;
		out.push({ n, text, item: itemOf(text) });
	}
	return out.sort((a, b) => a.n - b.n);
}

// ---------- the wording ----------

const ticketLine = (x: DraftInput) => `Ticket ${x.ticketNo}${x.firstTicket ? ` (first raised as ${x.firstTicket})` : ''}`;
const headLine = (x: DraftInput, p: DraftParcel) => `${x.ticketNo ? `${ticketLine(x)} · ` : ''}AWB ${p.awb} · Order ${p.orderName}`;
const parcelHead = (x: DraftInput, ps: DraftParcel[]) => (ps.length === 1 ? [headLine(x, ps[0])] : [ticketLine(x), ...ps.map((p) => `AWB ${p.awb} · ${p.orderName}`)]);

const found = (reason: string) =>
	reason === 'wrong_product' ? 'The wrong product was found only when we opened it.'
	: reason === 'damaged' ? 'The damage was found only when we opened it.'
	: reason === 'missing_items' || reason === 'empty_box' ? 'The missing items were found only when we opened it.'
	: 'The problem was found only when we opened the parcel.';

const podAnswer = (p: DraftParcel) =>
	p.podRemarks === 'written'
		? ['Yes. We wrote negative remarks on the POD when we accepted this RTO parcel.']
		: [
				'No negative remarks were written on the POD. The RTO parcel came back sealed, with no visible damage or tampering, so there was nothing to note at the time of delivery.',
				found(p.reason)
			];

const packingLine = (p: DraftParcel) => (p.links.packing ? [`Packing video before dispatch, showing the correct item${p.product ? ` (${p.product})` : ''}:`, p.links.packing] : []);

/**
 * The evidence for one parcel, in the courier's own numbering when they sent a list.
 * Returns the lines and the asked items it could not answer.
 */
function evidenceLines(p: DraftParcel, asks: ReturnType<typeof askList>, notVisible: boolean): { lines: string[]; missing: string[]; given: number } {
	const lines: string[] = [];
	const missing: string[] = [];
	let given = 0;
	const usedVideo = { v: false };
	const item = (n: number | null, label: string, link: string) => {
		lines.push(`${n === null ? '' : `${n}) `}${label}:`, link, '');
		given++;
	};
	if (notVisible) {
		// they could not read the AWB: the full-size label photo, else (first time only, see evidenceReply) the collage
		const l = p.links.label ?? p.links.photos;
		if (l) {
			lines.push(p.links.label ? 'Close-up photo of the AWB label on the RTO parcel (full size):' : 'Photos of the RTO parcel, label and all sides:', l, '');
			given++;
		}
		if (!asks.length) return { lines, missing, given }; // nothing else was asked: keep it to the label
	}
	const list = asks.length ? asks : [{ n: 1, text: '', item: 'unboxing' as AskItem }, { n: 2, text: '', item: 'photos_label' as AskItem }];
	for (const a of list) {
		const n = asks.length ? a.n : null;
		if (a.item === 'unboxing' && p.links.unboxing) {
			item(n, 'Unboxing video of the RTO parcel', p.links.unboxing);
			usedVideo.v = true;
		} else if (a.item === 'photos_label' && (p.links.label || p.links.photos) && !notVisible) {
			if (p.links.photos) item(n, 'Photos of the parcel, label and all sides', p.links.photos);
			if (p.links.label) item(p.links.photos ? null : n, p.links.photos ? 'AWB label, full size' : 'Photo of the AWB label (full size)', p.links.label);
		}
		else if (a.item === 'photos_contents' && p.links.unboxing) {
			if (usedVideo.v) {
				lines.push(`${n === null ? '' : `${n}) `}What was inside: shown in the unboxing video above.`, '');
				given++;
			} else item(n, "The shipment's contents, shown in the unboxing video", p.links.unboxing);
		} else if (a.item === 'packing' && p.links.packing) item(n, 'Packing video before dispatch', p.links.packing);
		else if (a.item === 'pod_remarks') continue; // answered above the list
		else if (asks.length && a.item !== 'pod_copy') missing.push(`${a.n}) ${a.text}`);
		else if (asks.length && a.item === 'pod_copy') continue; // "any two of": the POD copy is the courier's document
	}
	if (!asks.some((a) => a.item === 'packing')) lines.push(...packingLine(p), ...(p.links.packing ? [''] : []));
	return { lines, missing, given };
}

// ---------- the plan ----------

/** What DRC should draft for this ticket now, what it needs from JD first, or nothing. */
export function planReply(x: DraftInput): DraftPlan | DraftNeed | null {
	const parcels = x.parcels.filter((p) => LIVE.has(p.status) || p.status === 'approved');
	if (!parcels.length || !x.mail?.messages.length) return null;
	const live = parcels.filter((p) => LIVE.has(p.status));
	const m = x.mail;
	const lastIn = m.lastIn;
	const latest = m.messages.find((r) => r.kind !== 'ack') ?? m.messages[0];
	const lastOut = m.messages.find((r) => r.direction === 'out') ?? null;

	// 1. the courier wrote last and wants something
	if (lastIn && !m.answered && live.length) {
		const body = lastIn.body ?? '';
		if (lastIn.kind === 'needs_reply' || lastIn.kind === 'closed') {
			if (x.courier === 'shiprocket' && (wantsNewTicket(body) || lastIn.kind === 'closed')) return newTicket(x, live, lastIn);
			return evidenceReply(x, live, lastIn);
		}
		if (lastIn.kind === 'update' && wantsNewTicket(body) && x.courier === 'shiprocket') return newTicket(x, live, lastIn);
		if (lastIn.kind === 'update' && (asksPodRemarks(body) || awbNotVisible(body))) return evidenceReply(x, live, lastIn);
		if (lastIn.kind === 'rejected' && lateRejection(body)) return pushback(x, live, lastIn);
	}

	// 2. our follow-up is due: nothing from them since our last mail / since the ticket was raised
	if (x.state === 'follow_now' && latest) return followUp(x, parcels, latest, lastOut);
	return null;
}

function evidenceReply(x: DraftInput, ps: DraftParcel[], lastIn: MailRow): DraftPlan | DraftNeed | null {
	const body = lastIn.body ?? '';
	const asks = askList(body);
	const podAsked = asksPodRemarks(body);
	// they asked for something DRC does not keep (CCTV, invoice …): JD answers that one himself
	if (!asks.length && !podAsked && lastIn.kind !== 'closed' && !/unboxing|video|photo|image|label|awb|proof|evidence/i.test(body)) return null;
	if (podAsked) {
		const open = ps.filter((p) => !p.podRemarks);
		if (open.length)
			return { need: 'pod_remarks', claimIds: open.map((p) => p.claimId), text: `${x.courier === 'velocity' ? 'Velocity' : 'Shiprocket'} asks: were negative remarks written on the POD when you accepted the RTO parcel?` };
	}
	const notVisible = awbNotVisible(body);
	if (notVisible) {
		// asked again ("still not clearly visible"): never send back what they already could not read
		const before = (x.mail?.messages ?? []).filter((r) => r.direction === 'in' && r.gmail_id !== lastIn.gmail_id && r.received_at < lastIn.received_at && awbNotVisible(r.body ?? ''));
		const repeat = /\bstill\b[^.]{0,40}not (clearly )?visible/i.test(flat(body)) || before.length > 0;
		const sent = (x.mail?.messages ?? []).filter((r) => r.direction === 'out').map((r) => r.body ?? '').join('\n');
		const fresh = (p: DraftParcel) => !!p.links.label && !sent.includes(p.links.label);
		if (repeat && !ps.every(fresh)) {
			const who = x.courier === 'velocity' ? 'Velocity' : 'Shiprocket';
			const bad = ps.filter((p) => !fresh(p));
			return {
				need: 'label_photo',
				claimIds: bad.map((p) => p.claimId),
				text: `${who} still can't read the AWB on what we sent${ps.length > 1 ? ` (${bad.map((p) => p.orderName).join(', ')})` : ''}. DRC has no new full-size label photo for ${bad.length > 1 ? 'these parcels' : 'this parcel'}: reply yourself with a sharp close-up of the label attached.`
			};
		}
	}
	const out: string[] = ['Hi Team,', ''];
	const missing: string[] = [];
	let given = 0;
	for (const p of ps.slice(0, 10)) {
		out.push(headLine(x, p));
		if (p.raisedAt && lastIn.kind === 'closed') out.push(`First raised on ${dateLong(p.raisedAt)}.`);
		out.push('');
		if (podAsked) out.push(...podAnswer(p), '');
		const ev = evidenceLines(p, asks, notVisible);
		if (ev.lines.length && !podAsked && !notVisible) out.push('Here are the details you asked for:', '');
		out.push(...ev.lines);
		missing.push(...ev.missing.filter((s) => !missing.includes(s)));
		given += ev.given;
	}
	if (!given && !podAsked)
		return { need: 'no_evidence', claimIds: ps.map((p) => p.claimId), text: 'No unboxing video or photos are saved on this claim yet: add them on the parcel page and DRC drafts the reply.' };
	out.push(lastIn.kind === 'closed' ? 'Please reopen the ticket and take the claim forward.' : 'Please take the claim forward.', ...SIGN);
	const parts = [podAsked ? `POD: ${ps[0].podRemarks === 'written' ? 'remarks written' : 'no remarks'}` : '', ...contents(out)].filter(Boolean);
	return {
		key: `${podAsked ? 'pod_answer' : 'evidence'}:${lastIn.gmail_id}`,
		purpose: podAsked ? 'pod_answer' : 'evidence',
		threadId: lastIn.thread_id,
		replyTo: lastIn.gmail_id,
		to: supportEmail(x.courier),
		subject: re(lastIn.subject),
		body: tidy(out),
		summary: parts.join(' · '),
		missing,
		claimIds: ps.map((p) => p.claimId)
	};
}

/** What a draft carries, for the one-line summary on the ticket card. */
function contents(lines: string[]): string[] {
	const t = lines.join('\n');
	return [
		/^\d?\)? ?Unboxing video|shown in the unboxing video/m.test(t) ? 'unboxing video' : '',
		/AWB label.*full size/.test(t) ? 'label photo (full size)' : '',
		/^\d?\)? ?Photos of the (RTO )?parcel/m.test(t) ? 'collage' : '',
		/Packing video before dispatch/.test(t) ? 'packing video' : ''
	].filter(Boolean);
}

/** Shiprocket closed the ticket (no reply in time) or says "create a new ticket": a fresh email with everything. */
function newTicket(x: DraftInput, ps: DraftParcel[], lastIn: MailRow): DraftPlan | DraftNeed {
	const p = ps[0];
	const what = p.reason === 'mdnd' ? 'RTO marked delivered but not received' : `${claimReasonLabel(p.reason)} in RTO`;
	const out = ['Hi Team,', ''];
	const orig = x.firstTicket ?? x.ticketNo;
	const first = p.raisedAt ? `We first raised it on ${dateLong(p.raisedAt)} as ticket ${orig}` : `We first raised it as ticket ${orig}`;
	out.push(`Please raise a delivery dispute for AWB ${p.awb} (${p.orderName}). ${first}. That ticket is now closed${wantsNewTicket(lastIn.body ?? '') ? ' and you asked us to raise a new one' : ''}.`, '');
	const ev = evidenceLines(p, [], false);
	if (!ev.given) return { need: 'no_evidence', claimIds: [p.claimId], text: 'Shiprocket wants a new ticket, but no unboxing video or photos are saved on this claim: add them on the parcel page first.' };
	out.push(...ev.lines, 'Please take the claim forward.', ...SIGN);
	return {
		key: `new_ticket:${lastIn.gmail_id}`,
		purpose: 'new_ticket',
		threadId: null,
		replyTo: null,
		to: SHIPROCKET_SUPPORT_EMAIL,
		subject: `${what} - AWB ${p.awb} (${p.orderName}) - earlier ticket ${x.ticketNo}`,
		body: tidy(out),
		summary: ['New email to Shiprocket', ...contents(ev.lines)].join(' · '),
		missing: [],
		claimIds: [p.claimId]
	};
}

/** The dispute window: Velocity 48 h (DTDC 72 h), Shiprocket 72 h. */
export const windowHours = (courier: Courier, carrier: string) => (courier === 'shiprocket' || /^dtdc/i.test(carrier) ? 72 : 48);

/** Rejected as "raised late", but DRC can show it was raised inside the window. */
function pushback(x: DraftInput, ps: DraftParcel[], lastIn: MailRow): DraftPlan | null {
	const inTime = ps.filter((p) => {
		const d = ms(p.rtoDeliveredAt);
		const r = ms(p.raisedAt);
		return d !== null && r !== null && r >= d && r - d <= windowHours(x.courier, p.carrier) * HOUR;
	});
	if (!inTime.length) return null;
	const out = ['Hi Team,', ''];
	for (const p of inTime) {
		const h = Math.max(1, Math.round((ms(p.raisedAt)! - ms(p.rtoDeliveredAt)!) / HOUR));
		out.push(headLine(x, p), '');
		out.push(
			`This was not raised late. The RTO was delivered back on ${dateLong(p.rtoDeliveredAt)} and we raised it on ${dateLong(p.raisedAt)}, ${h} hours later, inside the ${windowHours(x.courier, p.carrier)}-hour window.`,
			''
		);
	}
	out.push('Please review the claim again.', ...SIGN);
	return {
		key: `pushback:${lastIn.gmail_id}`,
		purpose: 'pushback',
		threadId: lastIn.thread_id,
		replyTo: lastIn.gmail_id,
		to: supportEmail(x.courier),
		subject: re(lastIn.subject),
		body: tidy(out),
		summary: `Not late: raised within ${windowHours(x.courier, inTime[0].carrier)} h of the RTO delivery`,
		missing: [],
		claimIds: inTime.map((p) => p.claimId)
	};
}

function followUp(x: DraftInput, ps: DraftParcel[], latest: MailRow, lastOut: MailRow | null): DraftPlan {
	const live = ps.filter((p) => LIVE.has(p.status));
	const shown = live.length ? live : ps;
	const since = lastOut ? `our mail of ${dateLong(lastOut.received_at)}` : x.lastFollowAt ? `our follow-up of ${dateLong(x.lastFollowAt)}` : 'this ticket';
	// Velocity closes a parcel with no final status 60 days on, in the seller's favour
	const stale = live.filter((p) => p.reason === 'lost' && ms(p.lastMoveAt) !== null && x.now - ms(p.lastMoveAt)! > LIFECYCLE_DAYS * DAY);
	let ask: string;
	if (!live.length) ask = 'Please share the credit note for these.';
	else if (stale.length === live.length)
		ask =
			stale.length === 1
				? `The parcel has had no scan since ${dateLong(stale[0].lastMoveAt)}, well past your ${LIFECYCLE_DAYS}-day lifecycle. Please close it in our favour and share the credit note.`
				: `These parcels have had no scan for over ${LIFECYCLE_DAYS} days, past your lifecycle. Please close them in our favour and share the credit notes.`;
	else ask = 'Please take the claim forward and share the outcome.';
	const out = ['Hi Team,', '', ...parcelHead(x, shown), '', `Following up on ${since}. ${ask}`, ...SIGN];
	return {
		key: `follow_up:${x.ref}:${latest.gmail_id}`,
		purpose: 'follow_up',
		threadId: latest.thread_id,
		replyTo: latest.gmail_id,
		to: supportEmail(x.courier),
		subject: re(latest.subject),
		body: tidy(out),
		summary: !live.length ? 'Follow-up: credit note' : stale.length === live.length ? `Follow-up: past the ${LIFECYCLE_DAYS}-day lifecycle, close in our favour` : 'Follow-up',
		missing: [],
		claimIds: shown.map((p) => p.claimId)
	};
}

/** From the claim's saved remarks: the packing-video link and what we shipped. */
export function fromRemarks(description: string | null | undefined): { packing: string | null; product: string | null } {
	const d = String(description ?? '');
	const pk = d.match(/packing video[^:\n]*:\s*(https:\/\/drive\.google\.com\/file\/d\/[\w-]+)/i);
	const items = d.match(/Affected items?: ([^\n]+)/i)?.[1] ?? d.match(/ Item: (.+?)(?:\.(?: |$)| Packing video:| Unboxing video|$)/)?.[1] ?? null;
	const product = items
		? items.split(';').map((t) => t.replace(/\s*\(qty \d+\)\.?\s*$/i, '').replace(/\.$/, '').trim()).filter(Boolean).slice(0, 2).join(', ').slice(0, 120) || null
		: null;
	return { packing: pk ? `${pk[1]}/view` : null, product };
}

const tidy = (lines: string[]) => lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();

export const isNeed = (p: DraftPlan | DraftNeed | null): p is DraftNeed => !!p && 'need' in p;
export const isPlan = (p: DraftPlan | DraftNeed | null): p is DraftPlan => !!p && 'key' in p;

/** Gmail link for a draft: a reply sits in its thread, a new email opens from Drafts. */
export const draftLink = (threadId: string | null, messageId: string | null) =>
	threadId ? `https://mail.google.com/mail/?authuser=admin@dropy.in#all/${threadId}` : messageId ? `https://mail.google.com/mail/?authuser=admin@dropy.in#drafts?compose=${messageId}` : 'https://mail.google.com/mail/?authuser=admin@dropy.in#drafts';
