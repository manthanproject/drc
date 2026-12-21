import { json } from '@sveltejs/kit';
import { requireMailToken } from '#lib/server/ticket-mail.ts';
import { relayWork, relayDone } from '#lib/server/reply-drafts.ts';
import type { RequestHandler } from './$types';

/** The Gmail relay asks what to draft: DRC plans every ticket, then returns {create: [...], remove: [...]}. */
export const GET: RequestHandler = async ({ request }) => {
	requireMailToken(request);
	return json(await relayWork());
};

/** The Gmail relay reports back: {created: [{id, draft_id, message_id, thread_id}], removed: [id], failed: [{id, error}]}. */
export const POST: RequestHandler = async ({ request }) => {
	requireMailToken(request);
	return json(await relayDone(await request.json().catch(() => ({}))));
};
