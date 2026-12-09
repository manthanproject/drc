import { json } from '@sveltejs/kit';
import { requireUser, SESSION_COOKIE } from '#lib/server/session.ts';
import { checkTicket } from '#lib/server/ticket-desk.ts';
import type { RequestHandler } from './$types';

/** POST {text, courier?, ticket_ref?} → what DRC will do with each pasted order no. / AWB (read only). */
export const POST: RequestHandler = async ({ request, cookies }) => {
	await requireUser(request, cookies.get(SESSION_COOKIE));
	return json(await checkTicket(await request.json().catch(() => ({}))));
};
