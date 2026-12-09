import { json } from '@sveltejs/kit';
import { requireUser, SESSION_COOKIE } from '#lib/server/session.ts';
import { followTicket } from '#lib/server/ticket-desk.ts';
import type { RequestHandler } from './$types';

/** POST {courier, ticket_ref} → one follow-up logged on every open claim of the ticket. */
export const POST: RequestHandler = async ({ request, cookies }) => {
	await requireUser(request, cookies.get(SESSION_COOKIE));
	return json(await followTicket(await request.json().catch(() => ({}))));
};
