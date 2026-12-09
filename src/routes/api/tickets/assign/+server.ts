import { json } from '@sveltejs/kit';
import { requireUser, SESSION_COOKIE } from '#lib/server/session.ts';
import { assignTicket } from '#lib/server/ticket-desk.ts';
import type { RequestHandler } from './$types';

/** POST {courier, ticket_ref, rto_ids[], raised_on?, description?} → one ticket no. on every parcel (undo = whole batch). */
export const POST: RequestHandler = async ({ request, cookies }) => {
	await requireUser(request, cookies.get(SESSION_COOKIE));
	return json(await assignTicket(await request.json().catch(() => ({}))));
};
