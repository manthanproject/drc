import { json } from '@sveltejs/kit';
import { requireUser, SESSION_COOKIE } from '#lib/server/session.ts';
import { podAnswer } from '#lib/server/reply-drafts.ts';
import type { RequestHandler } from './$types';

/** POST {claim_ids[], answer: none | written} → JD's answer to "negative remarks on the POD?", then the reply is drafted. */
export const POST: RequestHandler = async ({ request, cookies }) => {
	await requireUser(request, cookies.get(SESSION_COOKIE));
	return json(await podAnswer(await request.json().catch(() => ({}))));
};
