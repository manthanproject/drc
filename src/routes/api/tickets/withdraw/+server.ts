import { json } from '@sveltejs/kit';
import { requireUser, SESSION_COOKIE } from '#lib/server/session.ts';
import { withdrawArrived } from '#lib/server/ticket-desk.ts';
import type { RequestHandler } from './$types';

/** POST {courier, ticket_ref, claim_ids[]} → withdraw those not-received claims whose parcels were scanned in (one batch). */
export const POST: RequestHandler = async ({ request, cookies }) => {
	await requireUser(request, cookies.get(SESSION_COOKIE));
	return json(await withdrawArrived(await request.json().catch(() => ({}))));
};
