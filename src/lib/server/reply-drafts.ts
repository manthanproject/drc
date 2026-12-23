// Courier replies DRC drafts (0032). The relay calls GET /api/mail/drafts every 10 minutes (after sending new mail):
// planDrafts() decides what each ticket needs, queues new drafts and retires stale ones; the relay creates / removes
// them in Gmail and reports back with POST. Pages read draftView() for the ticket cards.
import { error } from '@sveltejs/kit';
import { db } from './supabase.ts';
import { rtosByIds, settings } from './rto-data.ts';
import { mailFor } from './ticket-desk.ts';
import { UUID } from './actions.ts';
import { buildTicketDesk, type DeskClaim, type TicketSummary } from '#lib/ticket-desk.ts';
import { ticketNoOfRef } from '#lib/ticket-mail.ts';
import { driveFileUrl } from '#lib/claims.ts';
import type { Rto } from '#lib/dashboard.ts';
import { planReply, isPlan, isNeed, fromRemarks, draftLink, type DraftInput, type DraftNeed, type DraftParcel, type DraftPlan, type PodRemarks } from '#lib/reply-drafts.ts';

const CLAIM_COLS =
	'id, rto_id, courier, reason, status, channel, ticket_ref, ticket_url, claimed_amount, expected_amount, approved_amount, raised_at, created_at, ' +
	'closed_at, close_result, next_follow_up_at, last_follow_up_at, follow_ups, escalated_at, pod_remarks, description';
const OPEN = ['raised', 'waiting', 'escalated', 'approved'];
const ACTIVE = ['queued', 'ready', 'failed']; // a draft a ticket still has (failed waits for Try again)

type ClaimX = DeskClaim & { pod_remarks: PodRemarks | null; description: string | null };
export interface DraftRow {
	id: string;
	key: string;
	courier: 'velocity' | 'shiprocket';
	ticket_ref: string;
	purpose: DraftPlan['purpose'];
	thread_id: string | null;
	reply_to: string | null;
	to_addr: string;
	subject: string;
	body: string;
	summary: string | null;
	missing: string[];
	claim_ids: string[];
	status: 'queued' | 'ready' | 'sent' | 'delete' | 'gone' | 'failed';
	discarded: boolean;
	gmail_draft_id: string | null;
	gmail_message_id: string | null;
	gmail_thread_id: string | null;
	error: string | null;
	created_at: string;
	ready_at: string | null;
}

/** What the ticket card shows about replies. */
export interface DraftCard {
	draft: { id: string; status: DraftRow['status']; purpose: DraftRow['purpose']; summary: string | null; missing: string[]; link: string | null; error: string | null; at: string } | null;
	need: DraftNeed | null;
}

const tkey = (courier: string, ref: string) => `${courier}|${ref}`;

/** Unboxing video, photo collage and full-size label photo per parcel, from DRC's own Drive uploads
 *  (already "anyone with the link"). Claims before 15 Oct: separate front / label photos stand in for the collage. */
async function mediaLinks(rtoIds: string[]): Promise<Map<string, { unboxing?: string; photos?: string; label?: string }>> {
	const out = new Map<string, { unboxing?: string; photos?: string; label?: string }>();
	for (let i = 0; i < rtoIds.length; i += 200) {
		const { data, error: e } = await db().from('rto_media').select('rto_id, kind, drive_file_id, uploaded_at')
			.in('rto_id', rtoIds.slice(i, i + 200)).in('kind', ['unboxing_video', 'collage', 'label', 'front']).is('trashed_at', null).order('uploaded_at', { ascending: true });
		if (e) throw new Error(`rto_media: ${e.message}`);
		for (const m of data ?? []) {
			const o = out.get(m.rto_id as string) ?? {};
			const url = driveFileUrl(m.drive_file_id as string);
			if (m.kind === 'unboxing_video') o.unboxing = url; // newest wins
			else if (m.kind === 'collage') o.photos = url;
			else if (m.kind === 'label') o.label = url;
			else if (m.kind === 'front' && !o.photos) o.photos = url;
			out.set(m.rto_id as string, o);
		}
	}
	return out;
}

/** Every live ticket with what the composer needs. */
async function inputs(now: number): Promise<{ list: { t: TicketSummary; x: DraftInput }[] }> {
	const [c, s] = await Promise.all([db().from('claims').select(CLAIM_COLS).not('ticket_ref', 'is', null).in('status', OPEN).limit(2000), settings()]);
	if (c.error) throw new Error(`claims: ${c.error.message}`);
	const claims = (c.data ?? []) as unknown as ClaimX[];
	if (!claims.length) return { list: [] };
	const nos = [...new Set(claims.map((x) => ticketNoOfRef(x.ticket_ref)).filter(Boolean))];
	const rtoIds = [...new Set(claims.map((x) => x.rto_id))];
	const [rtos, mail, media] = await Promise.all([rtosByIds(rtoIds), mailFor(nos), mediaLinks(rtoIds)]);
	const rto = new Map<string, Rto>(rtos.map((r) => [r.id, r]));
	const claim = new Map(claims.map((x) => [x.id, x]));
	const tickets = buildTicketDesk(claims, rtos, s.rules, now, mail);
	const list = tickets
		.filter((t) => t.mail && t.parcels.some((p) => OPEN.includes(p.status)))
		.map((t) => {
			const parcels: DraftParcel[] = t.parcels
				.filter((p) => OPEN.includes(p.status))
				.map((p) => {
					const cx = claim.get(p.claimId);
					const r = rto.get(p.rtoId);
					const rem = fromRemarks(cx?.description);
					const m = media.get(p.rtoId) ?? {};
					return {
						claimId: p.claimId, orderName: p.orderName || p.label, awb: p.awb, carrier: p.carrier, reason: p.reason, status: p.status,
						raisedAt: p.raisedAt, rtoDeliveredAt: r?.rto_delivered_at ?? null, lastMoveAt: r?.last_movement_at ?? r?.last_event_at ?? null,
						podRemarks: cx?.pod_remarks ?? null, product: rem.product, links: { unboxing: m.unboxing ?? null, photos: m.photos ?? null, label: m.label ?? null, packing: rem.packing }
					};
				});
			// the courier may have moved the case to a new ticket no. in the same thread: quote the one they use now
			const refNo = ticketNoOfRef(t.ref);
			const live = t.mail?.messages.find((m) => m.direction === 'in' && m.kind !== 'ack')?.via_ticket || refNo;
			const x: DraftInput = { courier: t.courier, ref: t.ref, ticketNo: live, firstTicket: live !== refNo ? refNo : null, state: t.state, parcels, mail: t.mail, lastFollowAt: t.lastFollowAt, now };
			return { t, x };
		});
	return { list };
}

async function retire(d: Pick<DraftRow, 'id' | 'status'>, nowIso: string) {
	const next = d.status === 'ready' ? { status: 'delete' } : { status: 'gone', done_at: nowIso };
	const { error: e } = await db().from('mail_drafts').update(next).eq('id', d.id).in('status', ACTIVE);
	if (e) throw new Error(`mail_drafts: ${e.message}`);
}

/** Decide every ticket's draft: queue new ones, mark sent ones, retire stale ones. Returns what changed. */
export async function planDrafts(now = Date.now()) {
	const nowIso = new Date(now).toISOString();
	const { list } = await inputs(now);
	const { data: openRows, error: e } = await db().from('mail_drafts').select('*').in('status', ACTIVE).limit(500);
	if (e) throw new Error(`mail_drafts: ${e.message}`);
	const open = new Map<string, DraftRow[]>();
	for (const d of (openRows ?? []) as DraftRow[]) {
		const k = tkey(d.courier, d.ticket_ref);
		open.set(k, [...(open.get(k) ?? []), d]);
	}

	const plans = list.map(({ t, x }) => ({ t, x, p: planReply(x) }));
	const want = plans.map((y) => (isPlan(y.p) ? y.p.key : null)).filter((k): k is string => !!k);
	const seen = new Set<string>();
	for (let i = 0; i < want.length; i += 200) {
		const { data, error: e2 } = await db().from('mail_drafts').select('key').in('key', want.slice(i, i + 200));
		if (e2) throw new Error(`mail_drafts: ${e2.message}`);
		for (const r of data ?? []) seen.add(r.key as string);
	}

	let queued = 0, sent = 0, retired = 0;
	const live = new Set<string>();
	for (const { t, x, p } of plans) {
		const k = tkey(t.courier, t.ref);
		live.add(k);
		// one draft per ticket: keep the one for today's plan (or the newest), retire any other
		const rows = (open.get(k) ?? []).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
		let cur: DraftRow | null = rows.find((d) => isPlan(p) && d.key === p.key) ?? rows[0] ?? null;
		for (const d of rows) if (d !== cur) {
			await retire(d, nowIso);
			retired++;
		}
		// our own email on the ticket after the draft was made: JD sent it (or answered another way)
		if (cur) {
			const since = Date.parse(cur.ready_at ?? cur.created_at);
			if (x.mail?.messages.some((m) => m.direction === 'out' && Date.parse(m.received_at) > since)) {
				const { error: e3 } = await db().from('mail_drafts').update({ status: cur.status === 'ready' ? 'sent' : 'gone', done_at: nowIso }).eq('id', cur.id).in('status', ACTIVE);
				if (e3) throw new Error(`mail_drafts: ${e3.message}`);
				sent++;
				cur = null;
			}
		}
		if (isPlan(p)) {
			if (cur && cur.key === p.key) continue;
			if (cur) {
				await retire(cur, nowIso);
				retired++;
			}
			if (seen.has(p.key)) continue; // made once already (sent or discarded): not again
			const { error: e4 } = await db().from('mail_drafts').insert({
				key: p.key, courier: t.courier, ticket_ref: t.ref, purpose: p.purpose, thread_id: p.threadId, reply_to: p.replyTo, to_addr: p.to,
				subject: p.subject, body: p.body, summary: p.summary, missing: p.missing, claim_ids: p.claimIds
			});
			if (e4 && !/duplicate key/.test(e4.message)) throw new Error(`mail_drafts: ${e4.message}`);
			if (!e4) queued++;
		} else if (cur) {
			await retire(cur, nowIso); // nothing to say any more (they replied, it is being answered, claims closed)
			retired++;
		}
	}
	// tickets with no live claim left
	for (const [k, rows] of open) if (!live.has(k)) for (const d of rows) {
		await retire(d, nowIso);
		retired++;
	}
	return { queued, sent, retired };
}

/** GET for the relay: plan, then hand over what to create and what to remove in Gmail. */
export async function relayWork() {
	const plan = await planDrafts();
	const [c, r] = await Promise.all([
		db().from('mail_drafts').select('id, thread_id, reply_to, to_addr, subject, body').eq('status', 'queued').order('created_at').limit(20),
		db().from('mail_drafts').select('id, gmail_draft_id').eq('status', 'delete').limit(50)
	]);
	if (c.error) throw new Error(`mail_drafts: ${c.error.message}`);
	if (r.error) throw new Error(`mail_drafts: ${r.error.message}`);
	return {
		plan,
		create: (c.data ?? []).map((d) => ({ id: d.id, thread_id: d.thread_id, reply_to: d.reply_to, to: d.to_addr, subject: d.subject, body: d.body })),
		remove: (r.data ?? []).map((d) => ({ id: d.id, gmail_draft_id: d.gmail_draft_id }))
	};
}

const obj = (raw: unknown) => (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
const ids = (v: unknown) => (Array.isArray(v) ? v : []);
const str = (v: unknown, n = 200) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);

/** POST from the relay: {created: [{id, draft_id, message_id, thread_id}], removed: [id], failed: [{id, error}]} */
export async function relayDone(raw: unknown) {
	const b = obj(raw);
	const now = new Date().toISOString();
	let created = 0, removed = 0, failed = 0;
	for (const c of ids(b.created).slice(0, 50)) {
		const x = obj(c);
		if (typeof x.id !== 'string' || !UUID.test(x.id) || !str(x.draft_id)) continue;
		const gmail = { gmail_draft_id: str(x.draft_id), gmail_message_id: str(x.message_id), gmail_thread_id: str(x.thread_id) };
		const { data: up, error: e } = await db().from('mail_drafts')
			.update({ status: 'ready', ...gmail, ready_at: now, error: null })
			.eq('id', x.id).eq('status', 'queued').select('id');
		if (e) throw new Error(`mail_drafts: ${e.message}`);
		if (!up?.length) {
			// discarded or no longer needed while Gmail was making it: remove it from Gmail on the next run
			const { error: e2 } = await db().from('mail_drafts').update({ status: 'delete', ...gmail }).eq('id', x.id).eq('status', 'gone').is('gmail_draft_id', null);
			if (e2) throw new Error(`mail_drafts: ${e2.message}`);
		}
		created++;
	}
	for (const id of ids(b.removed).slice(0, 100)) {
		if (typeof id !== 'string' || !UUID.test(id)) continue;
		const { error: e } = await db().from('mail_drafts').update({ status: 'gone', done_at: now }).eq('id', id).eq('status', 'delete');
		if (e) throw new Error(`mail_drafts: ${e.message}`);
		removed++;
	}
	for (const f of ids(b.failed).slice(0, 50)) {
		const x = obj(f);
		if (typeof x.id !== 'string' || !UUID.test(x.id)) continue;
		const { error: e } = await db().from('mail_drafts').update({ status: 'failed', error: str(x.error, 500) ?? 'Gmail refused it' }).eq('id', x.id).eq('status', 'queued');
		if (e) throw new Error(`mail_drafts: ${e.message}`);
		failed++;
	}
	return { created, removed, failed };
}

// ---------- the ticket cards ----------

/** Draft (or the one question DRC needs answered) per ticket key 'courier|#ref', for the Tickets page. */
export async function draftView(now = Date.now()): Promise<Record<string, DraftCard>> {
	const out: Record<string, DraftCard> = {};
	const { data, error: e } = await db().from('mail_drafts').select('id, key, courier, ticket_ref, status, purpose, summary, missing, thread_id, gmail_thread_id, gmail_message_id, error, created_at, ready_at')
		.in('status', ['queued', 'ready', 'failed']).order('created_at', { ascending: false }).limit(500);
	if (e) throw new Error(`mail_drafts: ${e.message}`);
	for (const d of data ?? []) {
		const k = tkey(d.courier as string, d.ticket_ref as string);
		if (out[k]?.draft) continue;
		out[k] = {
			need: null,
			draft: {
				id: d.id as string, status: d.status as DraftRow['status'], purpose: d.purpose as DraftRow['purpose'], summary: (d.summary as string) ?? null, missing: (d.missing as string[]) ?? [],
				link: d.status === 'ready' ? draftLink((d.gmail_thread_id as string) ?? (d.thread_id as string) ?? null, (d.gmail_message_id as string) ?? null) : null,
				error: (d.error as string) ?? null, at: (d.ready_at as string) ?? (d.created_at as string)
			}
		};
	}
	// what DRC needs from JD (POD remarks, missing evidence, a new label photo) where the courier wrote last
	const { list } = await inputs(now);
	for (const { t, x } of list) {
		if (!t.mail?.lastIn || t.mail.answered) continue;
		const p = planReply(x);
		if (!isNeed(p)) continue;
		const k = tkey(t.courier, t.ref);
		out[k] = { draft: out[k]?.draft ?? null, need: p };
	}
	return out;
}

/** How many drafts are waiting in Gmail for JD to send (Home card). */
export async function readyCount(): Promise<number> {
	const { count, error: e } = await db().from('mail_drafts').select('id', { count: 'exact', head: true }).eq('status', 'ready');
	return e ? 0 : count ?? 0;
}

// ---------- JD's actions ----------

/** {id, action: discard | retry} */
export async function draftAction(raw: unknown) {
	const b = obj(raw);
	if (typeof b.id !== 'string' || !UUID.test(b.id)) error(400, 'Which draft?');
	const { data, error: e } = await db().from('mail_drafts').select('id, status').eq('id', b.id).maybeSingle();
	if (e) throw new Error(`mail_drafts: ${e.message}`);
	if (!data) error(404, 'Draft not found');
	if (b.action === 'retry') {
		if (data.status !== 'failed') error(409, 'Only a failed draft can be tried again');
		const { error: e2 } = await db().from('mail_drafts').update({ status: 'queued', error: null }).eq('id', b.id);
		if (e2) throw new Error(`mail_drafts: ${e2.message}`);
		return { status: 'queued' };
	}
	if (b.action !== 'discard') error(400, 'Unknown action');
	const next = data.status === 'ready' ? { status: 'delete', discarded: true } : { status: 'gone', discarded: true, done_at: new Date().toISOString() };
	if (!['queued', 'ready', 'failed'].includes(data.status as string)) error(409, 'This draft is already done');
	const { error: e3 } = await db().from('mail_drafts').update(next).eq('id', b.id);
	if (e3) throw new Error(`mail_drafts: ${e3.message}`);
	return { status: next.status };
}

/** {claim_ids[], answer: none | written} → saved on the claims; the next relay run drafts the reply. */
export async function podAnswer(raw: unknown) {
	const b = obj(raw);
	const list = ids(b.claim_ids).filter((x): x is string => typeof x === 'string' && UUID.test(x)).slice(0, 50);
	if (!list.length) error(400, 'Which claims?');
	if (b.answer !== 'none' && b.answer !== 'written') error(400, 'Answer none or written');
	const { error: e } = await db().from('claims').update({ pod_remarks: b.answer }).in('id', list);
	if (e) throw new Error(`claims: ${e.message}`);
	const plan = await planDrafts().catch((x) => ({ error: String(x) }));
	return { n: list.length, plan };
}
