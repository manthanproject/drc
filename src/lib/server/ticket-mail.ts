import { error } from '@sveltejs/kit';
import { DRC_MAIL_TOKEN } from '$app/env/private';
import { db } from './supabase.ts';
import { same } from './auth.ts';
import { parseMail, mailState, adoptThreadMail, ticketNoOfRef, type MailRow, type RawMail } from '#lib/ticket-mail.ts';

/** The Apps Script relay sends x-drc-mail-token. */
export function requireMailToken(request: Request): void {
	const t = request.headers.get('x-drc-mail-token') ?? '';
	if (!DRC_MAIL_TOKEN || !same(t, DRC_MAIL_TOKEN)) error(401, 'Wrong mail token');
}

/**
 * Courier ticket emails from the relay → ticket_mail. A message without a ticket no. (our own reply, an odd format)
 * takes the ticket no. of its Gmail thread. Re-sent messages are ignored (gmail_id is unique).
 */
export async function ingestMail(raw: unknown) {
	const list = (raw && typeof raw === 'object' && Array.isArray((raw as { messages?: unknown }).messages) ? (raw as { messages: unknown[] }).messages : []) as RawMail[];
	if (list.length > 100) error(400, 'Up to 100 messages per call');
	const rows = list.map((m) => (m && typeof m === 'object' ? parseMail(m) : null)).filter((r): r is MailRow => r !== null);
	const skipped = list.length - rows.length;
	if (!rows.length) return { received: list.length, saved: 0, skipped };

	// ticket no. from the same Gmail thread (this batch first, then what is already saved)
	const byThread = new Map<string, string>();
	for (const r of rows) if (r.ticket_no) byThread.set(r.thread_id, r.ticket_no);
	const missing = [...new Set(rows.filter((r) => !r.ticket_no && !byThread.has(r.thread_id)).map((r) => r.thread_id))];
	if (missing.length) {
		const { data, error: e } = await db().from('ticket_mail').select('thread_id, ticket_no').in('thread_id', missing).not('ticket_no', 'is', null).limit(500);
		if (e) throw new Error(`ticket_mail: ${e.message}`);
		for (const x of data ?? []) byThread.set(x.thread_id as string, x.ticket_no as string);
	}
	for (const r of rows) if (!r.ticket_no) r.ticket_no = byThread.get(r.thread_id) ?? null;

	const { data, error: e } = await db().from('ticket_mail').upsert(rows, { onConflict: 'gmail_id', ignoreDuplicates: true }).select('gmail_id');
	if (e) throw new Error(`ticket_mail: ${e.message}`);
	// an older message saved without a ticket no. gets it now that its thread is known
	const known = [...byThread.entries()];
	for (const [thread, no] of known) await db().from('ticket_mail').update({ ticket_no: no }).eq('thread_id', thread).is('ticket_no', null);
	// 0031: our emails count as follow-ups, their "in progress" replies pause the reminder. Never blocks saving the mail.
	const ids = (data ?? []).map((x) => x.gmail_id as string);
	let follow: { followed_up?: number; paused?: number; error?: string } = {};
	if (ids.length) {
		const f = await db().rpc('mail_follow_up', { p_ids: ids });
		follow = f.error ? { error: f.error.message } : ((f.data ?? {}) as typeof follow);
		if (f.error) console.error('mail_follow_up', f.error.message);
	}
	return { received: list.length, saved: data?.length ?? 0, skipped, follow };
}

/** Mark a ticket's courier emails read, with the replies Velocity filed under a new ticket no. in the same threads. */
export async function markSeen(courier: string, ticketNo: string) {
	const { data: t, error: e1 } = await db().from('ticket_mail').select('thread_id').eq('courier', courier).eq('ticket_no', ticketNo).limit(200);
	if (e1) throw new Error(`ticket_mail: ${e1.message}`);
	const threads = [...new Set((t ?? []).map((x) => x.thread_id as string))];
	if (!threads.length) return;
	const { error: e } = await db().from('ticket_mail').update({ seen_at: new Date().toISOString() })
		.eq('courier', courier).in('thread_id', threads).eq('direction', 'in').is('seen_at', null);
	if (e) throw new Error(`ticket_mail: ${e.message}`);
}

/** Home: open tickets where the courier asked / closed / rejected-with-reopen and we have not answered. */
export async function ticketsNeedingReply(claims: { status: string; ticket_ref?: string | null }[]): Promise<number> {
	const nos = [...new Set(claims.filter((c) => ['raised', 'waiting', 'escalated', 'approved'].includes(c.status)).map((c) => ticketNoOfRef(c.ticket_ref)).filter(Boolean))];
	if (!nos.length) return 0;
	const COLS = 'gmail_id, thread_id, courier, ticket_no, direction, received_at, kind, reply_by, seen_at, awb_rows';
	const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
	const { data, error: e } = await db().from('ticket_mail').select(COLS).in('ticket_no', nos.slice(0, 500)).gte('received_at', since).limit(3000);
	if (e) return 0; // never break Home over this
	const rows = (data ?? []) as unknown as MailRow[];
	// replies Velocity filed under a new ticket no. in the same thread count for the DRC ticket
	const threads = [...new Set(rows.map((r) => r.thread_id))].slice(0, 300);
	const t = threads.length ? await db().from('ticket_mail').select(COLS).in('thread_id', threads).gte('received_at', since).limit(3000) : { data: [], error: null };
	const all = t.error ? rows : [...rows, ...adoptThreadMail(rows, (t.data ?? []) as unknown as MailRow[], new Set(nos))];
	const by = new Map<string, MailRow[]>();
	for (const m of all) by.set(`${m.courier}|${m.ticket_no}`, [...(by.get(`${m.courier}|${m.ticket_no}`) ?? []), m]);
	const now = Date.now();
	return [...by.values()].filter((rows) => mailState(rows, now).needsReply).length;
}
