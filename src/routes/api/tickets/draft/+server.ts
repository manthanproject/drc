import { json } from '@sveltejs/kit';
import { requireUser, SESSION_COOKIE } from '#lib/server/session.ts';
import { draftAction } from '#lib/server/reply-drafts.ts';
import type { RequestHandler } from './$types';

/** POST {id, action: discard | retry} → a drafted courier reply is dropped (and removed from Gmail) or tried again. */
export const POST: RequestHandler = async ({ request, cookies }) => {
	await requireUser(request, cookies.get(SESSION_COOKIE));
	return json(await draftAction(await request.json().catch(() => ({}))));
};
