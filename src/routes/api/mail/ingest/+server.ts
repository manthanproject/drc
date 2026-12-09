import { json } from '@sveltejs/kit';
import { requireMailToken, ingestMail } from '#lib/server/ticket-mail.ts';
import type { RequestHandler } from './$types';

/** POST {messages: [{id, thread_id, date, from, to, subject, text, html}]} from the DRC Mail Relay (Apps Script, admin@dropy.in). */
export const POST: RequestHandler = async ({ request }) => {
	requireMailToken(request);
	return json(await ingestMail(await request.json().catch(() => ({}))));
};
