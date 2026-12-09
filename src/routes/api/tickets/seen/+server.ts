import { json, error } from '@sveltejs/kit';
import { requireUser, SESSION_COOKIE } from '#lib/server/session.ts';
import { markSeen } from '#lib/server/ticket-mail.ts';
import { ticketNoOfRef } from '#lib/ticket-mail.ts';
import type { RequestHandler } from './$types';

/** POST {courier, ticket_ref} → the courier's emails on this ticket count as read. */
export const POST: RequestHandler = async ({ request, cookies }) => {
	await requireUser(request, cookies.get(SESSION_COOKIE));
	const b = (await request.json().catch(() => ({}))) as { courier?: string; ticket_ref?: string };
	const no = ticketNoOfRef(b.ticket_ref);
	if ((b.courier !== 'velocity' && b.courier !== 'shiprocket') || !no) error(400, 'Ticket and courier are needed');
	await markSeen(b.courier, no);
	return json({ ok: true });
};
