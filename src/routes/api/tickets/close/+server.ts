import { json } from '@sveltejs/kit';
import { requireUser, SESSION_COOKIE } from '#lib/server/session.ts';
import { closeTicket } from '#lib/server/ticket-desk.ts';
import type { RequestHandler } from './$types';

/** POST {courier, ticket_ref, result, note?} → close the open claims of the ticket (rejected / written off). */
export const POST: RequestHandler = async ({ request, cookies }) => {
	await requireUser(request, cookies.get(SESSION_COOKIE));
	return json(await closeTicket(await request.json().catch(() => ({}))));
};
